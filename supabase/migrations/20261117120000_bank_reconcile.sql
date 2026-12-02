-- Conciliación de movimientos bancarios: cada pago de factura y cada anticipo hecho desde una cuenta se puede marcar como
-- conciliado (ya cuadra con el estado de cuenta del banco). Solo cambia la marca; el movimiento y su monto no se tocan.
-- Se puede repetir sin error.

alter table public.purchase_payments
  add column if not exists reconciled_at timestamptz,
  add column if not exists reconciled_by uuid;
alter table public.supplier_advances
  add column if not exists reconciled_at timestamptz,
  add column if not exists reconciled_by uuid;

-- Marca o desmarca como conciliados los movimientos indicados (pagos de factura con cuenta y anticipos con cuenta).
-- Solo admin y operador de la organización del movimiento. Devuelve cuántos cambió.
create or replace function public.bank_movements_set_reconciled(p_payments uuid[], p_advances uuid[], p_value boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a integer := 0;
  v_b integer := 0;
begin
  if coalesce(cardinality(p_payments), 0) + coalesce(cardinality(p_advances), 0) > 500 then
    raise exception 'bad_quantity' using errcode = '22023';
  end if;
  update public.purchase_payments pp
  set reconciled_at = case when p_value then now() end,
      reconciled_by = case when p_value then auth.uid() end
  where pp.id = any (coalesce(p_payments, '{}')) and pp.kind = 'payment' and pp.bank_account_id is not null
    and public.has_role(pp.organization_id, array['admin', 'operator']::public.org_role[])
    and (pp.reconciled_at is not null) is distinct from p_value;
  get diagnostics v_a = row_count;
  update public.supplier_advances a
  set reconciled_at = case when p_value then now() end,
      reconciled_by = case when p_value then auth.uid() end
  where a.id = any (coalesce(p_advances, '{}')) and a.bank_account_id is not null
    and public.has_role(a.organization_id, array['admin', 'operator']::public.org_role[])
    and (a.reconciled_at is not null) is distinct from p_value;
  get diagnostics v_b = row_count;
  return v_a + v_b;
end;
$$;
revoke execute on function public.bank_movements_set_reconciled(uuid[], uuid[], boolean) from public, anon;
grant execute on function public.bank_movements_set_reconciled(uuid[], uuid[], boolean) to authenticated;

-- Movimientos de una cuenta (ver 20261117110000), ahora con el estado de conciliación:
--  * p_state: '' (todos), 'pending' (sin conciliar) o 'done' (conciliados).
--  * Cada fila trae reconciled_at.
--  * Además de los totales de antes, del RANGO de fechas (sin importar la búsqueda ni el estado): cuántos movimientos hay, y
--    cuántos y cuánto dinero siguen sin conciliar (pending_*) y cuántos ya están conciliados (done_*).
drop function if exists public.bank_account_movements(uuid, date, date, text, integer, integer);
drop function if exists public.bank_account_movements(uuid, date, date, text, text, integer, integer);

create function public.bank_account_movements(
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
           c.id as contract_id, c.code as contract_code, c.name as contract_name, pp.purchase_id, pp.reconciled_at
    from public.purchase_payments pp
    join public.purchases p on p.id = pp.purchase_id
    join public.contracts c on c.id = p.contract_id
    left join public.suppliers s on s.id = p.supplier_id
    where pp.kind = 'payment' and pp.bank_account_id = p_account_id
    union all
    select 'advance', a.id, a.paid_on, a.created_at, 'Anticipo a proveedor', coalesce(s.name, ''),
           a.amount_cents, a.method, a.reference, a.notes,
           c.id, c.code, c.name, null::uuid, a.reconciled_at
    from public.supplier_advances a
    join public.contracts c on c.id = a.contract_id
    left join public.suppliers s on s.id = a.supplier_id
    where a.bank_account_id = p_account_id
  ),
  ordered as (
    select m.*, (select initial_cents from acct) - sum(m.amount_cents) over (order by m.on_date, m.created_at, m.id) as balance_cents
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
    select (select initial_cents from acct) - coalesce(sum(m.amount_cents) filter (where p_from is not null and m.on_date < p_from), 0) as opening
    from m
  )
  select case when not exists (select 1 from acct) then null else jsonb_build_object(
    'opening_cents', (select opening from base),
    'closing_cents', (select opening from base) - (select coalesce(sum(amount_cents), 0) from dated),
    'range_count', (select count(*) from dated),
    'pending_count', (select count(*) from dated where reconciled_at is null),
    'pending_cents', (select coalesce(sum(amount_cents), 0) from dated where reconciled_at is null),
    'done_count', (select count(*) from dated where reconciled_at is not null),
    'count', (select count(*) from hits),
    'out_cents', (select coalesce(sum(amount_cents), 0) from hits),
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
