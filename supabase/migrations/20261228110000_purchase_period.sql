-- Período de una factura de compra: el mes al que se carga en los reportes. Hay proveedores que facturan en los primeros días del mes lo
-- comprado el mes anterior; la fecha de emisión no se toca (es la del SRI y de ella dependen pagos y vencimientos).
--  * period_on: último día del mes elegido; null = el mes de la fecha de la factura.
--  * charged_on: la fecha con la que los reportes cortan por período (el cierre del mes elegido o, sin él, la fecha de la factura).
-- Se puede repetir sin error.
alter table public.purchases add column if not exists period_on date;
alter table public.purchases add column if not exists charged_on date generated always as (coalesce(period_on, purchased_on)) stored;
create index if not exists purchases_contract_charged_idx on public.purchases (contract_id, charged_on);

-- Elige el mes de una factura (cualquier día de ese mes) o lo quita con null. Solo cambia en qué período sale en los reportes: ni
-- saldos, ni bodega, ni pagos; por eso sirve también en borradores y en procesos ya terminados.
create or replace function public.purchase_set_period(p_purchase_id uuid, p_period date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_period date := (date_trunc('month', p_period::timestamp) + interval '1 month' - interval '1 day')::date;
begin
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if v_purchase.id is null or not public.has_role(v_purchase.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- El mismo mes de la factura es lo normal: se guarda sin período y sigue a la fecha si se corrige.
  if date_trunc('month', p_period::timestamp) = date_trunc('month', v_purchase.purchased_on::timestamp) then
    v_period := null;
  end if;
  update public.purchases set period_on = v_period where id = p_purchase_id;
end;
$$;
revoke execute on function public.purchase_set_period(uuid, date) from public, anon;
grant execute on function public.purchase_set_period(uuid, date) to authenticated;

-- Adquisición y pagos: el corte por compra usa el período de la factura. Lo demás queda igual.
create or replace function public.acquisition_report(p_contract uuid, p_from date, p_to date, p_cut text default 'purchase')
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with ctr as (
    select organization_id as org from public.contracts where id = p_contract
  ),
  -- Lo asignado a líneas con entrega vigente: factura de origen (por la compra o por el lote), proveedor del lote y costo final.
  src as (
    select coalesce(ss.purchase_line_id, sl.purchase_line_id) as pl_id, ci.contract_id, ss.contract_item_id,
      sl.supplier_id as lot_supplier,
      i.is_service,
      ss.quantity * (coalesce(ss.unit_cost_cents, 0) * (100 + coalesce(pl.vat_rate, 15)) / 100 + coalesce(ss.unit_freight_cents, 0)) as cost
    from public.supply_sources ss
    join public.items i on i.id = ss.item_id
    join public.contract_items ci on ci.id = ss.contract_item_id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
    where ss.organization_id = (select org from ctr)
      and exists (
        select 1 from public.delivery_lines dl
        join public.deliveries d on d.id = dl.delivery_id
        where dl.contract_item_id = ss.contract_item_id and d.voided_at is null
          and (p_cut <> 'delivery' or ((p_from is null or d.delivered_on >= p_from) and (p_to is null or d.delivered_on <= p_to)))
      )
  ),
  inv as (
    select p.id, p.seq, p.number, p.supplier_id, p.purchased_on, p.charged_on, c.code as contract_code, t.payable_cents
    from public.purchases p
    join public.purchase_totals t on t.purchase_id = p.id
    join public.contracts c on c.id = p.contract_id
    where p.contract_id = p_contract and p.status = 'complete'
      and (case
        when p_cut = 'delivery' then p.id in (select pl2.purchase_id from src s2 join public.purchase_lines pl2 on pl2.id = s2.pl_id)
        when p_cut = 'bank' then true
        else (p_from is null or p.charged_on >= p_from) and (p_to is null or p.charged_on <= p_to) end)
    order by p.purchased_on, p.seq
    limit 5000
  ),
  -- Servicios comprados por factura (líneas marcadas como servicio, con IVA).
  svc as (
    select pl.purchase_id,
      round(sum(coalesce(pl.line_total_cents, round(pl.quantity * pl.unit_cost_cents)) * (100 + pl.vat_rate) / 100))::bigint as bought
    from public.purchase_lines pl
    where pl.is_service and pl.purchase_id in (select id from inv)
    group by pl.purchase_id
  ),
  deliv as (
    select pl.purchase_id,
      round(coalesce(sum(s.cost) filter (where not s.is_service), 0))::bigint as products,
      round(coalesce(sum(s.cost) filter (where s.is_service), 0))::bigint as services
    from src s
    join public.purchase_lines pl on pl.id = s.pl_id
    where pl.purchase_id in (select id from inv)
    group by pl.purchase_id
  ),
  deliv_initial as (
    select s.lot_supplier as supplier_id,
      round(coalesce(sum(s.cost) filter (where not s.is_service), 0))::bigint as products,
      round(coalesce(sum(s.cost) filter (where s.is_service), 0))::bigint as services
    from src s
    where s.pl_id is null and s.contract_id = p_contract
      -- Sin factura no hay fecha de compra: con un rango, solo lo de líneas con una entrega vigente dentro de él.
      and (p_from is null and p_to is null or exists (
        select 1 from public.delivery_lines dl
        join public.deliveries d on d.id = dl.delivery_id
        where dl.contract_item_id = s.contract_item_id and d.voided_at is null
          and (p_from is null or d.delivered_on >= p_from) and (p_to is null or d.delivered_on <= p_to)
      ))
    group by s.lot_supplier
  ),
  -- Lo que queda en la bodega, por lote y su factura de origen.
  lots as (
    select sl.supplier_id, pl.purchase_id,
      sl.remaining_qty * (coalesce(sl.unit_cost_cents, 0) * (100 + coalesce(pl.vat_rate, 15)) / 100 + coalesce(sl.unit_freight_cents, 0)) as value
    from public.stock_lots sl
    join public.items i on i.id = sl.item_id and not i.is_service
    left join public.purchase_lines pl on pl.id = sl.purchase_line_id
    where sl.organization_id = (select org from ctr) and sl.remaining_qty > 0
  ),
  stock_inv as (
    select purchase_id, round(sum(value))::bigint as value from lots where purchase_id is not null group by purchase_id
  ),
  stock_supplier as (
    select supplier_id, round(sum(value))::bigint as value from lots group by supplier_id
  ),
  pays as (
    select pp.purchase_id, pp.id, pp.kind, pp.amount_cents, pp.method,
      case when pp.kind = 'credit_note' then cn.number else pp.reference end as reference,
      coalesce(adv.paid_on, pp.moved_on) as recorded_on,
      (select min(be.moved_on)
         from public.bank_entry_links l
         join public.bank_entries be on be.id = l.entry_id
        where l.payment_id = pp.id or (pp.advance_id is not null and l.advance_id = pp.advance_id)) as bank_on,
      coalesce(pp.bank_account_id, adv.bank_account_id,
        (select be.bank_account_id
           from public.bank_entry_links l
           join public.bank_entries be on be.id = l.entry_id
          where l.payment_id = pp.id or (pp.advance_id is not null and l.advance_id = pp.advance_id)
          limit 1)) as account_id
    from public.purchase_payments pp
    left join public.supplier_advances adv on adv.id = pp.advance_id
    left join public.supplier_credit_notes cn on cn.id = pp.credit_note_id
    where pp.kind in ('payment', 'advance', 'credit_note') and pp.purchase_id in (select id from inv)
  )
  select jsonb_build_object(
    'invoices', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id, 'seq', v.seq, 'number', v.number, 'supplier_id', v.supplier_id, 'purchased_on', v.purchased_on, 'charged_on', v.charged_on,
        'contract_code', v.contract_code, 'payable_cents', v.payable_cents,
        'delivered_cents', coalesce(d.products, 0), 'delivered_services_cents', coalesce(d.services, 0),
        'stock_cents', coalesce(si.value, 0), 'services_cents', coalesce(s.bought, 0),
        'payments', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', y.id, 'kind', y.kind, 'amount_cents', y.amount_cents, 'method', y.method, 'reference', y.reference,
            'bank_on', y.bank_on, 'recorded_on', y.recorded_on, 'account_id', y.account_id
          ) order by coalesce(y.bank_on, y.recorded_on), y.id)
          from pays y where y.purchase_id = v.id
        ), '[]'::jsonb)
      ) order by v.purchased_on, v.seq)
      from inv v
      left join deliv d on d.purchase_id = v.id
      left join stock_inv si on si.purchase_id = v.id
      left join svc s on s.purchase_id = v.id
    ), '[]'::jsonb),
    'initial', coalesce((
      select jsonb_agg(jsonb_build_object(
        'supplier_id', di.supplier_id, 'delivered_cents', di.products, 'delivered_services_cents', di.services
      ))
      from deliv_initial di
    ), '[]'::jsonb),
    'suppliers', coalesce((select jsonb_agg(jsonb_build_object('supplier_id', supplier_id, 'stock_cents', value)) from stock_supplier), '[]'::jsonb)
  )
$$;
revoke execute on function public.acquisition_report(uuid, date, date, text) from public, anon;
grant execute on function public.acquisition_report(uuid, date, date, text) to authenticated;
