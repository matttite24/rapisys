"use server";

import { withVatCents } from "@/lib/money";
import { VAT_RATE } from "@/lib/contracts";

import { requireUser } from "@/lib/auth";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import { applySearch, cleanSearch } from "@/lib/search";
import { pageRange } from "@/lib/pagination";
import { isSchemaError, logDbError, SCHEMA_MESSAGE, type DbError } from "@/lib/db-error";
import { stockFilter, warehouseKind, type WarehouseView, type WarehouseItem, type WarehouseAsset } from "@/lib/warehouse";

function message(error: DbError) { logDbError("bodega", error); return isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo cargar el catálogo. Inténtalo de nuevo."; }
export async function loadWarehouse(org: string, selected: string, search: string, requestedPage = 1, stockSelected = ""): Promise<{ view?: WarehouseView; error?: string }> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "Organización no disponible." };
  const db = await createClient();
  const kind = warehouseKind(selected), q = cleanSearch(search).slice(0, 200);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 100000 ? requestedPage : 1;
  if (kind === "activos") {
    let query = db.from("assets").select("id, kind, name, unit_number, brand, model, year, plate, serial, identifier", { count: "exact" })
      .eq("organization_id", orgId).order("kind").order("name").order("id").range(...pageRange(page));
    query = applySearch(query, ["name", "unit_number", "brand", "model", "plate", "serial", "identifier"], q);
    const { data, count, error } = await query;
    if (error) return { error: message(error) };
    return { view: { kind, q, page, total: count ?? 0, rows: (data ?? []) as WarehouseAsset[] } };
  }
  // Con filtro de existencias se lee la vista que trae las unidades de cada item; sin filtro, la tabla de siempre.
  const stockMode = stockFilter(stockSelected);
  // La búsqueda va sobre `search_text` (nombre, SKU, códigos y todos los números de parte, buscando un pedazo de cualquiera). Si la
  // migración que lo crea aún no se aplicó, se busca como antes: los números de parte solo completos.
  const categoriesQuery = db.from("item_categories").select("id, name").eq("organization_id", orgId);
  const categories = await categoriesQuery;
  if (categories.error) return { error: message(categories.error) };
  // La categoría está en otra tabla: cada palabra de la búsqueda también coincide con los items de las categorías cuyo nombre la contiene.
  const byCategory = (w: string) => {
    const ids = (categories.data ?? []).filter((c) => c.name.toLowerCase().includes(w.toLowerCase())).map((c) => c.id);
    return ids.length ? [`category_id.in.(${ids.join(",")})`] : [];
  };
  const build = (withText: boolean) => {
    let query = db.from(stockMode ? "items_with_stock" : "items").select("id, sku, name, line, category_id, part_numbers, margin_percent, is_active", { count: "exact" })
      .eq("organization_id", orgId).eq("is_service", false).order("name").order("id").range(...pageRange(page));
    if (stockMode === "con") query = query.gt("on_hand", 0);
    else if (stockMode === "sin") query = query.lte("on_hand", 0);
    return withText
      ? applySearch(query, ["search_text"], q, byCategory)
      : applySearch(query, ["name", "tdr_name", "internal_code", "barcode", "sku"], q, (w) => [`part_numbers.cs.{${w}}`, ...byCategory(w)]);
  };
  const first = await build(true);
  const items = q && first.error && isSchemaError(first.error) ? await build(false) : first;
  if (items.error) return { error: message(items.error) };
  const rows = (items.data ?? []) as { id: string; sku: string | null; name: string; line: string | null; category_id: string | null; part_numbers: string[]; margin_percent: number; is_active: boolean }[];
  const ids = rows.map((row) => row.id);
  // Costos y existencias son independientes; se cargan juntos para la página visible.
  const [prices, stock] = ids.length ? await Promise.all([
    db.from("item_supplier_prices").select("item_id, unit_cost_cents, vat_rate").in("item_id", ids),
    db.from("item_stock").select("item_id, on_hand").in("item_id", ids),
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  if (prices.error) return { error: message(prices.error) };
  if (stock.error) return { error: message(stock.error) };
  // Costo con IVA (lo realmente pagado) del proveedor más barato: sobre ese valor se aplica el margen.
  const best = new Map<string, number>();
  for (const price of prices.data ?? []) {
    const cost = withVatCents(Number(price.unit_cost_cents), Number(price.vat_rate ?? VAT_RATE));
    if (!best.has(price.item_id) || cost < best.get(price.item_id)!) best.set(price.item_id, cost);
  }
  const cats = new Map((categories.data ?? []).map((row) => [row.id, row.name]));
  const onHand = new Map((stock.data ?? []).map((row) => [row.item_id, Number(row.on_hand)]));
  const result: WarehouseItem[] = rows.map((row) => ({
    id: row.id, sku: row.sku, name: row.name, line: row.line, category: cats.get(row.category_id ?? "") ?? null,
    part_numbers: row.part_numbers, margin_percent: Number(row.margin_percent), is_active: row.is_active,
    costCents: best.get(row.id) ?? null, stock: onHand.get(row.id) ?? 0,
  }));
  return { view: { kind, q, page, total: items.count ?? 0, rows: result, ...(stockMode ? { stock: stockMode } : {}) } };
}
