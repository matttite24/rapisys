-- Varios activos por línea: una línea con cantidad 2 puede llevar 2 activos (uno por unidad). El tope es la cantidad de la
-- línea (parte entera, mínimo 1). `contract_items.asset_id` se conserva como el PRIMER activo de la línea, para que lo que ya
-- lo lee (vistas, revisión, triggers de compatibilidad) siga funcionando.
create table if not exists public.contract_item_assets (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contract_item_id uuid not null references public.contract_items (id) on delete cascade,
  asset_id uuid not null,
  position integer not null default 0,
  primary key (contract_item_id, asset_id),
  foreign key (asset_id, organization_id) references public.assets (id, organization_id) on delete cascade
);
create index if not exists contract_item_assets_asset_idx on public.contract_item_assets (asset_id);

alter table public.contract_item_assets enable row level security;
create policy "contract_item_assets: miembros leen" on public.contract_item_assets
  for select to authenticated using (public.is_member(organization_id));
create policy "contract_item_assets: admin y operador crean" on public.contract_item_assets
  for insert to authenticated with check (public.has_role(organization_id, array['admin','operator']::public.org_role[]));
create policy "contract_item_assets: admin y operador borran" on public.contract_item_assets
  for delete to authenticated using (public.has_role(organization_id, array['admin','operator']::public.org_role[]));

-- Lo que ya estaba asignado pasa a la tabla.
insert into public.contract_item_assets (organization_id, contract_item_id, asset_id, position)
select organization_id, id, asset_id, 0 from public.contract_items where asset_id is not null
on conflict do nothing;

-- El primer activo de la tabla es el `asset_id` de la línea.
create or replace function public.contract_item_assets_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line uuid := coalesce(new.contract_item_id, old.contract_item_id);
begin
  update public.contract_items ci
  set asset_id = (select a.asset_id from public.contract_item_assets a where a.contract_item_id = v_line order by a.position, a.asset_id limit 1)
  where ci.id = v_line
    and ci.asset_id is distinct from (select a.asset_id from public.contract_item_assets a where a.contract_item_id = v_line order by a.position, a.asset_id limit 1);
  return null;
end;
$$;
create trigger contract_item_assets_sync
  after insert or delete on public.contract_item_assets
  for each row execute function public.contract_item_assets_sync();

-- Reemplaza los activos de una línea (ordenados). Atómico y con tope por cantidad.
create or replace function public.contract_line_assets_set(p_line_id uuid, p_asset_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org uuid;
  v_qty numeric;
  v_ids uuid[];
begin
  select organization_id, quantity into v_org, v_qty from public.contract_items where id = p_line_id;
  if v_org is null then raise exception 'line_not_found'; end if;
  select coalesce(array_agg(x order by o), '{}') into v_ids
  from (select x, min(o) as o from unnest(coalesce(p_asset_ids, '{}')) with ordinality as t(x, o) group by x) s;
  if coalesce(array_length(v_ids, 1), 0) > greatest(floor(v_qty), 1) then raise exception 'too_many_assets'; end if;

  delete from public.contract_item_assets where contract_item_id = p_line_id and not (asset_id = any (v_ids));
  insert into public.contract_item_assets (organization_id, contract_item_id, asset_id, position)
  select v_org, p_line_id, x, (o - 1)::int from unnest(v_ids) with ordinality as t(x, o)
  on conflict (contract_item_id, asset_id) do update set position = excluded.position;
  -- El primero manda en `asset_id` aunque solo cambie el orden.
  update public.contract_items set asset_id = v_ids[1] where id = p_line_id and asset_id is distinct from v_ids[1];
end;
$$;
revoke execute on function public.contract_line_assets_set(uuid, uuid[]) from public, anon;
grant execute on function public.contract_line_assets_set(uuid, uuid[]) to authenticated;

-- Compatibilidad automática: ahora con todos los activos de la línea.
create or replace function public.item_asset_link_line(p_line_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.item_assets (organization_id, item_id, asset_id)
  select distinct ss.organization_id, ss.item_id, a.asset_id
  from public.supply_sources ss
  join public.contract_items ci on ci.id = ss.contract_item_id
  left join public.contract_lists cl on cl.id = ci.list_id
  join public.items i on i.id = ss.item_id and i.organization_id = ss.organization_id
  cross join lateral (
    select asset_id from public.contract_item_assets where contract_item_id = ci.id
    union
    select coalesce(ci.asset_id, cl.asset_id) where coalesce(ci.asset_id, cl.asset_id) is not null
  ) a
  where ss.contract_item_id = p_line_id
    and not i.is_service
  on conflict (item_id, asset_id) do nothing;
end;
$$;
revoke execute on function public.item_asset_link_line(uuid) from public, anon, authenticated;

create or replace function public.item_asset_on_line_assets()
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
create trigger contract_item_assets_item_asset
  after insert on public.contract_item_assets
  for each row execute function public.item_asset_on_line_assets();
