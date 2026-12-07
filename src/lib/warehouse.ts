import type { AssetKind } from "@/lib/items";
export type WarehouseKind = "items" | "activos" | "proveedores";
export const warehouseKind = (value: string): WarehouseKind => value === "activos" || value === "proveedores" ? value : "items";
export type WarehouseItem = {
  id: string; sku: string | null; name: string; line: string | null; category: string | null;
  part_numbers: string[]; margin_percent: number; is_active: boolean; costCents: number | null; stock: number; // costCents: con IVA
};
export type WarehouseAsset = {
  id: string; kind: AssetKind; name: string; unit_number: string | null; brand: string | null; model: string | null; year: number | null;
  plate: string | null; serial: string | null; identifier: string | null;
};
export type WarehouseSupplier = { id: string; name: string; ruc: string | null; city: string | null; address: string | null; company_contact: string | null; seller_contact: string | null };
// Filtro de existencias de la lista de items: todos, solo los que tienen unidades o solo los que no.
export type StockFilter = "" | "con" | "sin";
export const stockFilter = (value: string | null | undefined): StockFilter => (value === "con" || value === "sin" ? value : "");
export const STOCK_FILTERS: { key: StockFilter; label: string }[] = [
  { key: "", label: "Todos" },
  { key: "con", label: "Con existencias" },
  { key: "sin", label: "Sin existencias" },
];
export type WarehouseView = { q: string; page: number; total: number; stock?: StockFilter } & (
  { kind: "items"; rows: WarehouseItem[] } | { kind: "activos"; rows: WarehouseAsset[] } | { kind: "proveedores"; rows: WarehouseSupplier[] }
);
export function filterWarehouse(view: WarehouseView, q: string): WarehouseView {
  const text = q.toLowerCase();
  if (view.kind === "items") {
    const rows = view.rows.filter((row) => [row.name, row.sku].some((value) => value?.toLowerCase().includes(text)) || row.part_numbers.includes(q));
    return { ...view, q, page: 1, rows, total: rows.length };
  }
  if (view.kind === "proveedores") {
    const rows = view.rows.filter((row) => [row.name, row.ruc, row.city, row.address, row.company_contact, row.seller_contact].some((value) => value?.toLowerCase().includes(text)));
    return { ...view, q, page: 1, rows, total: rows.length };
  }
  const rows = view.rows.filter((row) => [row.name, row.unit_number, row.brand, row.model, row.plate, row.serial, row.identifier].some((value) => value?.toLowerCase().includes(text)));
  return { ...view, q, page: 1, rows, total: rows.length };
}
