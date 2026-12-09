-- Movimientos propios de una cuenta bancaria (depósitos, comisiones, impuestos, retiros, pagos de préstamo, transferencias con
-- terceros…), registrados a mano o importados de un estado de cuenta. Mueven el saldo de la cuenta (entrada o salida) y se concilian
-- como cualquier otro movimiento. El tipo (entry_type) lo define la app: así se pueden agregar tipos sin tocar la base.
-- Lo importado de un estado de cuenta nace conciliado (source = 'statement'). Se puede repetir sin error.

do $$
begin
  if to_regclass('public.contract_collections') is null then
    raise exception 'Falta una migración anterior: corre primero 20261117190000_contract_collections.sql.' using errcode = 'P0001';
  end if;
end $$;

create table if not exists public.bank_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  bank_account_id uuid not null,
  entry_type text not null check (char_length(entry_type) between 1 and 40),
  direction text not null check (direction in ('in', 'out')),
  amount_cents bigint not null check (amount_cents between 1 and 10000000000),
  moved_on date not null,
  concept text not null default '' check (char_length(concept) <= 200),
  counterparty text not null default '' check (char_length(counterparty) <= 150),
  reference text not null default '' check (char_length(reference) <= 100),
  notes text not null default '' check (char_length(notes) <= 500),
  source text not null default 'manual' check (source in ('manual', 'statement')),
  reconciled_at timestamptz,
  reconciled_by uuid,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  -- Sin "on delete": una cuenta con movimientos propios no se puede eliminar (se perdería su historia).
  foreign key (bank_account_id, organization_id) references public.bank_accounts (id, organization_id)
);
create index if not exists bank_entries_account_idx on public.bank_entries (bank_account_id, moved_on);

alter table public.bank_entries enable row level security;
drop policy if exists "bank_entries: miembros leen" on public.bank_entries;
create policy "bank_entries: miembros leen" on public.bank_entries
  for select to authenticated using (public.is_member(organization_id));
-- Se crean y borran solo con las funciones de abajo.

-- Registra un movimiento a mano. Devuelve su id.
create or replace function public.bank_entry_create(
  p_account uuid, p_type text, p_direction text, p_amount bigint, p_date date,
  p_concept text, p_counterparty text, p_reference text, p_notes text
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
  select organization_id into v_org from public.bank_accounts where id = p_account;
  if v_org is null or not public.has_role(v_org, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if coalesce(trim(p_type), '') = '' or char_length(p_type) > 40 then
    raise exception 'bad_type' using errcode = '22023';
  end if;
  if p_direction is null or p_direction not in ('in', 'out') then
    raise exception 'bad_direction' using errcode = '22023';
  end if;
  if p_amount is null or p_amount < 1 or p_amount > 10000000000 then
    raise exception 'bad_amount' using errcode = '22023';
  end if;
  if p_date is null then
    raise exception 'bad_date' using errcode = '22023';
  end if;
  insert into public.bank_entries (organization_id, bank_account_id, entry_type, direction, amount_cents, moved_on, concept, counterparty, reference, notes)
  values (v_org, p_account, trim(p_type), p_direction, p_amount, p_date,
    left(coalesce(trim(p_concept), ''), 200), left(coalesce(trim(p_counterparty), ''), 150),
    left(coalesce(trim(p_reference), ''), 100), left(coalesce(trim(p_notes), ''), 500))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.bank_entry_create(uuid, text, text, bigint, date, text, text, text, text) from public, anon;
grant execute on function public.bank_entry_create(uuid, text, text, bigint, date, text, text, text, text) to authenticated;

-- Elimina un movimiento propio, siempre que no esté conciliado.
create or replace function public.bank_entry_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bank_entries;
begin
  select * into v from public.bank_entries where id = p_id for update;
  if v.id is null or not public.has_role(v.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v.reconciled_at is not null then
    raise exception 'reconciled' using errcode = 'P0001';
  end if;
  delete from public.bank_entries where id = p_id;
end;
$$;
revoke execute on function public.bank_entry_delete(uuid) from public, anon;
grant execute on function public.bank_entry_delete(uuid) to authenticated;

-- Conciliar: ahora también los movimientos propios (p_entries).
drop function if exists public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], boolean);
drop function if exists public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], boolean);
create function public.bank_movements_set_reconciled(
  p_payments uuid[], p_advances uuid[], p_transfers_out uuid[], p_transfers_in uuid[], p_expenses uuid[], p_collections uuid[],
  p_entries uuid[], p_value boolean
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
  if coalesce(cardinality(p_payments), 0) + coalesce(cardinality(p_advances), 0) + coalesce(cardinality(p_expenses), 0)
     + coalesce(cardinality(p_collections), 0) + coalesce(cardinality(p_entries), 0)
     + coalesce(cardinality(p_transfers_out), 0) + coalesce(cardinality(p_transfers_in), 0) > 1000 then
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

  update public.bank_entries b
  set reconciled_at = case when p_value then now() end, reconciled_by = case when p_value then auth.uid() end
  where b.id = any (coalesce(p_entries, '{}'))
    and public.has_role(b.organization_id, array['admin', 'operator']::public.org_role[])
    and (b.reconciled_at is not null) is distinct from p_value;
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
revoke execute on function public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], boolean) from public, anon;
grant execute on function public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], uuid[], boolean) to authenticated;

-- Todo lo que mueve una cuenta, sin saldo ni filtros: pagos de facturas, anticipos, gastos, cobros, transferencias entre cuentas
-- y movimientos propios. delta_cents trae el signo (negativo = sale dinero). Lo usan la lista de movimientos y la importación
-- del estado de cuenta (para saber qué ya está en el sistema). RLS aplica como siempre (security invoker).
create or replace function public.bank_account_ledger(p_account_id uuid)
returns table (
  kind text, id uuid, on_date date, created_at timestamptz, concept text, who text, amount_cents bigint, method text,
  reference text, notes text, contract_id uuid, contract_code text, contract_name text, purchase_id uuid,
  reconciled_at timestamptz, delta_cents bigint, entry_type text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select 'payment'::text, pp.id, pp.moved_on, pp.created_at,
         ('Pago de factura ' || coalesce(p.number, ''))::text, coalesce(s.name, '')::text,
         pp.amount_cents::bigint, pp.method::text, pp.reference::text, pp.notes::text,
         c.id, c.code::text, c.name::text, pp.purchase_id, pp.reconciled_at,
         (-pp.amount_cents)::bigint, null::text
  from public.purchase_payments pp
  join public.purchases p on p.id = pp.purchase_id
  join public.contracts c on c.id = p.contract_id
  left join public.suppliers s on s.id = p.supplier_id
  where pp.kind = 'payment' and pp.bank_account_id = p_account_id
  union all
  select 'advance', a.id, a.paid_on, a.created_at, 'Anticipo a proveedor', coalesce(s.name, '')::text,
         a.amount_cents::bigint, a.method::text, a.reference::text, a.notes::text,
         c.id, c.code::text, c.name::text, null::uuid, a.reconciled_at,
         (-a.amount_cents)::bigint, null::text
  from public.supplier_advances a
  join public.contracts c on c.id = a.contract_id
  left join public.suppliers s on s.id = a.supplier_id
  where a.bank_account_id = p_account_id
  union all
  select 'expense', e.id, e.spent_on, e.created_at, e.concept::text, e.payee::text,
         e.amount_cents::bigint, e.payment_method::text, e.document_ref::text, e.notes::text,
         c.id, c.code::text, c.name::text, null::uuid, e.reconciled_at,
         (-e.amount_cents)::bigint, null::text
  from public.contract_expenses e
  join public.contracts c on c.id = e.contract_id
  where e.bank_account_id = p_account_id
  union all
  select 'collection', k.id, k.collected_on, k.created_at, 'Cobro del proceso', coalesce(cl.name, '')::text,
         k.amount_cents::bigint, k.method::text, k.reference::text, k.notes::text,
         c.id, c.code::text, c.name::text, null::uuid, k.reconciled_at,
         k.amount_cents::bigint, null::text
  from public.contract_collections k
  join public.contracts c on c.id = k.contract_id
  left join public.clients cl on cl.id = c.client_id
  where k.bank_account_id = p_account_id
  union all
  select 'transfer_out', t.id, t.moved_on, t.created_at,
         ('Transferencia a ' || b.bank || ' · ' || b.account_number)::text, ''::text,
         t.amount_cents::bigint, 'transfer'::text, t.reference::text, t.notes::text,
         null::uuid, ''::text, ''::text, null::uuid, t.from_reconciled_at,
         (-t.amount_cents)::bigint, null::text
  from public.bank_transfers t
  join public.bank_accounts b on b.id = t.to_account_id
  where t.from_account_id = p_account_id
  union all
  select 'transfer_in', t.id, t.moved_on, t.created_at,
         ('Transferencia desde ' || b.bank || ' · ' || b.account_number)::text, ''::text,
         t.amount_cents::bigint, 'transfer'::text, t.reference::text, t.notes::text,
         null::uuid, ''::text, ''::text, null::uuid, t.to_reconciled_at,
         t.amount_cents::bigint, null::text
  from public.bank_transfers t
  join public.bank_accounts b on b.id = t.from_account_id
  where t.to_account_id = p_account_id
  union all
  select 'entry', n.id, n.moved_on, n.created_at, n.concept::text, n.counterparty::text,
         n.amount_cents::bigint, null::text, n.reference::text, n.notes::text,
         null::uuid, ''::text, ''::text, null::uuid, n.reconciled_at,
         (case when n.direction = 'in' then n.amount_cents else -n.amount_cents end)::bigint, n.entry_type::text
  from public.bank_entries n
  where n.bank_account_id = p_account_id
$$;
revoke execute on function public.bank_account_ledger(uuid) from public, anon;
grant execute on function public.bank_account_ledger(uuid) to authenticated;

-- Movimientos de una cuenta (misma salida de siempre, ahora sobre bank_account_ledger y con entry_type en cada fila).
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
    select * from public.bank_account_ledger(p_account_id)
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

-- Movimientos de la cuenta entre dos fechas, sin paginar (tope 3000): lo que la importación compara con el estado de cuenta.
create or replace function public.bank_account_ledger_range(p_account_id uuid, p_from date, p_to date)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(r) order by r.on_date, r.created_at, r.id), '[]'::jsonb)
  from (
    select l.kind, l.id, l.on_date, l.created_at, l.concept, l.reference, l.reconciled_at, l.delta_cents
    from public.bank_account_ledger(p_account_id) l
    where l.on_date between p_from and p_to
    order by l.on_date, l.created_at, l.id
    limit 3000
  ) r
$$;
revoke execute on function public.bank_account_ledger_range(uuid, date, date) from public, anon;
grant execute on function public.bank_account_ledger_range(uuid, date, date) to authenticated;

-- Importa un estado de cuenta: crea los movimientos nuevos (ya conciliados, porque salen del banco) y concilia los que el
-- sistema ya tenía. Todo en una sola operación.
--  p_entries: [{ type, direction, amount_cents, moved_on, concept, reference }]
--  p_reconcile: [{ kind, id }] movimientos del sistema que el banco confirma.
-- Devuelve { created, reconciled }.
create or replace function public.bank_statement_import(p_account uuid, p_entries jsonb, p_reconcile jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_created integer := 0;
  v_reconciled integer := 0;
  v_ids uuid[];
  r jsonb;
begin
  select organization_id into v_org from public.bank_accounts where id = p_account;
  if v_org is null or not public.has_role(v_org, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if (p_entries is not null and jsonb_typeof(p_entries) <> 'array') or (p_reconcile is not null and jsonb_typeof(p_reconcile) <> 'array') then
    raise exception 'bad_lines' using errcode = '22023';
  end if;
  if coalesce(jsonb_array_length(p_entries), 0) > 1000 or coalesce(jsonb_array_length(p_reconcile), 0) > 1000 then
    raise exception 'bad_quantity' using errcode = '22023';
  end if;

  for r in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) loop
    if coalesce(trim(r->>'type'), '') = '' or char_length(r->>'type') > 40 or coalesce(r->>'direction', '') not in ('in', 'out')
       or (r->>'amount_cents')::bigint not between 1 and 10000000000 or (r->>'moved_on') is null then
      raise exception 'bad_lines' using errcode = '22023';
    end if;
    insert into public.bank_entries (organization_id, bank_account_id, entry_type, direction, amount_cents, moved_on, concept, reference, source, reconciled_at, reconciled_by)
    values (v_org, p_account, trim(r->>'type'), r->>'direction', (r->>'amount_cents')::bigint, (r->>'moved_on')::date,
      left(coalesce(trim(r->>'concept'), ''), 200), left(coalesce(trim(r->>'reference'), ''), 100), 'statement', now(), auth.uid());
    v_created := v_created + 1;
  end loop;

  -- Lo que el sistema ya tenía y el banco confirma (la función de conciliar exige rol de admin u operador en cada movimiento).
  for r in select * from jsonb_array_elements(coalesce(p_reconcile, '[]'::jsonb)) loop
    v_ids := array[(r->>'id')::uuid];
    v_reconciled := v_reconciled + public.bank_movements_set_reconciled(
      case when r->>'kind' = 'payment' then v_ids end,
      case when r->>'kind' = 'advance' then v_ids end,
      case when r->>'kind' = 'transfer_out' then v_ids end,
      case when r->>'kind' = 'transfer_in' then v_ids end,
      case when r->>'kind' = 'expense' then v_ids end,
      case when r->>'kind' = 'collection' then v_ids end,
      case when r->>'kind' = 'entry' then v_ids end,
      true
    );
  end loop;
  return jsonb_build_object('created', v_created, 'reconciled', v_reconciled);
end;
$$;
revoke execute on function public.bank_statement_import(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.bank_statement_import(uuid, jsonb, jsonb) to authenticated;
