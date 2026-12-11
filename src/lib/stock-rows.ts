import type { SupabaseClient } from "@supabase/supabase-js";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, type DbError } from "@/lib/db-error";
import { finalUnitCost } from "@/lib/vat-cost";

// costCents: costo final por unidad (con IVA, transporte y descuento al pagar).
export type LotOption = { id: string; supplier: string; costCents: number | null; remaining: number };
export type StockResult = {
  id: string;
  name: string;
  tdrName?: string | null;
  sku: string | null;
  partNumbers: string[];
  onHand: number;
  lots: LotOption[];
};

type FoundItem = { id: string; sku: string | null; name: string; part_numbers: string[] };
type StockLot = {
  id: string; item_id: string; supplier_id: string | null; unit_cost_cents: number | null; unit_freight_cents: number | null; remaining_qty: number;
  purchase_lines?: { vat_rate: number | null } | { vat_rate: number | null }[] | null;
};

function fail(error: DbError): never {
  logDbError("existencias de la bodega", error);
  throw new Error(isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar las existencias. Inténtalo de nuevo.");
}

// Completa productos ya encontrados con su Nombre TDR y sus lotes con existencias (el más barato primero). Los que tienen
// existencias van primero. Con `invoiceId` solo cuentan los lotes de esa factura.
export async function loadStockRows(supabase: SupabaseClient, orgId: string, rows: FoundItem[], invoiceId?: string): Promise<StockResult[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const loadLots = async () => {
    const out: StockLot[] = [];
    // Una página de productos puede tener miles de lotes: no perder saldos por el tope de la API.
    const batchSize = 500;
    for (let offset = 0; ; offset += batchSize) {
      let lotsQuery = supabase.from("stock_lots")
        .select(invoiceId
          ? "id, item_id, supplier_id, unit_cost_cents, unit_freight_cents, remaining_qty, purchase_lines!inner(purchase_id, vat_rate)"
          : "id, item_id, supplier_id, unit_cost_cents, unit_freight_cents, remaining_qty, purchase_lines(vat_rate)")
        .eq("organization_id", orgId)
        .in("item_id", ids)
        .gt("remaining_qty", 0)
        .order("created_at").order("id")
        .range(offset, offset + batchSize - 1);
      if (invoiceId) lotsQuery = lotsQuery.eq("purchase_lines.purchase_id", invoiceId);
      const { data, error } = await lotsQuery;
      if (error) fail(error);
      const batch = (data ?? []) as unknown as StockLot[];
      out.push(...batch);
      if (batch.length < batchSize) break;
    }
    return out;
  };
  // Nombre TDR de cada producto (la búsqueda no lo trae) y sus lotes con existencias, a la vez.
  const [tdrResult, lots] = await Promise.all([supabase.from("items").select("id, tdr_name").in("id", ids), loadLots()]);
  if (tdrResult.error) fail(tdrResult.error);
  const tdrById = new Map(((tdrResult.data ?? []) as { id: string; tdr_name: string | null }[]).map((r) => [r.id, r.tdr_name]));

  const supplierIds = [...new Set(lots.map((l) => l.supplier_id).filter((x): x is string => !!x))];
  const { data: sups, error: supplierError } = supplierIds.length
    ? await supabase.from("suppliers").select("id, name").in("id", supplierIds)
    : { data: [], error: null };
  if (supplierError) fail(supplierError);
  const supplierById = new Map(((sups ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));

  return rows
    .map((r) => {
      const mine: LotOption[] = lots
        .filter((l) => l.item_id === r.id)
        .map((l) => ({
          id: l.id,
          supplier: l.supplier_id ? (supplierById.get(l.supplier_id) ?? "") : "",
          // El IVA es el de la línea de factura del lote (15 % si el lote se cargó a mano).
          costCents: l.unit_cost_cents === null ? null
            : finalUnitCost(Number(l.unit_cost_cents), (Array.isArray(l.purchase_lines) ? l.purchase_lines[0] : l.purchase_lines)?.vat_rate, l.unit_freight_cents),
          remaining: Number(l.remaining_qty),
        }))
        // Más barato primero; sin costo conocido, al final.
        .sort((a, b) => (a.costCents ?? Infinity) - (b.costCents ?? Infinity));
      return {
        id: r.id,
        name: r.name,
        tdrName: tdrById.get(r.id) ?? null,
        sku: r.sku,
        partNumbers: r.part_numbers ?? [],
        onHand: mine.reduce((s, l) => s + l.remaining, 0),
        lots: mine,
      };
    })
    // Con existencias primero.
    .sort((a, b) => Number(b.onHand > 0) - Number(a.onHand > 0));
}
