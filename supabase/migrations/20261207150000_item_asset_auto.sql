-- Compatibilidad automática: cuando un item se asigna a una línea de un proceso que tiene activo (el de la línea o, si no tiene,
-- el de su lista), ese item queda vinculado como compatible con el activo. Sirve para que el catálogo de la bodega aprenda solo qué
-- repuestos usa cada vehículo o maquinaria. Los servicios no se vinculan. Si la relación ya existe no pasa nada.
create or replace function public.item_asset_link_line(p_line_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.item_assets (organization_id, item_id, asset_id)
  select distinct ss.organization_id, ss.item_id, coalesce(ci.asset_id, cl.asset_id)
  from public.supply_sources ss
  join public.contract_items ci on ci.id = ss.contract_item_id
  left join public.contract_lists cl on cl.id = ci.list_id
  join public.items i on i.id = ss.item_id and i.organization_id = ss.organization_id
  where ss.contract_item_id = p_line_id
    and coalesce(ci.asset_id, cl.asset_id) is not null
    and not i.is_service
  on conflict (item_id, asset_id) do nothing;
end;
$$;
revoke execute on function public.item_asset_link_line(uuid) from public, anon, authenticated;

-- Al asignar un item a una línea (de la bodega o reservado de una factura).
create or replace function public.item_asset_on_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.item_asset_link_line(new.contract_item_id);
  return null;
end;
$$;
create trigger supply_sources_item_asset
  after insert on public.supply_sources
  for each row execute function public.item_asset_on_source();

-- Al ponerle activo a una línea que ya tenía items asignados.
create or replace function public.item_asset_on_line_asset()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.asset_id is not null and new.asset_id is distinct from old.asset_id then
    perform public.item_asset_link_line(new.id);
  end if;
  return null;
end;
$$;
create trigger contract_items_item_asset
  after update of asset_id on public.contract_items
  for each row execute function public.item_asset_on_line_asset();

-- Al ponerle activo a una lista cuyas líneas ya tenían items asignados.
create or replace function public.item_asset_on_list_asset()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line uuid;
begin
  if new.asset_id is not null and new.asset_id is distinct from old.asset_id then
    for v_line in select id from public.contract_items where list_id = new.id and asset_id is null loop
      perform public.item_asset_link_line(v_line);
    end loop;
  end if;
  return null;
end;
$$;
create trigger contract_lists_item_asset
  after update of asset_id on public.contract_lists
  for each row execute function public.item_asset_on_list_asset();
