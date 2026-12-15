-- Búsqueda de la lista de Bodega: además de nombre, nombre TDR, SKU, código interno, código de barras y números de parte, el texto de
-- búsqueda del item incluye ahora la descripción, la línea (marca), la unidad y los valores de sus especificaciones.
-- (La categoría vive en otra tabla: la busca la aplicación.)
-- La columna calculada depende de la función, así que se recrea junto con su índice y la vista que la expone.

drop view if exists public.items_with_stock;
drop index if exists public.items_search_text_trgm_idx;
alter table public.items drop column if exists search_text;

create or replace function public.item_search_full(
  p_name text, p_tdr text, p_sku text, p_code text, p_barcode text, p_parts text[],
  p_description text, p_line text, p_unit text, p_specs jsonb
)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(
    coalesce(p_name, '') || ' ' || coalesce(p_tdr, '') || ' ' || coalesce(p_sku, '') || ' ' || coalesce(p_code, '') || ' ' ||
    coalesce(p_barcode, '') || ' ' || coalesce(array_to_string(p_parts, ' '), '') || ' ' ||
    coalesce(p_description, '') || ' ' || coalesce(p_line, '') || ' ' || coalesce(p_unit, '') || ' ' ||
    coalesce((select string_agg(v.value, ' ') from jsonb_each_text(case when jsonb_typeof(p_specs) = 'object' then p_specs else '{}'::jsonb end) v), '')
  )
$$;

alter table public.items
  add column search_text text generated always as (
    public.item_search_full(name, tdr_name, sku, internal_code, barcode, part_numbers, description, line, unit, specs)
  ) stored;

create index items_search_text_trgm_idx on public.items using gin (search_text extensions.gin_trgm_ops);

drop function if exists public.item_search_full(text, text, text, text, text, text[]);

create view public.items_with_stock with (security_invoker = true) as
select
  i.id, i.organization_id, i.sku, i.name, i.tdr_name, i.internal_code, i.barcode, i.line, i.category_id,
  i.part_numbers, i.margin_percent, i.is_active,
  coalesce(s.on_hand, 0) as on_hand,
  i.is_service,
  i.search_text
from public.items i
left join public.item_stock s on s.item_id = i.id;
grant select on public.items_with_stock to authenticated;
