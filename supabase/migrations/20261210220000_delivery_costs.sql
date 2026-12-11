-- Costo total de cada entrega, para la lista de Entregas. Es el mismo costo que usan Revisión y Utilidad: lo realmente pagado por lo
-- asignado a cada línea entregada, con IVA, con el transporte repartido y con el descuento al pagar (costo final por unidad).
-- `unknown`: líneas de la entrega sin costo conocido (sin asignar, o asignadas con costo vacío); no suman al total.
-- Las entregas anuladas no se incluyen (ya no tienen líneas entregadas).
create or replace function public.contract_delivery_costs(p_contract_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with ln as (
    select
      ci.id,
      coalesce(round(sum(ss.quantity * (ss.unit_cost_cents * (100 + coalesce(pl.vat_rate, 15)) / 100 + ss.unit_freight_cents))), 0)::bigint as cost,
      count(ss.id) as sources,
      count(ss.id) filter (where ss.unit_cost_cents is null) as unknown
    from public.contract_items ci
    left join public.supply_sources ss on ss.contract_item_id = ci.id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
    where ci.contract_id = p_contract_id
    group by ci.id
  )
  select coalesce(jsonb_agg(x), '[]'::jsonb)
  from (
    select
      d.id,
      coalesce(sum(ln.cost), 0)::bigint as cost_cents,
      count(dl.id) filter (where coalesce(ln.sources, 0) = 0 or ln.unknown > 0) as unknown
    from public.deliveries d
    join public.delivery_lines dl on dl.delivery_id = d.id
    left join ln on ln.id = dl.contract_item_id
    where d.contract_id = p_contract_id and d.voided_at is null
    group by d.id
  ) x
$$;
revoke execute on function public.contract_delivery_costs(uuid) from public, anon;
grant execute on function public.contract_delivery_costs(uuid) to authenticated;
