-- Movimientos de una cuenta bancaria, para conciliarla con el estado de cuenta del banco.
-- Hoy salen de la cuenta: los pagos de facturas hechos desde ella (purchase_payments kind = 'payment') y los anticipos a
-- proveedores (supplier_advances). El crédito y el anticipo aplicado a una factura no mueven dinero (ya salió con el anticipo).
--
-- Devuelve, para el rango de fechas [p_from, p_to] (cualquiera puede ir vacío) y la búsqueda p_q:
--  * opening_cents: saldo al empezar el rango (monto inicial menos lo movido antes de p_from).
--  * closing_cents: saldo al terminar el rango (con todos los movimientos del rango, aunque la búsqueda oculte algunos).
--  * count / out_cents: movimientos y total salido que cumplen fecha + búsqueda.
--  * rows: la página pedida, de lo más reciente a lo más antiguo, cada una con el saldo de la cuenta después de ese movimiento
--    (el saldo se calcula sobre TODA la historia de la cuenta, así que no cambia al filtrar).
-- La búsqueda mira concepto, proveedor, referencia, notas, proceso (código y nombre), forma de pago y monto.
create or replace function public.bank_account_movements(
  p_account_id uuid,
  p_from date,
  p_to date,
  p_q text,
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
           c.id as contract_id, c.code as contract_code, c.name as contract_name, pp.purchase_id
    from public.purchase_payments pp
    join public.purchases p on p.id = pp.purchase_id
    join public.contracts c on c.id = p.contract_id
    left join public.suppliers s on s.id = p.supplier_id
    where pp.kind = 'payment' and pp.bank_account_id = p_account_id
    union all
    select 'advance', a.id, a.paid_on, a.created_at, 'Anticipo a proveedor', coalesce(s.name, ''),
           a.amount_cents, a.method, a.reference, a.notes,
           c.id, c.code, c.name, null::uuid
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
    where nullif(trim(coalesce(p_q, '')), '') is null
       or strpos(lower(d.concept || ' ' || d.who || ' ' || d.reference || ' ' || d.notes || ' ' || d.contract_code || ' ' || d.contract_name || ' ' || coalesce(d.method, '')),
                 lower(trim(p_q))) > 0
       or strpos((d.amount_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0
  ),
  base as (
    select (select initial_cents from acct) - coalesce(sum(m.amount_cents) filter (where p_from is not null and m.on_date < p_from), 0) as opening
    from m
  )
  select case when not exists (select 1 from acct) then null else jsonb_build_object(
    'opening_cents', (select opening from base),
    'closing_cents', (select opening from base) - (select coalesce(sum(amount_cents), 0) from dated),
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
revoke execute on function public.bank_account_movements(uuid, date, date, text, integer, integer) from public, anon;
grant execute on function public.bank_account_movements(uuid, date, date, text, integer, integer) to authenticated;
