// Reporte de adquisición y pagos de un proceso. Las cuentas las hace la base (acquisition_report); aquí se leen los
// nombres y se arma el documento del motor único (Excel). Sin dependencias del servidor en acquisitionDoc: se prueba sola.
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatIso } from "@/lib/dates";
import { PAY_METHODS } from "@/lib/payments";
import { purchaseCode } from "@/lib/purchase-code";
import type { Cell, TableSheet } from "@/lib/table-excel";

export type AcqPayment = { id: string; kind: "payment" | "advance" | "credit_note"; amount_cents: number; method: string | null; reference: string; bank_on: string | null; recorded_on: string; account_id: string | null };
export type AcqInvoice = {
  id: string; seq: number | null; number: string | null; supplier_id: string | null; purchased_on: string; contract_code: string; payable_cents: number;
  delivered_cents: number; delivered_services_cents: number; stock_cents: number; services_cents: number; payments: AcqPayment[];
};
export type AcqInitial = { supplier_id: string | null; delivered_cents: number; delivered_services_cents: number };
export type AcqData = { invoices: AcqInvoice[]; initial: AcqInitial[]; suppliers: { supplier_id: string | null; stock_cents: number }[] };

export type AcqDoc = { title: string; info: [string, string][]; sheets: TableSheet[] };

const INITIAL = "Carga inicial";
const n = (v: unknown) => Number(v ?? 0);

export function acquisitionDoc(
  data: AcqData,
  names: Map<string, string>,
  banks: Map<string, { bank: string; number: string }>,
  filters: string[],
): AcqDoc {
  const supplier = (id: string | null) => (id ? (names.get(id) ?? "—") : "—");
  // Remanente del proveedor (valor del stock que le queda en bodega): va una sola vez por proveedor, en su primera fila, para que el
  // total de la columna sea el valor de la bodega.
  const stockOf = new Map(data.suppliers.map((x) => [x.supplier_id, n(x.stock_cents)]));
  const shown = new Set<string | null>();
  const remnant = (id: string | null): Cell => {
    if (shown.has(id)) return null;
    shown.add(id);
    return stockOf.get(id) ?? 0;
  };
  const rows: Cell[][] = [];
  for (const inv of data.invoices) {
    const head = (i: number): Cell[] => i === 0
      ? [n(inv.payable_cents), n(inv.delivered_cents), n(inv.stock_cents), n(inv.services_cents), n(inv.delivered_services_cents), remnant(inv.supplier_id)]
      : [null, null, null, null, null, null];
    const who: Cell[] = [supplier(inv.supplier_id), [purchaseCode(inv.seq), inv.number].filter(Boolean).join(" · "), inv.purchased_on, inv.contract_code];
    if (inv.payments.length === 0) {
      rows.push([null, "", "", "", "Sin pago registrado", ...who, null, ...head(0)]);
      continue;
    }
    inv.payments.forEach((p, i) => {
      const acc = p.account_id ? banks.get(p.account_id) : undefined;
      const kind = p.kind === "advance" ? "Anticipo aplicado" : p.kind === "credit_note" ? `Nota de crédito${p.reference ? ` N.º ${p.reference}` : ""}` : (p.method ? (PAY_METHODS[p.method as keyof typeof PAY_METHODS] ?? p.method) : "Pago");
      rows.push([p.bank_on ?? p.recorded_on, p.bank_on ? "Estado de cuenta" : p.kind === "credit_note" ? "Aplicación de la nota" : "Registro del pago", acc?.bank ?? (p.kind === "credit_note" ? "Sin banco" : "—"), acc?.number ?? "—", kind, ...who, n(p.amount_cents), ...head(i)]);
    });
  }
  // Lo que no tiene factura (carga inicial y ajustes), por proveedor del lote.
  for (const x of data.initial) {
    rows.push([null, "", "", "", "—", supplier(x.supplier_id), INITIAL, null, "", null, null, n(x.delivered_cents), null, null, n(x.delivered_services_cents), remnant(x.supplier_id)]);
  }
  const invoices: TableSheet = {
    name: "Adquisición y pagos", title: "Adquisición y pagos", totalLabel: "Total",
    cols: [
      { title: "Fecha del movimiento bancario", width: 16, fmt: "date" }, { title: "Fecha según", width: 16 }, { title: "Banco", width: 20 }, { title: "Cuenta", width: 18, fmt: "text" },
      { title: "Movimiento", width: 18 }, { title: "Proveedor", width: 30 }, { title: "Factura", width: 24 }, { title: "Fecha de compra", width: 14, fmt: "date" }, { title: "Proceso", width: 14 },
      { title: "Monto del pago", width: 14, fmt: "usd", total: true }, { title: "Monto de la factura (comprado)", width: 18, fmt: "usd", total: true },
      { title: "Entregado", width: 14, fmt: "usd", total: true }, { title: "Remanente en bodega", width: 16, fmt: "usd", total: true },
      { title: "Servicios comprados", width: 16, fmt: "usd", total: true }, { title: "Servicios entregados", width: 16, fmt: "usd", total: true },
      { title: "Remanente del proveedor", width: 16, fmt: "usd", total: true },
    ],
    rows,
    empty: "No hay facturas para este reporte.",
    notes: [
      "Una fila por pago de la factura (transferencias, anticipos aplicados y notas de crédito; estas últimas no mueven dinero del banco). Los montos de la factura (comprado, entregado, remanente y servicios) van en la primera fila de cada factura, para que los totales no se repitan.",
      "Fecha del movimiento bancario = la del movimiento del estado de cuenta enlazado al pago; si todavía no está enlazado, la fecha del registro del pago (columna «Fecha según»).",
      "Valores con IVA y transporte. Entregado = costo de lo asignado a líneas con entrega vigente. Remanente en bodega = lo que queda en los lotes de esa factura, a su costo (sin servicios).",
      "Remanente del proveedor = valor en dinero del stock que le queda en bodega hoy (todas sus facturas y su carga inicial); va una vez por proveedor y no depende del rango de fechas.",
      `«${INITIAL}»: lo entregado a este proceso desde la bodega sin factura (carga inicial o ajustes), por proveedor del lote; con un rango de fechas, solo lo de entregas dentro de él.`,
    ],
  };
  return { title: "Adquisición y pagos", info: [["Facturas", filters.length ? filters.join(" · ") : "Todas"]], sheets: [invoices] };
}

export function filterByPaymentDate(invoices: AcqInvoice[], range: { from?: string; to?: string }): AcqInvoice[] {
  const inRange = (iso: string) => (!range.from || iso >= range.from) && (!range.to || iso <= range.to);
  return invoices
    .map((inv) => ({ ...inv, payments: inv.payments.filter((p) => inRange(p.bank_on ?? p.recorded_on)) }))
    .filter((inv) => inv.payments.length > 0);
}

const chunks = <T,>(xs: T[], size = 100) => Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size));

// cut = "purchase": las facturas cuya fecha de compra cae en el rango (con todos sus pagos). cut = "bank": todas las facturas, pero solo
// los pagos cuya fecha (la del banco, o la del registro si aún no está enlazado) cae en el rango; sin pagos en el rango, la factura no sale.
export async function loadAcquisition(supabase: SupabaseClient, orgId: string, contractId: string, range: { from?: string; to?: string }, cut: "purchase" | "bank" | "delivery" = "purchase"): Promise<AcqDoc | null> {
  const ranged = Boolean(range.from || range.to);
  const byBank = cut === "bank" && ranged;
  const byDelivery = cut === "delivery" && ranged;
  // Por banco, la base trae todas las facturas (p_cut «bank») y las fechas solo filtran la carga inicial por fecha de entrega; los
  // pagos del rango se eligen aquí.
  const { data, error } = await supabase.rpc("acquisition_report", { p_contract: contractId, p_from: range.from || null, p_to: range.to || null, p_cut: byBank ? "bank" : byDelivery ? "delivery" : "purchase" });
  if (error || !data) {
    console.error("reporte de adquisición:", error);
    return null;
  }
  const d = data as AcqData;
  if (byBank) d.invoices = filterByPaymentDate(d.invoices, range);
  const supplierIds = [...new Set([...d.invoices.map((i) => i.supplier_id), ...d.initial.map((i) => i.supplier_id), ...d.suppliers.map((s) => s.supplier_id)].filter((v): v is string => !!v))];
  const [sup, banks] = await Promise.all([
    Promise.all(chunks(supplierIds).map((ids) => supabase.from("suppliers").select("id, name").in("id", ids))),
    supabase.from("bank_accounts").select("id, bank, account_number").eq("organization_id", orgId).limit(1000),
  ]);
  if (sup.some((r) => r.error) || banks.error) return null;
  const names = new Map(sup.flatMap((r) => (r.data ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));
  const bankMap = new Map(((banks.data ?? []) as { id: string; bank: string; account_number: string }[]).map((b) => [b.id, { bank: b.bank, number: b.account_number }]));
  const filters = [byBank ? "Pagos" : "Facturas", ...(range.from || range.to ? [`${byBank ? "con movimiento bancario" : byDelivery ? "con entregas" : "con fecha de compra"} del ${range.from ? formatIso(range.from) : "…"} al ${range.to ? formatIso(range.to) : "…"}`] : [])];
  if (!range.from && !range.to) filters.splice(0, filters.length, "Todas las facturas");
  return acquisitionDoc(d, names, bankMap, filters);
}
