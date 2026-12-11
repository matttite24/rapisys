-- Vista de una entrega: los productos de la bodega que cubrieron cada línea y el activo de cada línea, en UNA sola consulta.
-- Antes la app pedía asignaciones, lotes, líneas de factura, productos, proveedores y activos uno tras otro (más de diez viajes a la base).
-- Activo de la línea: los asignados en Abastecimiento (en orden) y, si no tiene, el de su lista.
-- security invoker: las políticas RLS se aplican igual que con las consultas separadas.
create or replace function public.delivery_lines_view(p_delivery_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'line_id', dl.contract_item_id,
      'products', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', ss.id, 'name', i.name, 'sku', i.sku, 'part_numbers', coalesce(i.part_numbers, '{}'),
            'description', i.description, 'line', i.line, 'supplier', s.name, 'quantity', ss.quantity,
            'unit_cost_cents', ss.unit_cost_cents, 'unit_freight_cents', ss.unit_freight_cents,
            'vat_rate', coalesce(pl.vat_rate, pll.vat_rate)
          ) order by ss.created_at, ss.id
        )
        from public.supply_sources ss
        left join public.items i on i.id = ss.item_id
        left join public.suppliers s on s.id = ss.supplier_id
        left join public.purchase_lines pl on pl.id = ss.purchase_line_id
        left join public.stock_lots sl on sl.id = ss.lot_id
        left join public.purchase_lines pll on pll.id = sl.purchase_line_id
        where ss.contract_item_id = dl.contract_item_id and ss.kind = 'bodega'
      ), '[]'::jsonb),
      'assets', coalesce(
        (
          select jsonb_agg(x.label order by x.position)
          from (
            select cia.position,
              case
                when nullif(trim(concat_ws(' ', a.brand, a.model)), '') is not null
                  and position(lower(trim(concat_ws(' ', a.brand, a.model))) in lower(a.name)) = 0
                then a.name || ' (' || trim(concat_ws(' ', a.brand, a.model)) || ')'
                else a.name
              end as label
            from public.contract_item_assets cia
            join public.assets a on a.id = cia.asset_id
            where cia.contract_item_id = dl.contract_item_id
          ) x
        ),
        (
          select jsonb_build_array(
            case
              when nullif(trim(concat_ws(' ', a.brand, a.model)), '') is not null
                and position(lower(trim(concat_ws(' ', a.brand, a.model))) in lower(a.name)) = 0
              then a.name || ' (' || trim(concat_ws(' ', a.brand, a.model)) || ')'
              else a.name
            end
          )
          from public.contract_lists cl
          join public.assets a on a.id = cl.asset_id
          where cl.id = ci.list_id
        ),
        '[]'::jsonb
      )
    ) order by dl.id
  ), '[]'::jsonb)
  from public.delivery_lines dl
  join public.contract_items ci on ci.id = dl.contract_item_id
  where dl.delivery_id = p_delivery_id
$$;
revoke execute on function public.delivery_lines_view(uuid) from public, anon;
grant execute on function public.delivery_lines_view(uuid) to authenticated;
