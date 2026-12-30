// Reporte de adquisición y pagos de un proceso. Las cuentas las hace la base (acquisition_report); aquí se leen los
// nombres y se arma el documento del motor único (Excel). Sin dependencias del servidor en acquisitionDoc: se prueba sola.
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatIso } from "@/lib/dates";
import { monthOf } from "@/lib/months";
import { PAY_METHODS } from "@/lib/payments";
import { purchaseCode } from "@/lib/purchase-code";
import type { Cell, TableSheet } from "@/lib/table-excel";

export type AcqPayment = { id: string; kind: "payment" | "advance" | "credit_note"; amount_cents: number; method: string | null; reference: string; bank_on: string | null; recorded_on: string; account_id: string | null };
export type AcqInvoice = {
  id: string; seq: number | null; number: string | null; supplier_id: string | null; purchased_on: string; charged_on: string; contract_code: string; payable_cents: number;
  delivered_cents: number; delivered_services_cents: number; stock_cents: number; services_cents: number; payments: AcqPayment[];
};
export type AcqInitial = { supplier_id: string | null; delivered_cents: number; delivered_services_cents: number };
// Cheque posfechado de una factura, todavía sin cobrar: se muestra aparte y no suma a lo pagado.
export type AcqCheque = { purchase_id: string; amount_cents: number; issued_on: string; due_on: string; reference: string; account_id: string | null };
export type AcqData = { invoices: AcqInvoice[]; initial: AcqInitial[]; suppliers: { supplier_id: string | null; stock_cents: number }[]; cheques?: AcqCheque[] };

// Lote de una factura que todavía tiene unidades en bodega.
export type AcqRemnant = { purchase_id: string; item: string; sku: string | null; quantity: number; value_cents: number };
// Un item sin factura (carga inicial o ajustes), por proveedor del lote: lo entregado a este proceso y lo que sigue en bodega.
export type AcqInitialItem = { supplier_id: string | null; item: string; sku: string | null; is_service: boolean; delivered_qty: number; delivered_cents: number; stock_qty: number; stock_cents: number };
// Lo comprado en el período (por fecha de compra, sea cual sea el corte) y lo que de eso sigue en bodega.
export type AcqPeriod = { invoices: AcqInvoice[]; remnants: AcqRemnant[]; initial?: AcqInitialItem[] };

export type AcqDoc = { title: string; info: [string, string][]; sheets: TableSheet[] };

const INITIAL = "Carga inicial";
const n = (v: unknown) => Number(v ?? 0);

export function acquisitionDoc(
  data: AcqData,
  names: Map<string, string>,
  banks: Map<string, { bank: string; number: string }>,
  filters: string[],
  period?: AcqPeriod,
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
  // La columna de cheques solo aparece cuando hay alguno pendiente.
  const cheques = data.cheques ?? [];
  const withCheques = data.invoices.some((i) => cheques.some((c) => c.purchase_id === i.id));
  const tail: Cell[] = withCheques ? [null] : [];
  for (const inv of data.invoices) {
    const head = (i: number): Cell[] => i === 0
      ? [n(inv.payable_cents), n(inv.delivered_cents), n(inv.stock_cents), n(inv.services_cents), n(inv.delivered_services_cents), remnant(inv.supplier_id)]
      : [null, null, null, null, null, null];
    const who: Cell[] = [supplier(inv.supplier_id), [purchaseCode(inv.seq), inv.number].filter(Boolean).join(" · "), inv.purchased_on, monthOf(inv.charged_on), inv.contract_code];
    const pending = cheques.filter((c) => c.purchase_id === inv.id);
    if (inv.payments.length === 0 && pending.length === 0) {
      rows.push([null, "", "", "", "Sin pago registrado", ...who, null, ...head(0), ...tail]);
      continue;
    }
    inv.payments.forEach((p, i) => {
      const acc = p.account_id ? banks.get(p.account_id) : undefined;
      const kind = p.kind === "advance" ? "Anticipo aplicado" : p.kind === "credit_note" ? `Nota de crédito${p.reference ? ` N.º ${p.reference}` : ""}` : (p.method ? (PAY_METHODS[p.method as keyof typeof PAY_METHODS] ?? p.method) : "Pago");
      rows.push([p.bank_on ?? p.recorded_on, p.bank_on ? "Estado de cuenta" : p.kind === "credit_note" ? "Aplicación de la nota" : "Registro del pago", acc?.bank ?? (p.kind === "credit_note" ? "Sin banco" : "—"), acc?.number ?? "—", kind, ...who, n(p.amount_cents), ...head(i), ...tail]);
    });
    pending.forEach((c, i) => {
      const acc = c.account_id ? banks.get(c.account_id) : undefined;
      rows.push([c.due_on, "Cobro previsto", acc?.bank ?? "—", acc?.number ?? "—", `Cheque posfechado N.º ${c.reference} (por cobrar)`, ...who, null, ...head(inv.payments.length + i), n(c.amount_cents)]);
    });
  }
  // Lo que no tiene factura (carga inicial y ajustes), por proveedor del lote.
  for (const x of data.initial) {
    rows.push([null, "", "", "", "—", supplier(x.supplier_id), INITIAL, null, "", "", null, null, n(x.delivered_cents), null, null, n(x.delivered_services_cents), remnant(x.supplier_id), ...tail]);
  }
  const invoices: TableSheet = {
    name: "Adquisición y pagos", title: "Adquisición y pagos", totalLabel: "Total",
    cols: [
      { title: "Fecha del movimiento bancario", width: 16, fmt: "date" }, { title: "Fecha según", width: 16 }, { title: "Banco", width: 20 }, { title: "Cuenta", width: 18, fmt: "text" },
      { title: "Movimiento", width: 18 }, { title: "Proveedor", width: 30 }, { title: "Factura", width: 24 }, { title: "Fecha de compra", width: 14, fmt: "date" }, { title: "Período", width: 10, fmt: "text" }, { title: "Proceso", width: 14 },
      { title: "Monto del pago", width: 14, fmt: "usd", total: true }, { title: "Monto de la factura (comprado)", width: 18, fmt: "usd", total: true },
      { title: "Entregado", width: 14, fmt: "usd", total: true }, { title: "Remanente en bodega", width: 16, fmt: "usd", total: true },
      { title: "Servicios comprados", width: 16, fmt: "usd", total: true }, { title: "Servicios entregados", width: 16, fmt: "usd", total: true },
      { title: "Remanente del proveedor", width: 16, fmt: "usd", total: true },
      ...(withCheques ? [{ title: "Cheques por cobrar", width: 16, fmt: "usd", total: true } as const] : []),
    ],
    rows,
    empty: "No hay facturas para este reporte.",
    notes: [
      "Período = mes al que se carga la factura: el de su fecha o el que se eligió en Compras.",
      "Una fila por pago de la factura (transferencias, anticipos aplicados y notas de crédito; estas últimas no mueven dinero del banco). Los montos de la factura (comprado, entregado, remanente y servicios) van en la primera fila de cada factura, para que los totales no se repitan.",
      "Fecha del movimiento bancario = la del movimiento del estado de cuenta enlazado al pago; si todavía no está enlazado, la fecha del registro del pago (columna «Fecha según»).",
      "Valores con IVA y transporte. Entregado = costo de lo asignado a líneas con entrega vigente. Remanente en bodega = lo que queda en los lotes de esa factura, a su costo (sin servicios).",
      "Remanente del proveedor = valor en dinero del stock que le queda en bodega hoy (todas sus facturas y su carga inicial); va una vez por proveedor y no depende del rango de fechas.",
      `«${INITIAL}»: lo entregado a este proceso desde la bodega sin factura (carga inicial o ajustes), por proveedor del lote; con un rango de fechas, solo lo de entregas dentro de él. El detalle por item está en la hoja «${INITIAL}».`,
    ],
  };
  const sheets = period ? [invoices, ...periodSheets(period, supplier), initialSheet(period.initial ?? [], supplier)] : [invoices];
  return { title: "Adquisición y pagos", info: [["Facturas", filters.length ? filters.join(" · ") : "Todas"]], sheets };
}

function periodSheets({ invoices, remnants }: AcqPeriod, supplier: (id: string | null) => string): TableSheet[] {
  const byId = new Map(invoices.map((i) => [i.id, i]));
  const bought: TableSheet = {
    name: "Facturas compradas", title: "Facturas compradas en el período", totalLabel: "Total",
    cols: [
      { title: "Fecha de compra", width: 14, fmt: "date" }, { title: "Período", width: 10, fmt: "text" }, { title: "Factura", width: 24 }, { title: "Proveedor", width: 30 },
      { title: "Monto de la factura (comprado)", width: 18, fmt: "usd", total: true }, { title: "Pagado", width: 14, fmt: "usd", total: true }, { title: "Saldo", width: 14, fmt: "usd", total: true },
      { title: "Entregado", width: 14, fmt: "usd", total: true }, { title: "Remanente en bodega", width: 16, fmt: "usd", total: true },
      { title: "Servicios comprados", width: 16, fmt: "usd", total: true }, { title: "Servicios entregados", width: 16, fmt: "usd", total: true },
    ],
    rows: invoices.map((i) => {
      const paid = i.payments.reduce((t, p) => t + n(p.amount_cents), 0);
      return [i.purchased_on, monthOf(i.charged_on), [purchaseCode(i.seq), i.number].filter(Boolean).join(" · "), supplier(i.supplier_id), n(i.payable_cents), paid, n(i.payable_cents) - paid, n(i.delivered_cents), n(i.stock_cents), n(i.services_cents), n(i.delivered_services_cents)];
    }),
    empty: "No hay facturas compradas en este período.",
    notes: ["Facturas del proceso que se cargan al período (por su fecha o por el mes elegido en Compras), tengan o no pagos o entregas. Pagado incluye anticipos aplicados y notas de crédito; pagos y entregas son los acumulados a hoy."],
  };
  const lines = remnants.flatMap((r) => {
    const inv = byId.get(r.purchase_id);
    return inv ? [{ r, inv }] : [];
  }).sort((a, b) => a.inv.purchased_on.localeCompare(b.inv.purchased_on) || n(a.inv.seq) - n(b.inv.seq) || a.r.item.localeCompare(b.r.item));
  const stock: TableSheet = {
    name: "Remanentes de stock", title: "Remanentes de stock de las facturas del período", totalLabel: "Total",
    cols: [
      { title: "Fecha de compra", width: 14, fmt: "date" }, { title: "Período", width: 10, fmt: "text" }, { title: "Factura", width: 24 }, { title: "Proveedor", width: 30 }, { title: "Producto", width: 42 },
      { title: "SKU", width: 14, fmt: "text" }, { title: "Cantidad en bodega", width: 12, fmt: "qty", total: true }, { title: "Valor c/IVA", width: 16, fmt: "usd", total: true },
    ],
    rows: lines.map(({ r, inv }) => [inv.purchased_on, monthOf(inv.charged_on), [purchaseCode(inv.seq), inv.number].filter(Boolean).join(" · "), supplier(inv.supplier_id), r.item, r.sku ?? "", r.quantity, r.value_cents]),
    empty: "No queda stock en bodega de las facturas de este período.",
    notes: ["Lo que hoy sigue en bodega de las facturas compradas en el período, con IVA y transporte. No incluye servicios ni el stock sin factura (carga inicial o ajustes)."],
  };
  return [bought, stock];
}

function initialSheet(items: AcqInitialItem[], supplier: (id: string | null) => string): TableSheet {
  return {
    name: "Carga inicial", title: "Detalle de la carga inicial (sin factura)", totalLabel: "Total",
    cols: [
      { title: "Proveedor", width: 30 }, { title: "Producto o servicio", width: 42 }, { title: "Tipo", width: 11 }, { title: "SKU", width: 14, fmt: "text" },
      { title: "Cantidad entregada", width: 12, fmt: "qty", total: true }, { title: "Entregado c/IVA", width: 16, fmt: "usd", total: true },
      { title: "Cantidad en bodega", width: 12, fmt: "qty", total: true }, { title: "Remanente c/IVA", width: 16, fmt: "usd", total: true },
    ],
    rows: items
      .map((x): Cell[] => [supplier(x.supplier_id), x.item, x.is_service ? "Servicio" : "Producto", x.sku ?? "", x.delivered_qty, x.delivered_cents, x.stock_qty, x.stock_cents])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1]))),
    empty: "No hay carga inicial entregada ni en bodega.",
    notes: ["Items sin factura (carga inicial o ajustes). Entregado = lo entregado a este proceso (con un rango de fechas, solo líneas con entrega dentro de él). En bodega = lo que queda hoy, de todos los procesos, sin depender de las fechas."],
  };
}

export function filterByPaymentDate(invoices: AcqInvoice[], range: { from?: string; to?: string }): AcqInvoice[] {
  const inRange = (iso: string) => (!range.from || iso >= range.from) && (!range.to || iso <= range.to);
  return invoices
    .map((inv) => ({ ...inv, payments: inv.payments.filter((p) => inRange(p.bank_on ?? p.recorded_on)) }))
    .filter((inv) => inv.payments.length > 0);
}

export const chunks = <T,>(xs: T[], size = 100) => Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size));

type LineRef = { id: string; purchase_id: string; vat_rate: number | null };
type LotRow = { purchase_line_id: string; remaining_qty: number; unit_cost_cents: number | null; unit_freight_cents: number | null; items: { name: string; sku: string | null; is_service: boolean } | null };

// Lee todas las páginas de 1000 (tope de la API); null si falla.
export async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[] | null> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error || !data) return null;
    out.push(...(data as T[]));
    if (data.length < 1000) return out;
  }
}

// Lotes con unidades en bodega de esas facturas, con el mismo costo final que usa la base (IVA de la línea y transporte).
async function loadRemnants(supabase: SupabaseClient, purchaseIds: string[]): Promise<AcqRemnant[] | null> {
  const lines: LineRef[] = [];
  for (const ids of chunks(purchaseIds)) {
    const page = await readAll<LineRef>((a, b) => supabase.from("purchase_lines").select("id, purchase_id, vat_rate").in("purchase_id", ids).order("id").range(a, b));
    if (!page) return null;
    lines.push(...page);
  }
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  const out: AcqRemnant[] = [];
  for (const ids of chunks([...lineOf.keys()])) {
    const lots = await readAll<LotRow>((a, b) => supabase.from("stock_lots").select("purchase_line_id, remaining_qty, unit_cost_cents, unit_freight_cents, items(name, sku, is_service)").in("purchase_line_id", ids).gt("remaining_qty", 0).order("id").range(a, b));
    if (!lots) return null;
    for (const lot of lots) {
      const line = lineOf.get(lot.purchase_line_id);
      if (!line || !lot.items || lot.items.is_service) continue;
      const unit = (n(lot.unit_cost_cents) * (100 + n(line.vat_rate ?? 15))) / 100 + n(lot.unit_freight_cents);
      out.push({ purchase_id: line.purchase_id, item: lot.items.name, sku: lot.items.sku, quantity: n(lot.remaining_qty), value_cents: Math.round(n(lot.remaining_qty) * unit) });
    }
  }
  return out;
}

type ItemRef = { name: string; sku: string | null; is_service: boolean } | null;
type SourceRow = { contract_item_id: string; item_id: string; quantity: number; unit_cost_cents: number | null; unit_freight_cents: number | null; items: ItemRef; stock_lots: { purchase_line_id: string | null; supplier_id: string | null } | null };
type InitialLot = { id: string; purchase_line_id: null; item_id: string; supplier_id: string | null; remaining_qty: number; unit_cost_cents: number | null; unit_freight_cents: number | null; items: ItemRef };

// Lotes sin factura (carga inicial o ajustes) con unidades en bodega, de toda la organización.
export const loadLooseLots = (supabase: SupabaseClient, orgId: string) =>
  readAll<InitialLot>((a, b) => supabase.from("stock_lots").select("id, purchase_line_id, item_id, supplier_id, remaining_qty, unit_cost_cents, unit_freight_cents, items(name, sku, is_service)").eq("organization_id", orgId).is("purchase_line_id", null).gt("remaining_qty", 0).order("id").range(a, b));

// Detalle por item de lo que no tiene factura, con las mismas reglas de acquisition_report (sin factura = IVA 15 %).
async function loadInitialItems(supabase: SupabaseClient, orgId: string, contractId: string, range: { from?: string; to?: string }): Promise<AcqInitialItem[] | null> {
  const [sources, lots] = await Promise.all([
    readAll<SourceRow>((a, b) => supabase.from("supply_sources").select("contract_item_id, item_id, quantity, unit_cost_cents, unit_freight_cents, items(name, sku, is_service), stock_lots(purchase_line_id, supplier_id), contract_items!inner(contract_id)").eq("contract_items.contract_id", contractId).is("purchase_line_id", null).order("id").range(a, b)),
    loadLooseLots(supabase, orgId),
  ]);
  if (!sources || !lots) return null;
  const loose = sources.filter((s) => !s.stock_lots?.purchase_line_id);
  // Solo cuentan las líneas con una entrega vigente (dentro del rango, si lo hay).
  const delivered = new Set<string>();
  for (const ids of chunks([...new Set(loose.map((s) => s.contract_item_id))])) {
    const page = await readAll<{ contract_item_id: string }>((a, b) => {
      let q = supabase.from("delivery_lines").select("contract_item_id, deliveries!inner(delivered_on, voided_at)").in("contract_item_id", ids).is("deliveries.voided_at", null);
      if (range.from) q = q.gte("deliveries.delivered_on", range.from);
      if (range.to) q = q.lte("deliveries.delivered_on", range.to);
      return q.order("id").range(a, b);
    });
    if (!page) return null;
    for (const l of page) delivered.add(l.contract_item_id);
  }
  const out = new Map<string, AcqInitialItem>();
  const entry = (supplierId: string | null, itemId: string, item: NonNullable<ItemRef>) => {
    const key = `${supplierId}|${itemId}`;
    const cur = out.get(key) ?? { supplier_id: supplierId, item: item.name, sku: item.sku, is_service: item.is_service, delivered_qty: 0, delivered_cents: 0, stock_qty: 0, stock_cents: 0 };
    out.set(key, cur);
    return cur;
  };
  const value = (x: { unit_cost_cents: number | null; unit_freight_cents: number | null }, qty: number) => qty * ((n(x.unit_cost_cents) * 115) / 100 + n(x.unit_freight_cents));
  for (const s of loose) {
    if (!s.items || !delivered.has(s.contract_item_id)) continue;
    const e = entry(s.stock_lots?.supplier_id ?? null, s.item_id, s.items);
    e.delivered_qty += n(s.quantity);
    e.delivered_cents += value(s, n(s.quantity));
  }
  for (const lot of lots) {
    if (!lot.items || lot.items.is_service) continue;
    const e = entry(lot.supplier_id, lot.item_id, lot.items);
    e.stock_qty += n(lot.remaining_qty);
    e.stock_cents += value(lot, n(lot.remaining_qty));
  }
  return [...out.values()].map((e) => ({ ...e, delivered_cents: Math.round(e.delivered_cents), stock_cents: Math.round(e.stock_cents) }));
}

// cut = "purchase": las facturas cuyo período (charged_on) cae en el rango (con todos sus pagos). cut = "bank": todas las facturas, pero solo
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
  // Las hojas del período van siempre por fecha de compra: con corte por banco o por entrega se piden aparte.
  let bought = d.invoices;
  if (byBank || byDelivery) {
    const res = await supabase.rpc("acquisition_report", { p_contract: contractId, p_from: range.from || null, p_to: range.to || null, p_cut: "purchase" });
    if (res.error || !res.data) {
      console.error("reporte de adquisición (compras del período):", res.error);
      return null;
    }
    bought = (res.data as AcqData).invoices;
  }
  const [remnants, initial] = await Promise.all([loadRemnants(supabase, bought.map((i) => i.id)), loadInitialItems(supabase, orgId, contractId, range)]);
  if (!remnants || !initial) return null;
  // Cheques sin cobrar. Con corte por banco no entran: todavía no tienen movimiento.
  if (!byBank) {
    const found: AcqCheque[] = [];
    for (const ids of chunks(d.invoices.map((i) => i.id))) {
      const res = await supabase.from("purchase_payments").select("purchase_id, amount_cents, issued_on, due_on, reference, account_id:bank_account_id").eq("kind", "credit").eq("method", "check").in("purchase_id", ids);
      if (res.error) break; // sin la migración de cheques no hay ninguno
      found.push(...((res.data ?? []) as unknown as AcqCheque[]));
    }
    d.cheques = found;
  }
  if (byBank) d.invoices = filterByPaymentDate(d.invoices, range);
  const supplierIds = [...new Set([...initial.map((i) => i.supplier_id), ...bought.map((i) => i.supplier_id), ...d.invoices.map((i) => i.supplier_id), ...d.initial.map((i) => i.supplier_id), ...d.suppliers.map((s) => s.supplier_id)].filter((v): v is string => !!v))];
  const [sup, banks] = await Promise.all([
    Promise.all(chunks(supplierIds).map((ids) => supabase.from("suppliers").select("id, name").in("id", ids))),
    supabase.from("bank_accounts").select("id, bank, account_number").eq("organization_id", orgId).limit(1000),
  ]);
  if (sup.some((r) => r.error) || banks.error) return null;
  const names = new Map(sup.flatMap((r) => (r.data ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));
  const bankMap = new Map(((banks.data ?? []) as { id: string; bank: string; account_number: string }[]).map((b) => [b.id, { bank: b.bank, number: b.account_number }]));
  const filters = [byBank ? "Pagos" : "Facturas", ...(range.from || range.to ? [`${byBank ? "con movimiento bancario" : byDelivery ? "con entregas" : "cargadas al período"} del ${range.from ? formatIso(range.from) : "…"} al ${range.to ? formatIso(range.to) : "…"}`] : [])];
  if (!range.from && !range.to) filters.splice(0, filters.length, "Todas las facturas");
  return acquisitionDoc(d, names, bankMap, filters, { invoices: bought, remnants, initial });
}
