-- Transferencias entre dos cuentas propias: sale dinero de una y entra en la otra, y cada lado aparece en los movimientos de su
-- cuenta (salida en una, ingreso en la otra) para conciliarlo con su propio estado de cuenta. No tocan procesos ni utilidad.
-- Cada lado se concilia por separado (from_/to_reconciled_at). Se puede repetir sin error.

create table if not exists public.bank_transfers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  from_account_id uuid not null,
  to_account_id uuid not null,
  amount_cents bigint not null check (amount_cents between 1 and 10000000000),
  moved_on date not null,
  reference text not null default '' check (char_length(reference) <= 100),
  notes text not null default '' check (char_length(notes) <= 500),
  from_reconciled_at timestamptz,
  from_reconciled_by uuid,
  to_reconciled_at timestamptz,
  to_reconciled_by uuid,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (from_account_id <> to_account_id),
  -- Sin "on delete": una cuenta con transferencias no se puede eliminar (se perdería la mitad de la transferencia de la otra).
  foreign key (from_account_id, organization_id) references public.bank_accounts (id, organization_id),
  foreign key (to_account_id, organization_id) references public.bank_accounts (id, organization_id)
);
create index if not exists bank_transfers_from_idx on public.bank_transfers (from_account_id, moved_on);
create index if not exists bank_transfers_to_idx on public.bank_transfers (to_account_id, moved_on);

alter table public.bank_transfers enable row level security;
drop policy if exists "bank_transfers: miembros leen" on public.bank_transfers;
create policy "bank_transfers: miembros leen" on public.bank_transfers
  for select to authenticated using (public.is_member(organization_id));
-- Se crean y borran solo con las funciones de abajo.

-- Registra una transferencia entre dos cuentas de la misma organización.
create or replace function public.bank_transfer_create(
  p_from uuid, p_to uuid, p_amount bigint, p_date date, p_reference text, p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_id uuid;
begin
  select organization_id into v_org from public.bank_accounts where id = p_from;
  if v_org is null or not public.has_role(v_org, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_to is null or p_to = p_from then
    raise exception 'same_account' using errcode = '22023';
  end if;
  if not exists (select 1 from public.bank_accounts where id = p_to and organization_id = v_org) then
    raise exception 'bad_account' using errcode = '22023';
  end if;
  if p_amount is null or p_amount < 1 or p_amount > 10000000000 then
    raise exception 'bad_amount' using errcode = '22023';
  end if;
  if p_date is null then
    raise exception 'bad_date' using errcode = '22023';
  end if;
  insert into public.bank_transfers (organization_id, from_account_id, to_account_id, amount_cents, moved_on, reference, notes)
  values (v_org, p_from, p_to, p_amount, p_date, left(coalesce(trim(p_reference), ''), 100), left(coalesce(trim(p_notes), ''), 500))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.bank_transfer_create(uuid, uuid, bigint, date, text, text) from public, anon;
grant execute on function public.bank_transfer_create(uuid, uuid, bigint, date, text, text) to authenticated;

-- Elimina una transferencia (los dos lados), siempre que ninguno esté conciliado.
create or replace function public.bank_transfer_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bank_transfers;
begin
  select * into v from public.bank_transfers where id = p_id for update;
  if v.id is null or not public.has_role(v.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v.from_reconciled_at is not null or v.to_reconciled_at is not null then
    raise exception 'reconciled' using errcode = 'P0001';
  end if;
  delete from public.bank_transfers where id = p_id;
end;
$$;
revoke execute on function public.bank_transfer_delete(uuid) from public, anon;
grant execute on function public.bank_transfer_delete(uuid) to authenticated;

-- Conciliar: ahora también los lados de las transferencias (salida = cuenta de origen, entrada = cuenta de destino).
drop function if exists public.bank_movements_set_reconciled(uuid[], uuid[], boolean);
drop function if exists public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], boolean);
create function public.bank_movements_set_reconciled(
  p_payments uuid[], p_advances uuid[], p_transfers_out uuid[], p_transfers_in uuid[], p_value boolean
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
  if coalesce(cardinality(p_payments), 0) + coalesce(cardinality(p_advances), 0)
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
revoke execute on function public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], boolean) from public, anon;
grant execute on function public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], boolean) to authenticated;

-- Movimientos de una cuenta, ahora con transferencias. Cada movimiento trae delta_cents (con signo: negativo si sale dinero,
-- positivo si entra) y el saldo corre con ellos. Totales:
--  * out_cents / in_cents: lo que salió y lo que entró en lo que cumple fecha + búsqueda + estado.
--  * pending_cents: efecto NETO de lo que falta conciliar en el rango de fechas (negativo = salió más de lo que entró).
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
