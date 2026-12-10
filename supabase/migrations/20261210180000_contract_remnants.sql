-- Remanentes de un proceso: lo comprado en sus facturas (completas) que no se asignó a ninguna línea en Abastecimiento.
-- Una fila por línea de factura con unidades sin asignar; se excluyen el transporte y los servicios. El valor es c/IVA.
-- Lo asignado cuenta aunque ya se haya recibido y reservado desde la bodega. Devuelve el total de filas, las unidades y el valor de todos los remanentes, y la página pedida. Se puede repetir sin error.
create or replace function public.contract_remnants(p_contract_id uuid, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with r as (
    select
      pl.id, p.id as purchase_id, p.seq, p.number, p.purchased_on, coalesce(s.name, '') as supplier,
      i.name as item_name, i.sku,
      pl.quantity, coalesce(a.assigned, 0) as assigned, pl.received_qty,
      pl.quantity - coalesce(a.assigned, 0) as remaining,
      round(
        coalesce(pl.line_total_cents::numeric / nullif(pl.quantity, 0), pl.unit_cost_cents)
        * (pl.quantity - coalesce(a.assigned, 0)) * (100 + pl.vat_rate) / 100
      )::bigint as value_cents
    from public.purchases p
    join public.purchase_lines pl on pl.purchase_id = p.id
    join public.items i on i.id = pl.item_id
    left join public.suppliers s on s.id = p.supplier_id
    -- Asignado a una línea de cualquier proceso: por la compra directa (purchase_line_id) o, ya recibido, desde la bodega: esa reserva
    -- guarda el lote (lot_id) pero no la línea de factura, y el lote sí sabe de qué línea vino.
    left join lateral (
      select sum(u.quantity) as assigned from (
        select ss.quantity from public.supply_sources ss where ss.purchase_line_id = pl.id
        union all
        select ss.quantity from public.supply_sources ss join public.stock_lots sl on sl.id = ss.lot_id
        where sl.purchase_line_id = pl.id and ss.purchase_line_id is null
      ) u
    ) a on true
    where p.contract_id = p_contract_id and p.status = 'complete'
      and not pl.is_freight and not pl.is_service
      and pl.quantity - coalesce(a.assigned, 0) > 0
  )
  select jsonb_build_object(
    'total', (select count(*) from r),
    'units', (select coalesce(sum(remaining), 0) from r),
    'value_cents', (select coalesce(sum(value_cents), 0)::bigint from r),
    'rows', coalesce((
      select jsonb_agg(x)
      from (
        select * from r order by purchased_on desc, seq desc, id
        offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 200)
      ) x
    ), '[]'::jsonb)
  )
$$;
revoke execute on function public.contract_remnants(uuid, integer, integer) from public, anon;
grant execute on function public.contract_remnants(uuid, integer, integer) to authenticated;
