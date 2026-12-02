-- Cobro de un proceso: el cobro es total y se registra al pasar el proceso a «Cobrado». Queda con su monto, fecha, forma de pago y
-- (si no fue en efectivo) la cuenta de Bancos en la que entró, y aparece en los movimientos de esa cuenta como un ingreso conciliable.
-- Volver el proceso a «Por cobrar» elimina el cobro (si ya está conciliado, primero hay que quitar la conciliación).
-- Se puede repetir sin error.

-- Verifica que las migraciones anteriores ya estén aplicadas (si no, avisa cuál falta antes de tocar nada).
do $$
begin
  if not (exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'contract_expenses' and column_name = 'reconciled_at')) then
    raise exception 'Falta una migración anterior: corre primero 20261117180000_expense_bank_account.sql.' using errcode = 'P0001';
  end if;
  if not (to_regclass('public.bank_transfers') is not null) then
    raise exception 'Falta una migración anterior: corre primero 20261117140000_bank_transfers.sql.' using errcode = 'P0001';
  end if;
end $$;

create table if not exists public.contract_collections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contract_id uuid not null,
  amount_cents bigint not null check (amount_cents between 1 and 10000000000),
  collected_on date not null,
  method text not null check (method in ('transfer', 'cash', 'check', 'other')),
  bank_account_id uuid,
  reference text not null default '' check (char_length(reference) <= 100),
  notes text not null default '' check (char_length(notes) <= 500),
  reconciled_at timestamptz,
  reconciled_by uuid,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (contract_id),
  foreign key (contract_id, organization_id) references public.contracts (id, organization_id) on delete cascade,
  foreign key (bank_account_id, organization_id) references public.bank_accounts (id, organization_id) on delete set null (bank_account_id)
);
create index if not exists contract_collections_bank_idx on public.contract_collections (bank_account_id, collected_on) where bank_account_id is not null;

alter table public.contract_collections enable row level security;
drop policy if exists "contract_collections: miembros leen" on public.contract_collections;
create policy "contract_collections: miembros leen" on public.contract_collections
  for select to authenticated using (public.is_member(organization_id));
-- Se crean y borran solo con las funciones de abajo.

-- Registra el cobro y pasa el proceso a «Cobrado» en un solo paso.
create or replace function public.contract_collect(
  p_contract_id uuid, p_amount bigint, p_date date, p_method text, p_bank uuid, p_reference text, p_notes text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract public.contracts;
  v_bank uuid := case when p_method = 'cash' then null else p_bank end;
begin
  select * into v_contract from public.contracts where id = p_contract_id for update;
  if v_contract.id is null or not public.has_role(v_contract.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_contract.status <> (case when v_contract.kind = 'credit' then 'invoiced' else 'pending_payment' end)::public.contract_status then
    raise exception 'bad_status' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount < 1 or p_amount > 10000000000 then
    raise exception 'bad_amount' using errcode = '22023';
  end if;
  if p_date is null then
    raise exception 'bad_date' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('transfer', 'cash', 'check', 'other') then
    raise exception 'bad_method' using errcode = '22023';
  end if;
  if v_bank is not null and not exists (select 1 from public.bank_accounts where id = v_bank and organization_id = v_contract.organization_id) then
    raise exception 'bad_account' using errcode = '22023';
  end if;
  insert into public.contract_collections (organization_id, contract_id, amount_cents, collected_on, method, bank_account_id, reference, notes)
  values (v_contract.organization_id, p_contract_id, p_amount, p_date, p_method, v_bank,
          left(coalesce(trim(p_reference), ''), 100), left(coalesce(trim(p_notes), ''), 500));
  update public.contracts set status = 'paid' where id = p_contract_id;
end;
$$;
revoke execute on function public.contract_collect(uuid, bigint, date, text, uuid, text, text) from public, anon;
grant execute on function public.contract_collect(uuid, bigint, date, text, uuid, text, text) to authenticated;

-- Deshace el cobro y devuelve el proceso a «Por cobrar» (en crédito, a «Facturado»). Si el cobro ya está conciliado, no se puede.
create or replace function public.contract_uncollect(p_contract_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract public.contracts;
  v_collection public.contract_collections;
begin
  select * into v_contract from public.contracts where id = p_contract_id for update;
  if v_contract.id is null or not public.has_role(v_contract.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_contract.status <> 'paid' then
    raise exception 'bad_status' using errcode = 'P0001';
  end if;
  select * into v_collection from public.contract_collections where contract_id = p_contract_id for update;
  if v_collection.id is not null then
    if v_collection.reconciled_at is not null then
      raise exception 'reconciled' using errcode = 'P0001';
    end if;
    delete from public.contract_collections where id = v_collection.id;
  end if;
  update public.contracts
  set status = (case when kind = 'credit' then 'invoiced' else 'pending_payment' end)::public.contract_status
  where id = p_contract_id;
end;
$$;
revoke execute on function public.contract_uncollect(uuid) from public, anon;
grant execute on function public.contract_uncollect(uuid) to authenticated;

-- Conciliar: ahora también los cobros.
drop function if exists public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], boolean);
drop function if exists public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], boolean);
create function public.bank_movements_set_reconciled(
  p_payments uuid[], p_advances uuid[], p_transfers_out uuid[], p_transfers_in uuid[], p_expenses uuid[], p_collections uuid[], p_value boolean
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer := 0;
  v_c integer;
begin
  if coalesce(cardinality(p_payments), 0) + coalesce(cardinality(p_advances), 0) + coalesce(cardinality(p_expenses), 0) + coalesce(cardinality(p_collections), 0)
     + coalesce(cardinality(p_transfers_out), 0) + coalesce(cardinality(p_transfers_in), 0) > 500 then
    raise exception 'bad_quantity' using errcode = '22023';
  end if;
  update public.purchase_payments pp
  set reconciled_at = case when p_value then now() end, reconciled_by = case when p_value then auth.uid() end
  where pp.id = any (coalesce(p_payments, '{}')) and pp.kind = 'payment' and pp.bank_account_id is not null
    and public.has_role(pp.organization_id, array['admin', 'operator']::public.org_role[])
    and (pp.reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;

  update public.supplier_advances a
  set reconciled_at = case when p_value then now() end, reconciled_by = case when p_value then auth.uid() end
  where a.id = any (coalesce(p_advances, '{}')) and a.bank_account_id is not null
    and public.has_role(a.organization_id, array['admin', 'operator']::public.org_role[])
    and (a.reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;

  update public.contract_expenses e
  set reconciled_at = case when p_value then now() end, reconciled_by = case when p_value then auth.uid() end
  where e.id = any (coalesce(p_expenses, '{}')) and e.bank_account_id is not null
    and public.has_role(e.organization_id, array['admin', 'operator']::public.org_role[])
    and (e.reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;

  update public.contract_collections k
  set reconciled_at = case when p_value then now() end, reconciled_by = case when p_value then auth.uid() end
  where k.id = any (coalesce(p_collections, '{}')) and k.bank_account_id is not null
    and public.has_role(k.organization_id, array['admin', 'operator']::public.org_role[])
    and (k.reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;

  update public.bank_transfers t
  set from_reconciled_at = case when p_value then now() end, from_reconciled_by = case when p_value then auth.uid() end
  where t.id = any (coalesce(p_transfers_out, '{}'))
    and public.has_role(t.organization_id, array['admin', 'operator']::public.org_role[])
    and (t.from_reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;

  update public.bank_transfers t
  set to_reconciled_at = case when p_value then now() end, to_reconciled_by = case when p_value then auth.uid() end
  where t.id = any (coalesce(p_transfers_in, '{}'))
    and public.has_role(t.organization_id, array['admin', 'operator']::public.org_role[])
    and (t.to_reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  return v_n;
end;
$$;
revoke execute on function public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], boolean) from public, anon;
grant execute on function public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], boolean) to authenticated;

-- Movimientos de una cuenta: ahora también los cobros de procesos que entraron a ella (ingresos).
create or replace function public.bank_account_movements(
  p_account_id uuid,
  p_from date,
  p_to date,
  p_q text,
  p_state text,
  p_offset integer,
  p_limit integer
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with acct as (
    select a.id, a.initial_cents from public.bank_accounts a where a.id = p_account_id
  ),
  m as (
    select 'payment'::text as kind, pp.id, pp.moved_on as on_date, pp.created_at,
           'Pago de factura ' || coalesce(p.number, '') as concept,
           coalesce(s.name, '') as who,
           pp.amount_cents, pp.method, pp.reference, pp.notes,
           c.id as contract_id, c.code as contract_code, c.name as contract_name, pp.purchase_id, pp.reconciled_at,
           -pp.amount_cents as delta_cents
    from public.purchase_payments pp
    join public.purchases p on p.id = pp.purchase_id
    join public.contracts c on c.id = p.contract_id
    left join public.suppliers s on s.id = p.supplier_id
    where pp.kind = 'payment' and pp.bank_account_id = p_account_id
    union all
    select 'advance', a.id, a.paid_on, a.created_at, 'Anticipo a proveedor', coalesce(s.name, ''),
           a.amount_cents, a.method, a.reference, a.notes,
           c.id, c.code, c.name, null::uuid, a.reconciled_at,
           -a.amount_cents
    from public.supplier_advances a
    join public.contracts c on c.id = a.contract_id
    left join public.suppliers s on s.id = a.supplier_id
    where a.bank_account_id = p_account_id
    union all
    select 'expense', e.id, e.spent_on, e.created_at, e.concept, e.payee,
           e.amount_cents, e.payment_method, e.document_ref, e.notes,
           c.id, c.code, c.name, null::uuid, e.reconciled_at,
           -e.amount_cents
    from public.contract_expenses e
    join public.contracts c on c.id = e.contract_id
    where e.bank_account_id = p_account_id
    union all
    select 'collection', k.id, k.collected_on, k.created_at, 'Cobro del proceso', coalesce(cl.name, ''),
           k.amount_cents, k.method, k.reference, k.notes,
           c.id, c.code, c.name, null::uuid, k.reconciled_at,
           k.amount_cents
    from public.contract_collections k
    join public.contracts c on c.id = k.contract_id
    left join public.clients cl on cl.id = c.client_id
    where k.bank_account_id = p_account_id
    union all
    select 'transfer_out', t.id, t.moved_on, t.created_at,
           'Transferencia a ' || b.bank || ' · ' || b.account_number, '',
           t.amount_cents, 'transfer', t.reference, t.notes,
           null::uuid, '', '', null::uuid, t.from_reconciled_at,
           -t.amount_cents
    from public.bank_transfers t
    join public.bank_accounts b on b.id = t.to_account_id
    where t.from_account_id = p_account_id
    union all
    select 'transfer_in', t.id, t.moved_on, t.created_at,
           'Transferencia desde ' || b.bank || ' · ' || b.account_number, '',
           t.amount_cents, 'transfer', t.reference, t.notes,
           null::uuid, '', '', null::uuid, t.to_reconciled_at,
           t.amount_cents
    from public.bank_transfers t
    join public.bank_accounts b on b.id = t.from_account_id
    where t.to_account_id = p_account_id
  ),
  ordered as (
    select m.*, (select initial_cents from acct) + sum(m.delta_cents) over (order by m.on_date, m.created_at, m.id) as balance_cents
    from m
  ),
  dated as (
    select * from ordered o
    where (p_from is null or o.on_date >= p_from) and (p_to is null or o.on_date <= p_to)
  ),
  hits as (
    select * from dated d
    where (coalesce(p_state, '') = ''
           or (p_state = 'pending' and d.reconciled_at is null)
           or (p_state = 'done' and d.reconciled_at is not null))
      and (nullif(trim(coalesce(p_q, '')), '') is null
           or strpos(lower(d.concept || ' ' || d.who || ' ' || d.reference || ' ' || d.notes || ' ' || d.contract_code || ' ' || d.contract_name || ' ' || coalesce(d.method, '')),
                     lower(trim(p_q))) > 0
           or strpos((d.amount_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0)
  ),
  base as (
    select (select initial_cents from acct) + coalesce(sum(m.delta_cents) filter (where p_from is not null and m.on_date < p_from), 0) as opening
    from m
  )
  select case when not exists (select 1 from acct) then null else jsonb_build_object(
    'opening_cents', (select opening from base),
    'closing_cents', (select opening from base) + (select coalesce(sum(delta_cents), 0) from dated),
    -- De toda la historia de la cuenta (no del rango): para la tarjeta de la cuenta en la columna de opciones.
    'current_cents', (select initial_cents from acct) + (select coalesce(sum(delta_cents), 0) from m),
    'total_count', (select count(*) from m),
    'all_pending_count', (select count(*) from m where reconciled_at is null),
    'all_pending_cents', (select coalesce(sum(delta_cents), 0) from m where reconciled_at is null),
    'last_reconciled_on', (select max(on_date) from m where reconciled_at is not null),
    'range_count', (select count(*) from dated),
    'pending_count', (select count(*) from dated where reconciled_at is null),
    'pending_cents', (select coalesce(sum(delta_cents), 0) from dated where reconciled_at is null),
    'done_count', (select count(*) from dated where reconciled_at is not null),
    'count', (select count(*) from hits),
    'out_cents', (select coalesce(sum(-delta_cents) filter (where delta_cents < 0), 0) from hits),
    'in_cents', (select coalesce(sum(delta_cents) filter (where delta_cents > 0), 0) from hits),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.on_date desc, r.created_at desc, r.id desc)
      from (
        select * from hits
        order by on_date desc, created_at desc, id desc
        offset greatest(p_offset, 0)
        limit least(greatest(p_limit, 1), 200)
      ) r
    ), '[]'::jsonb)
  ) end
$$;
revoke execute on function public.bank_account_movements(uuid, date, date, text, text, integer, integer) from public, anon;
grant execute on function public.bank_account_movements(uuid, date, date, text, text, integer, integer) to authenticated;
