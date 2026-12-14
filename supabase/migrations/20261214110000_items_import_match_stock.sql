-- items_import_match: además de qué item coincide, dice si ya tiene lotes de inventario (has_stock). La pantalla de revisión lo usa
-- para avisar, antes de importar, que a esas filas no se les sumará la cantidad del archivo.

create or replace function public.items_import_match(p_org uuid, p_rows jsonb)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with r as (
    select (x ->> 'i')::int as i,
           nullif(lower(trim(x ->> 'sku')), '') as sku,
           nullif(lower(trim(x ->> 'internal_code')), '') as code,
           nullif(trim(x ->> 'barcode'), '') as barcode,
           array(select lower(trim(p)) from jsonb_array_elements_text(coalesce(x -> 'parts', '[]'::jsonb)) p where trim(p) <> '') as parts,
           nullif(lower(trim(x ->> 'name')), '') as name
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x
  )
  select coalesce(jsonb_agg(jsonb_build_object('i', r.i, 'id', m.id, 'name', m.name, 'sku', m.sku, 'by', m.by,
    'has_stock', exists (select 1 from public.stock_lots sl where sl.item_id = m.id)) order by r.i), '[]'::jsonb)
  from r
  cross join lateral (
    select it.id, it.name, it.sku, c.by
    from public.items it
    cross join lateral (
      select case
        when r.sku is not null and lower(it.sku) = r.sku then 1
        when r.code is not null and (lower(it.internal_code) = r.code or r.code = any (array(select lower(p) from unnest(it.part_numbers) p))) then 2
        when r.barcode is not null and it.barcode = r.barcode then 3
        when cardinality(r.parts) > 0 and exists (select 1 from unnest(it.part_numbers) p where lower(p) = any (r.parts)) then 4
        when r.name is not null and lower(trim(it.name)) = r.name then 5
      end as rank
    ) k
    cross join lateral (
      select (array['sku', 'internal_code', 'barcode', 'part', 'name'])[k.rank] as by
    ) c
    where it.organization_id = p_org and k.rank is not null
    order by k.rank, it.created_at
    limit 1
  ) m
$$;
revoke execute on function public.items_import_match(uuid, jsonb) from public, anon;
grant execute on function public.items_import_match(uuid, jsonb) to authenticated;

