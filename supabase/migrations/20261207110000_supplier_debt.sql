-- Gestión de deuda con proveedores: lo que falta pagar de las facturas completas, por proveedor, en toda la organización.
-- Pagado = pagos + anticipos + notas de crédito aplicadas (igual que el estado de pago de cada factura); un registro a
-- crédito no cuenta como pagado, solo fija el vencimiento. El saldo a favor de las notas de crédito va aparte.
create or replace function public.supplier_debt_view(p_org uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with today as (select (now() at time zone 'America/Guayaquil')::date as d),
  inv as (
    select p.id, p.contract_id, c.code as contract_code, p.supplier_id, p.number, p.purchased_on,
           coalesce(t.payable_cents, 0) as payable_cents,
           coalesce(sum(pp.amount_cents) filter (where pp.kind <> 'credit'), 0) as paid_cents,
           min(pp.due_on) filter (where pp.kind = 'credit') as due_on
    from public.purchases p
    join public.contracts c on c.id = p.contract_id
    left join public.purchase_totals t on t.purchase_id = p.id
    left join public.purchase_payments pp on pp.purchase_id = p.id
    where p.organization_id = p_org and p.status = 'complete'
    group by p.id, c.code, t.payable_cents
  ),
  open as (select *, payable_cents - paid_cents as owed_cents from inv where payable_cents - paid_cents > 0),
  used as (
    select credit_note_id, sum(amount_cents) as used_cents from public.purchase_payments where credit_note_id is not null group by credit_note_id
  ),
  notes as (
    select n.supplier_id, sum(n.amount_cents - coalesce(u.used_cents, 0)) as balance_cents
    from public.supplier_credit_notes n left join used u on u.credit_note_id = n.id
    where n.organization_id = p_org
    group by n.supplier_id
  ),
  per as (
    select o.supplier_id, s.name,
           sum(o.owed_cents) as owed_cents,
           coalesce(sum(o.owed_cents) filter (where o.due_on < (select d from today)), 0) as overdue_cents,
           min(o.due_on) as next_due,
           count(*) as invoice_count,
           jsonb_agg(jsonb_build_object(
             'purchase_id', o.id, 'contract_id', o.contract_id, 'contract_code', o.contract_code, 'number', o.number,
             'purchased_on', o.purchased_on, 'payable_cents', o.payable_cents, 'paid_cents', o.paid_cents,
             'owed_cents', o.owed_cents, 'due_on', o.due_on
           ) order by o.due_on nulls last, o.purchased_on, o.id) as invoices
    from open o left join public.suppliers s on s.id = o.supplier_id
    group by o.supplier_id, s.name
  )
  select jsonb_build_object(
    'suppliers', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.overdue_cents desc, r.owed_cents desc, r.name)
      from (select per.*, coalesce(n.balance_cents, 0) as notes_cents from per left join notes n on n.supplier_id = per.supplier_id) r
    ), '[]'::jsonb),
    'notes_cents', coalesce((select sum(balance_cents) from notes), 0)
  )
$$;
revoke execute on function public.supplier_debt_view(uuid) from public, anon;
grant execute on function public.supplier_debt_view(uuid) to authenticated;
