-- Revisión › Consolidado: una página de la lista de items de todas las entregas vigentes (sin anuladas), ordenada por
-- número de entrega y orden de línea. Primero se corta la página y solo después se calcula el costo y se buscan los
-- activos de esas filas, así el tiempo no crece con el total de items. El costo es el mismo de contract_billing_lines
-- (con IVA y flete); el activo, el relacionado con el producto de cada fuente asignada (sin repetir).
create or replace function public.contract_billing_items(p_contract_id uuid, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with page as (
    select dl.id as dl_id, d.id as delivery_id, d.number, d.delivered_on, ci.id as item_id, ci.description, ci.created_at
    from public.deliveries d
    join public.delivery_lines dl on dl.delivery_id = d.id
    join public.contract_items ci on ci.id = dl.contract_item_id
    where d.contract_id = p_contract_id and d.voided_at is null
    order by d.number, ci.created_at, ci.id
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
  ),
  assets as (
    select p.dl_id,
      jsonb_agg(distinct
        case
          when nullif(trim(concat_ws(' ', a.brand, a.model)), '') is not null
            and position(lower(trim(concat_ws(' ', a.brand, a.model))) in lower(a.name)) = 0
          then a.name || ' (' || trim(concat_ws(' ', a.brand, a.model)) || ')'
          else a.name
        end
      ) as names
    from page p
    join public.supply_sources ss on ss.contract_item_id = p.item_id
    join public.item_assets ia on ia.item_id = ss.item_id
    join public.assets a on a.id = ia.asset_id
    group by p.dl_id
  )
  select jsonb_build_object(
    'total', (
      select count(*)
      from public.deliveries d
      join public.delivery_lines dl on dl.delivery_id = d.id
      where d.contract_id = p_contract_id and d.voided_at is null
    ),
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.dl_id, 'delivery_id', p.delivery_id, 'number', p.number, 'delivered_on', p.delivered_on,
          'description', p.description, 'cost_cents', c.cost_cents, 'sources', c.sources, 'assets', coalesce(a.names, '[]'::jsonb)
        ) order by p.number, p.created_at, p.item_id
      )
      from page p
      join cost c on c.dl_id = p.dl_id
      left join assets a on a.dl_id = p.dl_id
    ), '[]'::jsonb)
  )
$$;
revoke execute on function public.contract_billing_items(uuid, integer, integer) from public, anon;
grant execute on function public.contract_billing_items(uuid, integer, integer) to authenticated;
