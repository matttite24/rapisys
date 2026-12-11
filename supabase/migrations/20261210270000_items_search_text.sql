-- Búsqueda de productos por parte de un código. La lista de Bodega buscaba los números de parte como valores completos (un filtro de
-- arreglo): «1R-0716» lo encontraba, pero «1R» o «0716» no. PostgREST no puede buscar un pedazo de texto dentro de un arreglo, así que el
-- texto de búsqueda del producto (nombre, nombre TDR, SKU, código interno, código de barras y todos sus números de parte) pasa a una
-- columna calculada que sí se puede filtrar con «contiene», con su índice.

create or replace function public.item_search_full(p_name text, p_tdr text, p_sku text, p_code text, p_barcode text, p_parts text[])
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(
    coalesce(p_name, '') || ' ' || coalesce(p_tdr, '') || ' ' || coalesce(p_sku, '') || ' ' || coalesce(p_code, '') || ' ' ||
    coalesce(p_barcode, '') || ' ' || coalesce(array_to_string(p_parts, ' '), '')
  )
$$;

alter table public.items
  add column if not exists search_text text generated always as (
    public.item_search_full(name, tdr_name, sku, internal_code, barcode, part_numbers)
  ) stored;

create index if not exists items_search_text_trgm_idx on public.items using gin (search_text extensions.gin_trgm_ops);

-- La vista de la bodega con filtro de existencias expone la columna (una columna nueva va al final).
create or replace view public.items_with_stock with (security_invoker = true) as
select
  i.id, i.organization_id, i.sku, i.name, i.tdr_name, i.internal_code, i.barcode, i.line, i.category_id,
  i.part_numbers, i.margin_percent, i.is_active,
  coalesce(s.on_hand, 0) as on_hand,
  i.is_service,
  i.search_text
from public.items i
left join public.item_stock s on s.item_id = i.id;
