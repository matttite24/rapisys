-- Items con sus existencias, para filtrar la lista de items por «con existencias» y «sin existencias» en el servidor (una
-- vista no se puede filtrar por una tabla relacionada desde la API, y traer todos los ids para filtrar no escala).
-- Sin lotes o con todos en 0 = sin existencias. Respeta los permisos de quien consulta. Se puede repetir sin error.
create or replace view public.items_with_stock with (security_invoker = true) as
select
  i.id, i.organization_id, i.sku, i.name, i.tdr_name, i.internal_code, i.barcode, i.line, i.category_id,
  i.part_numbers, i.margin_percent, i.is_active,
  coalesce(s.on_hand, 0) as on_hand
from public.items i
left join public.item_stock s on s.item_id = i.id;
