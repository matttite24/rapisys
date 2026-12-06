-- Activo de cada línea del proceso: se asigna en Abastecimiento y es el que ven la revisión, el consolidado y los reportes.
-- Si una línea no tiene activo propio, se sigue usando el relacionado con los productos que la cubren.
alter table public.contract_items add column if not exists asset_id uuid;
alter table public.contract_items
  add constraint contract_items_asset_fk foreign key (asset_id, organization_id)
  references public.assets (id, organization_id) on delete set null (asset_id);
create index if not exists contract_items_asset_idx on public.contract_items (asset_id) where asset_id is not null;

-- Consolidado de Revisión: ahora el activo de cada fila es el de la línea y, si no tiene, los de sus productos.
create or replace function public.contract_billing_items(p_contract_id uuid, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with page as (
    select dl.id as dl_id, d.id as delivery_id, d.number, d.delivered_on, ci.id as item_id, ci.description, ci.created_at, ci.asset_id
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
  line_assets as (
    select p.dl_id, p.asset_id as aid from page p where p.asset_id is not null
    union
    select p.dl_id, ia.asset_id
    from page p
    join public.supply_sources ss on ss.contract_item_id = p.item_id
    join public.item_assets ia on ia.item_id = ss.item_id
    where p.asset_id is null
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
