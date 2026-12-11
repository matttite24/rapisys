-- Pestaña «Asignados» del panel de Abastecimiento: todo lo asignado a una línea en UNA sola consulta. Antes la app pedía las
-- asignaciones, luego los lotes, luego productos, proveedores y líneas de factura, y al final las facturas: cuatro viajes a la base,
-- cada uno esperando al anterior. Aquí se unen en la base y se devuelven juntos, en el orden en que se asignaron.
-- security invoker: las políticas RLS se aplican igual que con las consultas separadas.
create or replace function public.line_supply_view(p_line_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x.created_at, x.id), '[]'::jsonb)
  from (
    select
      ss.id,
      ss.created_at,
      ss.kind,
      ss.quantity,
      ss.unit_cost_cents,
      ss.unit_freight_cents,
      i.name as item_name,
      i.sku as item_sku,
      coalesce(i.part_numbers, '{}') as part_numbers,
      s.name as supplier,
      -- Número de la factura solo para lo que viene por llegar de una línea de factura (como antes).
      p.number as invoice,
      -- IVA de la línea de factura, directa o por el lote de bodega; sin dato, la app usa el 15 %.
      coalesce(pl.vat_rate, pll.vat_rate) as vat_rate
    from public.supply_sources ss
    left join public.items i on i.id = ss.item_id
    left join public.suppliers s on s.id = ss.supplier_id
    left join public.purchase_lines pl on pl.id = ss.purchase_line_id
    left join public.purchases p on p.id = pl.purchase_id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pll on pll.id = sl.purchase_line_id
    where ss.contract_item_id = p_line_id
  ) x
$$;
revoke execute on function public.line_supply_view(uuid) from public, anon;
grant execute on function public.line_supply_view(uuid) to authenticated;
