-- Corrección de contract_delivered_items: las líneas de referencia no tienen producto de la bodega (item_id vacío) y la unión
-- obligatoria con items las dejaba fuera, así que la lista salía vacía. Ahora la unión es opcional y el número de parte sale de la línea.
-- Lista completa de Entregas: todos los items entregados de todas las entregas vigentes de un proceso, con búsqueda y rango de
-- fechas hechos en la base antes de cortar la página. Costo y activos se calculan solo para las filas de la página.
-- Costo: el mismo de Revisión (todo lo asignado a la línea, con IVA, transporte y descuento).
-- Búsqueda: cada palabra debe estar dentro de UN campo (descripción, números de parte, activo, código de entrega, fecha, lista o quien recibe).
create or replace function public.contract_delivered_items(
  p_contract_id uuid, p_q text, p_from date, p_to date, p_offset integer, p_limit integer
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with base as (
    select dl.id as dl_id, d.id as delivery_id, d.number, d.delivered_on, d.received_by,
      ci.id as item_id, ci.description, ci.unit, ci.created_at, ci.list_id, dl.quantity,
      -- Número de parte de la línea (el de la lista de referencia); las líneas con producto de la bodega suman los del producto.
      nullif(trim(concat_ws(' ', ci.part_number, array_to_string(i.part_numbers, ' '))), '') as parts, l.name as list_name
    from public.deliveries d
    join public.delivery_lines dl on dl.delivery_id = d.id
    join public.contract_items ci on ci.id = dl.contract_item_id
    -- Las líneas de referencia no tienen producto de la bodega (item_id vacío): se unen sin exigirlo.
    left join public.items i on i.id = ci.item_id
    left join public.contract_lists l on l.id = ci.list_id
    where d.contract_id = p_contract_id and d.voided_at is null
      and (p_from is null or d.delivered_on >= p_from)
      and (p_to is null or d.delivered_on <= p_to)
  ),
  -- Activos de la línea: los asignados en Abastecimiento y, si no tiene, el de su lista.
  line_assets as (
    select b.dl_id, cia.asset_id as aid
    from base b
    join public.contract_item_assets cia on cia.contract_item_id = b.item_id
    union
    select b.dl_id, cl.asset_id
    from base b
    join public.contract_lists cl on cl.id = b.list_id
    where cl.asset_id is not null
      and not exists (select 1 from public.contract_item_assets x where x.contract_item_id = b.item_id)
  ),
  assets as (
    select la.dl_id,
      jsonb_agg(distinct
        case
          when nullif(trim(concat_ws(' ', a.brand, a.model)), '') is not null
            and position(lower(trim(concat_ws(' ', a.brand, a.model))) in lower(a.name)) = 0
          then a.name || ' (' || trim(concat_ws(' ', a.brand, a.model)) || ')'
          else a.name
        end
      ) as names
    from line_assets la
    join public.assets a on a.id = la.aid
    group by la.dl_id
  ),
  filtered as (
    select b.*, coalesce(a.names, '[]'::jsonb) as assets
    from base b
    left join assets a on a.dl_id = b.dl_id
    where not exists (
      select 1
      from unnest(regexp_split_to_array(left(coalesce(p_q, ''), 200), '\s+')) as word
      where public.supply_norm(word) <> ''
        and not exists (
          select 1
          from unnest(array[
            b.description, b.parts, b.list_name, b.received_by, b.unit,
            'ENT-' || lpad(b.number::text, 3, '0'),
            to_char(b.delivered_on, 'DD/MM/YYYY'), b.delivered_on::text,
            coalesce(a.names::text, '')
          ]) as field
          where public.supply_norm(field) like '%' || public.supply_norm(word) || '%'
        )
    )
  ),
  page as (
    select * from filtered
    order by number desc, created_at, item_id
    offset greatest(p_offset, 0)
    limit least(greatest(p_limit, 1), 200)
  ),
  cost as (
    select p.dl_id,
      coalesce(round(sum(ss.quantity * (ss.unit_cost_cents * (100 + coalesce(pl.vat_rate, 15)) / 100 + ss.unit_freight_cents))), 0)::bigint as cost_cents,
      count(ss.id) as sources
    from page p
    left join public.supply_sources ss on ss.contract_item_id = p.item_id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
    group by p.dl_id
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'units', (select coalesce(sum(quantity), 0) from filtered),
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.dl_id, 'delivery_id', p.delivery_id, 'number', p.number, 'delivered_on', p.delivered_on,
          'description', p.description, 'part_numbers', p.parts, 'quantity', p.quantity, 'unit', p.unit,
          'received_by', p.received_by, 'list_name', p.list_name, 'assets', p.assets,
          'cost_cents', c.cost_cents, 'sources', c.sources
        ) order by p.number desc, p.created_at, p.item_id
      )
      from page p
      join cost c on c.dl_id = p.dl_id
    ), '[]'::jsonb)
  )
$$;
revoke execute on function public.contract_delivered_items(uuid, text, date, date, integer, integer) from public, anon;
grant execute on function public.contract_delivered_items(uuid, text, date, date, integer, integer) to authenticated;
