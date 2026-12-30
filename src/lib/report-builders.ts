// Reportes de un proceso en Excel (tablas): cada uno recibe el proceso y devuelve sus hojas. La ruta
// /contratos/{id}/reportes/{reporte}/excel elige el constructor por su nombre. Todos leen SOLO del proceso indicado.
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceRows } from "@/components/contract-services";
import { STATE, type SupplyState } from "@/components/supply-progress";
import { formatIso, todayEcuador } from "@/lib/dates";
import { shownDateToIso } from "@/lib/grid-view";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "@/lib/expenses";
import { loadInvoiceData, MAX_INVOICES } from "@/lib/invoice-data";
import { loadItemBase } from "@/lib/item-base-report";
import { monthOf } from "@/lib/months";
import { formatCents } from "@/lib/money";
import { CHEQUE_LABEL, MOVEMENT_LABEL, PAY_METHODS } from "@/lib/payments";
import { summarizeProfit } from "@/lib/profit";
import { purchaseCode } from "@/lib/purchase-code";
import { supplierDetails } from "@/lib/supplier-names";
import type { Cell, TableSheet } from "@/lib/table-excel";
import { finalUnitCost } from "@/lib/vat-cost";

export type BuildContext = {
  supabase: SupabaseClient;
  orgId: string;
  contractId: string;
  from: string;
  to: string;
};
export type Built = { sheets: TableSheet[]; filters: string[]; filename: string };
type Builder = (ctx: BuildContext) => Promise<Built | null>;

const PAGE = 1000;
// Días enteros entre dos fechas AAAA-MM-DD (b − a).
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const rangeText = (from: string, to: string) => (from || to ? `Del ${from ? formatIso(from) : "…"} al ${to ? formatIso(to) : "…"}` : "");

// Lee una consulta por páginas de 1000 (tope de la API); null si falla.
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[] | null> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error || !data) return null;
    out.push(...(data as T[]));
    if (data.length < PAGE) return out;
  }
}

// ---------------------------------------------------------------- Cuentas por pagar
const porPagar: Builder = async ({ supabase, orgId, contractId }) => {
  const data = await loadInvoiceData(supabase, orgId, contractId);
  if (!data) return null;
  const today = todayEcuador();
  const open = data.invoices.filter((r) => r.owedCents > 0);
  const late = (r: (typeof open)[number]) => r.state === "Crédito vencido";

  const bySupplier = new Map<string, { name: string; ruc: string; list: typeof open }>();
  for (const r of open) {
    const key = r.supplierId ?? r.supplier;
    const cur = bySupplier.get(key) ?? { name: r.supplier, ruc: r.ruc, list: [] };
    cur.list.push(r);
    bySupplier.set(key, cur);
  }
  const sum = (list: typeof open, f: (r: (typeof open)[number]) => number) => list.reduce((s, r) => s + f(r), 0);
  const supplierRows: Cell[][] = [...bySupplier.values()]
    .map((s) => ({ s, owed: sum(s.list, (r) => r.owedCents) }))
    .sort((a, b) => b.owed - a.owed)
    .map(({ s, owed }) => {
      const dues = s.list.map((r) => r.dueIso).filter((d): d is string => !!d).sort();
      return [s.name, s.ruc, s.list.length, sum(s.list, (r) => r.totalCents), sum(s.list, (r) => r.paidCents), owed, sum(s.list.filter(late), (r) => r.owedCents), sum(s.list.filter((r) => !late(r)), (r) => r.owedCents), dues[0] ? formatIso(dues[0]) : ""];
    });
  const openRows: Cell[][] = open
    .slice()
    .sort((a, b) => (a.dueIso ?? "9999").localeCompare(b.dueIso ?? "9999") || a.dateIso.localeCompare(b.dateIso))
    .map((r) => [r.supplier, r.code, r.number, r.date, r.totalCents, r.paidCents, r.owedCents, r.state, r.dueOn, late(r) && r.dueIso ? Math.max(0, daysBetween(r.dueIso, today)) : null]);

  return {
    filename: "cuentas-por-pagar.xlsx",
    filters: data.truncated ? [`Se muestran las primeras ${MAX_INVOICES} facturas`] : [],
    sheets: [
      {
        name: "Por proveedor", title: "Cuentas por pagar por proveedor", totalLabel: "Total",
        cols: [
          { title: "Proveedor", width: 34 }, { title: "RUC", width: 15, fmt: "text" }, { title: "Facturas abiertas", width: 11, fmt: "int", total: true },
          { title: "Total facturado", width: 16, fmt: "usd", total: true }, { title: "Pagado", width: 15, fmt: "usd", total: true }, { title: "Saldo por pagar", width: 16, fmt: "usd", total: true },
          { title: "Vencido", width: 15, fmt: "usd", total: true }, { title: "Por vencer / sin fecha", width: 17, fmt: "usd", total: true }, { title: "Próximo vencimiento", width: 15 },
        ],
        rows: supplierRows, empty: "No hay facturas con saldo pendiente en este proceso.",
        notes: ["Solo facturas completas con saldo por pagar. Vencido = crédito cuya fecha ya pasó; el resto es lo que falta pagar sin vencimiento o con fecha futura."],
      },
      {
        name: "Facturas abiertas", title: "Facturas con saldo por pagar", totalLabel: "Total",
        cols: [
          { title: "Proveedor", width: 32 }, { title: "Factura", width: 11 }, { title: "N.º de factura", width: 20, fmt: "text" }, { title: "Fecha", width: 13 },
          { title: "Total a pagar", width: 15, fmt: "usd", total: true }, { title: "Pagado", width: 15, fmt: "usd", total: true }, { title: "Saldo", width: 15, fmt: "usd", total: true },
          { title: "Estado de pago", width: 17 }, { title: "Vence", width: 13 }, { title: "Días de atraso", width: 11, fmt: "int" },
        ],
        rows: openRows, empty: "No hay facturas con saldo pendiente en este proceso.",
      },
    ],
  };
};

// ---------------------------------------------------------------- Compras por producto
type LineRow = {
  purchase_id: string; item_id: string; quantity: number; unit_cost_cents: number; vat_rate: number | null; net_unit_cost_cents: number | null;
  unit_freight_cents: number | null; line_total_cents: number | null; is_freight: boolean;
  purchases: { number: string | null; seq: number; purchased_on: string; charged_on: string; supplier_id: string | null };
};
const comprasProductos: Builder = async ({ supabase, orgId, contractId, from, to }) => {
  const lines = await readAll<LineRow>((a, b) => {
    let q = supabase
      .from("purchase_lines")
      .select("purchase_id, item_id, quantity, unit_cost_cents, vat_rate, net_unit_cost_cents, unit_freight_cents, line_total_cents, is_freight, purchases!inner(number, seq, purchased_on, charged_on, supplier_id, contract_id, status)")
      .eq("organization_id", orgId)
      .eq("purchases.contract_id", contractId)
      .eq("purchases.status", "complete")
      .eq("is_freight", false);
    if (from) q = q.gte("purchases.charged_on", from);
    if (to) q = q.lte("purchases.charged_on", to);
    return q.order("purchase_id").order("id").range(a, b);
  });
  if (!lines) return null;
  const itemIds = [...new Set(lines.map((l) => l.item_id))];
  const items = new Map<string, { name: string; sku: string; parts: string }>();
  for (let i = 0; i < itemIds.length; i += 200) {
    const { data, error } = await supabase.from("items").select("id, name, sku, part_numbers").in("id", itemIds.slice(i, i + 200));
    if (error) return null;
    for (const it of (data ?? []) as { id: string; name: string; sku: string | null; part_numbers: string[] | null }[]) items.set(it.id, { name: it.name, sku: it.sku ?? "", parts: (it.part_numbers ?? []).join(", ") });
  }
  const suppliers = await supplierDetails(supabase, lines.map((l) => l.purchases.supplier_id));

  type Row = { date: string; period: string; code: string; number: string; supplier: string; item: string; sku: string; parts: string; qty: number; unit: number; vat: number; final: number; total: number; itemId: string; supplierKey: string };
  const rows: Row[] = lines
    .map((l) => {
      const qty = Number(l.quantity);
      const base = l.net_unit_cost_cents !== null ? Number(l.net_unit_cost_cents) : Number(l.unit_cost_cents);
      const vat = Number(l.vat_rate ?? 15);
      const final = finalUnitCost(base, vat, l.unit_freight_cents);
      const it = items.get(l.item_id) ?? { name: "Producto eliminado", sku: "", parts: "" };
      const sup = (l.purchases.supplier_id && suppliers.get(l.purchases.supplier_id)?.name) || "";
      return {
        date: l.purchases.purchased_on, period: monthOf(l.purchases.charged_on), code: purchaseCode(l.purchases.seq), number: l.purchases.number ?? "Sin número", supplier: sup,
        item: it.name, sku: it.sku, parts: it.parts, qty, unit: Number(l.unit_cost_cents), vat, final, total: Math.round(final * qty), itemId: l.item_id, supplierKey: l.purchases.supplier_id ?? sup,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));

  const byItem = new Map<string, Row[]>();
  for (const r of rows) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r]);
  const itemRows: Cell[][] = [...byItem.values()]
    .map((list) => {
      const qty = list.reduce((s, r) => s + r.qty, 0);
      const total = list.reduce((s, r) => s + r.total, 0);
      const finals = list.map((r) => r.final);
      return { list, qty, total, row: [list[0].item, list[0].sku, list[0].parts, qty, new Set(list.map((r) => r.supplierKey)).size, qty > 0 ? Math.round(total / qty) : 0, Math.round(Math.min(...finals)), Math.round(Math.max(...finals)), total] as Cell[] };
    })
    .sort((a, b) => b.total - a.total)
    .map((x) => x.row);

  return {
    filename: "compras-por-producto.xlsx",
    filters: [rangeText(from, to), "Sin las líneas de transporte"].filter(Boolean),
    sheets: [
      {
        name: "Por producto", title: "Compras por producto", totalLabel: "Total",
        cols: [
          { title: "Producto", width: 44 }, { title: "SKU", width: 16, fmt: "text" }, { title: "N.º de parte", width: 22, fmt: "text" }, { title: "Cantidad comprada", width: 12, fmt: "qty", total: true },
          { title: "Proveedores", width: 11, fmt: "int" }, { title: "Costo final promedio", width: 16, fmt: "usd" }, { title: "Costo final mínimo", width: 16, fmt: "usd" },
          { title: "Costo final máximo", width: 16, fmt: "usd" }, { title: "Total comprado", width: 16, fmt: "usd", total: true },
        ],
        rows: itemRows, empty: "Este proceso no tiene compras con productos en el rango elegido.",
        notes: ["Costo final por unidad = precio con IVA (con el descuento de la factura, si lo hubo) más el transporte que le tocó. El promedio está ponderado por cantidad. Un precio mínimo y máximo distintos indican que el mismo producto se compró a distinto costo."],
      },
      {
        name: "Detalle de compras", title: "Detalle de compras por línea de factura", totalLabel: "Total",
        cols: [
          { title: "Fecha", width: 13 }, { title: "Período", width: 10, fmt: "text" }, { title: "Factura", width: 11 }, { title: "N.º de factura", width: 20, fmt: "text" }, { title: "Proveedor", width: 30 }, { title: "Producto", width: 40 },
          { title: "SKU", width: 14, fmt: "text" }, { title: "N.º de parte", width: 20, fmt: "text" }, { title: "Cantidad", width: 10, fmt: "qty", total: true },
          { title: "Precio unit. (sin IVA)", width: 15, fmt: "usd" }, { title: "IVA %", width: 8, fmt: "int" }, { title: "Costo final unit. (c/IVA)", width: 16, fmt: "usd" }, { title: "Total costo final", width: 16, fmt: "usd", total: true },
        ],
        rows: rows.map((r) => [formatIso(r.date), r.period, r.code, r.number, r.supplier, r.item, r.sku, r.parts, r.qty, r.unit, r.vat, Math.round(r.final), r.total]),
        empty: "Este proceso no tiene compras con productos en el rango elegido.",
      },
    ],
  };
};

// ---------------------------------------------------------------- Gastos y anticipos
const gastosAnticipos: Builder = async ({ supabase, orgId, contractId, from, to }) => {
  let eq = supabase.from("contract_expenses").select("spent_on, concept, category, amount_cents, payee, payment_method, document_ref, notes, bank_account_id").eq("contract_id", contractId);
  let aq = supabase.from("supplier_advances").select("id, supplier_id, paid_on, amount_cents, method, bank_account_id, reference, notes").eq("contract_id", contractId);
  if (from) { eq = eq.gte("spent_on", from); aq = aq.gte("paid_on", from); }
  if (to) { eq = eq.lte("spent_on", to); aq = aq.lte("paid_on", to); }
  const [exp, adv, banks] = await Promise.all([
    eq.order("spent_on").order("created_at").limit(5000),
    aq.order("paid_on").order("created_at").limit(2000),
    supabase.from("bank_accounts").select("id, bank, account_number").eq("organization_id", orgId).limit(500),
  ]);
  if (exp.error || adv.error) return null;
  const bank = new Map(((banks.data ?? []) as { id: string; bank: string; account_number: string }[]).map((b) => [b.id, `${b.bank} · ${b.account_number}`]));
  const advances = (adv.data ?? []) as { id: string; supplier_id: string; paid_on: string; amount_cents: number; method: string; bank_account_id: string | null; reference: string; notes: string }[];
  const suppliers = await supplierDetails(supabase, advances.map((a) => a.supplier_id));
  // Cuánto se aplicó de cada anticipo a facturas.
  const applied = new Map<string, number>();
  if (advances.length) {
    const { data } = await supabase.from("purchase_payments").select("advance_id, amount_cents").in("advance_id", advances.map((a) => a.id)).limit(20000);
    for (const r of (data ?? []) as { advance_id: string; amount_cents: number }[]) applied.set(r.advance_id, (applied.get(r.advance_id) ?? 0) + Number(r.amount_cents));
  }
  const expenses = (exp.data ?? []) as { spent_on: string; concept: string; category: keyof typeof EXPENSE_CATEGORIES; amount_cents: number; payee: string; payment_method: keyof typeof PAYMENT_METHODS; document_ref: string; notes: string; bank_account_id: string | null }[];

  return {
    filename: "gastos-y-anticipos.xlsx",
    filters: [rangeText(from, to)].filter(Boolean),
    sheets: [
      {
        name: "Gastos", title: "Gastos del proceso", totalLabel: "Total gastos",
        cols: [
          { title: "Fecha", width: 13 }, { title: "Concepto", width: 40 }, { title: "Categoría", width: 16 }, { title: "Beneficiario", width: 28 }, { title: "Forma de pago", width: 15 },
          { title: "Cuenta bancaria", width: 28 }, { title: "Documento", width: 20, fmt: "text" }, { title: "Monto", width: 15, fmt: "usd", total: true }, { title: "Notas", width: 32 },
        ],
        rows: expenses.map((e) => [formatIso(e.spent_on), e.concept, EXPENSE_CATEGORIES[e.category] ?? e.category, e.payee, PAYMENT_METHODS[e.payment_method] ?? e.payment_method, e.bank_account_id ? (bank.get(e.bank_account_id) ?? "") : "", e.document_ref, Number(e.amount_cents), e.notes]),
        empty: "Este proceso no tiene gastos en el rango elegido.",
      },
      {
        name: "Anticipos", title: "Anticipos a proveedores", totalLabel: "Total anticipos",
        cols: [
          { title: "Fecha", width: 13 }, { title: "Proveedor", width: 32 }, { title: "Forma de pago", width: 15 }, { title: "Cuenta bancaria", width: 28 }, { title: "Referencia", width: 20, fmt: "text" },
          { title: "Monto", width: 15, fmt: "usd", total: true }, { title: "Aplicado a facturas", width: 16, fmt: "usd", total: true }, { title: "Saldo del anticipo", width: 16, fmt: "usd", total: true }, { title: "Notas", width: 32 },
        ],
        rows: advances.map((a) => [formatIso(a.paid_on), suppliers.get(a.supplier_id)?.name ?? "", PAY_METHODS[a.method as keyof typeof PAY_METHODS] ?? a.method, a.bank_account_id ? (bank.get(a.bank_account_id) ?? "") : "", a.reference, Number(a.amount_cents), applied.get(a.id) ?? 0, Number(a.amount_cents) - (applied.get(a.id) ?? 0), a.notes]),
        empty: "Este proceso no tiene anticipos en el rango elegido.",
        notes: ["Saldo del anticipo = lo que todavía no se aplicó al pago de una factura."],
      },
    ],
  };
};

// ---------------------------------------------------------------- Utilidad del proceso
type ProfitList = { id: string; name: string; lines: number; reference_cents: number; cost_cents: number; no_price: number; pending: number; partial: number };
const utilidad: Builder = async ({ supabase, contractId }) => {
  const { data, error } = await supabase.rpc("contract_profit_summary", { p_contract_id: contractId });
  if (error || !data) return null;
  const view = data as { contract_cents: number | null; expenses_cents: number; lists: ProfitList[] };
  const groups = view.lists.map((l) => ({ reference: Number(l.reference_cents), cost: Number(l.cost_cents), pending: Number(l.pending), noPrice: Number(l.no_price), partial: Number(l.partial) }));
  const t = summarizeProfit(groups, Number(view.expenses_cents));
  const lineCount = view.lists.reduce((s, l) => s + Number(l.lines), 0);
  const summary: Cell[][] = [
    ["Valor del contrato", view.contract_cents === null ? null : Number(view.contract_cents), "usd"],
    ["Precio referencial de las líneas con costo", t.reference, "usd"],
    ["Costo de compra asignado", t.cost, "usd"],
    ["Utilidad de los ítems", t.itemsProfit, "usd"],
    ["Gastos del proceso", t.expenses, "usd"],
    ["Utilidad del proceso", t.profit, "usd"],
    ["Margen sobre el precio referencial", t.marginPct === null ? null : Math.round(t.marginPct * 10) / 10, "pct"],
    ["Líneas del proceso", lineCount, "int"],
    ["Líneas sin precio referencial", t.noPrice, "int"],
    ["Líneas sin nada asignado", t.pending, "int"],
    ["Líneas con costo incompleto", t.partial, "int"],
  ];
  // Cada fila lleva su propio formato: se escriben los números ya convertidos en las dos columnas de texto y cifra.
  return {
    filename: "utilidad-del-proceso.xlsx",
    filters: [],
    sheets: [
      {
        name: "Resumen", title: "Utilidad del proceso",
        cols: [{ title: "Concepto", width: 46 }, { title: "Valor", width: 20, fmt: "text" }],
        rows: summary.map(([label, value, kind]) => [label as string, formatSummary(value as number | null, kind as string)]),
        notes: ["Los valores son sin IVA, como en la sección Utilidad. Utilidad del proceso = precio referencial − costo de compra − gastos. Solo cuentan las líneas con precio referencial y algo asignado."],
        filter: false,
      },
      {
        name: "Por lista", title: "Utilidad por lista", totalLabel: "Total",
        cols: [
          { title: "Lista", width: 34 }, { title: "Líneas", width: 9, fmt: "int", total: true }, { title: "Precio referencial", width: 17, fmt: "usd", total: true }, { title: "Costo asignado", width: 17, fmt: "usd", total: true },
          { title: "Utilidad", width: 17, fmt: "usd", total: true }, { title: "Margen", width: 10, fmt: "pct" }, { title: "Sin precio", width: 10, fmt: "int", total: true },
          { title: "Sin asignar", width: 11, fmt: "int", total: true }, { title: "Costo incompleto", width: 12, fmt: "int", total: true },
        ],
        rows: view.lists.map((l) => {
          const ref = Number(l.reference_cents);
          const cost = Number(l.cost_cents);
          return [l.name, Number(l.lines), ref, cost, ref - cost, ref > 0 ? Math.round(((ref - cost) / ref) * 1000) / 10 : null, Number(l.no_price), Number(l.pending), Number(l.partial)];
        }),
        empty: "Este proceso no tiene listas.",
      },
    ],
  };
};
function formatSummary(v: number | null, kind: string): string | number {
  if (v === null) return "—";
  if (kind === "usd") return formatCents(v);
  if (kind === "pct") return `${v.toLocaleString("es-EC", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
  return v;
}

// ---------------------------------------------------------------- Costo por activo
type BillingItem = { number: number; delivered_on: string; description: string; cost_cents: number; sources: number; assets: string[] };
const costoActivo: Builder = async ({ supabase, contractId }) => {
  const items: BillingItem[] = [];
  for (let offset = 0, total = Infinity; offset < total; offset += 200) {
    const { data, error } = await supabase.rpc("contract_billing_items", { p_contract_id: contractId, p_offset: offset, p_limit: 200 });
    if (error || !data) return null;
    const view = data as { total: number; items: BillingItem[] };
    total = Number(view.total);
    items.push(...view.items);
    if (view.items.length === 0) break;
  }
  const NONE = "Sin activo";
  type Acc = { items: number; cost: number; unknown: number };
  const by = new Map<string, Acc>();
  const detail: Cell[][] = [];
  for (const it of items) {
    const assets = it.assets.length ? it.assets : [NONE];
    const known = Number(it.sources) > 0;
    // Una línea con varios activos reparte su costo en partes iguales.
    const share = known ? Number(it.cost_cents) / assets.length : 0;
    for (const a of assets) {
      const cur = by.get(a) ?? { items: 0, cost: 0, unknown: 0 };
      cur.items += 1;
      cur.cost += share;
      if (!known) cur.unknown += 1;
      by.set(a, cur);
      detail.push([a, formatIso(it.delivered_on), `ENT-${String(Number(it.number)).padStart(3, "0")}`, it.description, known ? Math.round(share) : null, assets.length > 1 ? `Compartido entre ${assets.length} activos` : ""]);
    }
  }
  detail.sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
  const summary: Cell[][] = [...by.entries()].sort((a, b) => b[1].cost - a[1].cost).map(([name, v]) => [name, v.items, Math.round(v.cost), v.unknown]);
  return {
    filename: "costo-por-activo.xlsx",
    filters: ["Solo ítems de entregas vigentes"],
    sheets: [
      {
        name: "Por activo", title: "Costo por activo", totalLabel: "Total",
        cols: [{ title: "Activo", width: 46 }, { title: "Ítems entregados", width: 14, fmt: "int", total: true }, { title: "Costo total (c/IVA)", width: 18, fmt: "usd", total: true }, { title: "Ítems sin costo", width: 12, fmt: "int", total: true }],
        rows: summary, empty: "Este proceso no tiene ítems entregados.",
        notes: ["El activo de cada ítem es el asignado a su línea en Abastecimiento o, si no tiene, el de su lista. Si una línea tiene varios activos, su costo se reparte en partes iguales. Ítems sin costo = sin nada asignado todavía."],
      },
      {
        name: "Detalle", title: "Ítems entregados por activo", totalLabel: "Total",
        cols: [{ title: "Activo", width: 32 }, { title: "Fecha de entrega", width: 14 }, { title: "Entrega", width: 11 }, { title: "Ítem", width: 52 }, { title: "Costo (c/IVA)", width: 16, fmt: "usd", total: true }, { title: "Observación", width: 28 }],
        rows: detail, empty: "Este proceso no tiene ítems entregados.",
      },
    ],
  };
};

// ---------------------------------------------------------------- Estado de abastecimiento
type SupplyRow = { list_id: string; n: number; part_number: string | null; description: string; unit: string; quantity: number; reserved: number; purchased: number; delivered: number; state: SupplyState };
const abastecimiento: Builder = async ({ supabase, contractId }) => {
  const [rows, lists] = await Promise.all([
    readAll<SupplyRow>((a, b) => supabase.from("contract_item_supply").select("list_id, n, part_number, description, unit, quantity, reserved, purchased, delivered, state").eq("contract_id", contractId).order("list_id").order("n").range(a, b)),
    supabase.from("contract_lists").select("id, name, created_at").eq("contract_id", contractId).order("created_at"),
  ]);
  if (!rows || lists.error) return null;
  const order = ((lists.data ?? []) as { id: string; name: string }[]);
  const name = new Map(order.map((l) => [l.id, l.name]));
  const rank = new Map(order.map((l, i) => [l.id, i]));
  rows.sort((a, b) => (rank.get(a.list_id) ?? 0) - (rank.get(b.list_id) ?? 0) || a.n - b.n);
  const states = Object.keys(STATE) as SupplyState[];
  const summary: Cell[][] = order.map((l) => {
    const mine = rows.filter((r) => r.list_id === l.id);
    return [l.name, mine.length, ...states.map((s) => mine.filter((r) => r.state === s).length)];
  });
  return {
    filename: "estado-de-abastecimiento.xlsx",
    filters: [],
    sheets: [
      {
        name: "Resumen", title: "Estado de abastecimiento por lista", totalLabel: "Total",
        cols: [{ title: "Lista", width: 34 }, { title: "Líneas", width: 10, fmt: "int", total: true }, ...states.map((s) => ({ title: STATE[s].label, width: 12, fmt: "int" as const, total: true }))],
        rows: summary, empty: "Este proceso no tiene listas.",
      },
      {
        name: "Líneas", title: "Estado de cada línea", totalLabel: "Total",
        cols: [
          { title: "Lista", width: 26 }, { title: "N.º", width: 7, fmt: "int" }, { title: "N.º de parte", width: 20, fmt: "text" }, { title: "Descripción", width: 50 }, { title: "Unidad", width: 10 },
          { title: "Pedido", width: 10, fmt: "qty", total: true }, { title: "En bodega", width: 10, fmt: "qty", total: true }, { title: "Por llegar", width: 10, fmt: "qty", total: true },
          { title: "Sin cubrir", width: 10, fmt: "qty", total: true }, { title: "Entregado", width: 10, fmt: "qty", total: true }, { title: "Estado", width: 14 },
        ],
        rows: rows.map((r) => {
          const q = Number(r.quantity);
          return [name.get(r.list_id) ?? "", Number(r.n), r.part_number ?? "", r.description, r.unit, q, Number(r.reserved), Number(r.purchased), Math.max(0, q - Number(r.reserved) - Number(r.purchased)), Number(r.delivered), STATE[r.state]?.label ?? r.state];
        }),
        empty: "Este proceso no tiene líneas.",
        notes: ["En bodega = reservado de la bodega; Por llegar = comprado y todavía sin recibir. Sin cubrir = lo pedido que aún no tiene bodega ni compra."],
      },
    ],
  };
};

// ---------------------------------------------------------------- Pestañas de Revisión
// Resumen de utilidad + gastos del proceso (pestaña Gastos).
const revisionGastos: Builder = async (ctx) => {
  const [profit, spent] = await Promise.all([utilidad(ctx), gastosAnticipos(ctx)]);
  if (!profit || !spent) return null;
  return { filename: "revision-gastos.xlsx", filters: [], sheets: [profit.sheets[0], spent.sheets[0]] };
};

// Servicios cargados con las facturas (pestaña Servicios).
const revisionServicios: Builder = async ({ supabase, contractId }) => {
  let rows: Awaited<ReturnType<typeof serviceRows>>;
  try {
    rows = await serviceRows(supabase as unknown as Parameters<typeof serviceRows>[0], contractId);
  } catch {
    return null;
  }
  return {
    filename: "revision-servicios.xlsx",
    filters: [],
    sheets: [{
      name: "Servicios", title: "Servicios del proceso", totalLabel: "Total",
      cols: [
        { title: "Servicio", width: 40 }, { title: "Proveedor", width: 30 }, { title: "Factura", width: 20, fmt: "text" }, { title: "Cantidad", width: 10, fmt: "qty", total: true },
        { title: "Total c/IVA", width: 16, fmt: "usd", total: true }, { title: "Sin asignar", width: 11, fmt: "qty" }, { title: "Usado en", width: 56 },
      ],
      rows: rows.map((r) => [r.name, r.supplier, r.invoice, r.quantity, r.totalCents, r.available, r.uses.map((u) => `${u.quantity} × ${u.description}`).join("; ")]),
      empty: "Este proceso no tiene servicios cargados con sus facturas.",
      notes: ["Sin asignar = unidades del servicio que todavía no se usaron en una línea del proceso."],
    }],
  };
};

// Lo comprado que no se asignó a ninguna línea (pestaña Remanentes).
type Remnant = { seq: number; number: string | null; purchased_on: string; supplier: string; item_name: string; sku: string | null; is_service?: boolean; quantity: number; assigned: number; remaining: number; value_cents: number };
const revisionRemanentes: Builder = async ({ supabase, contractId }) => {
  const rows: Remnant[] = [];
  for (let offset = 0, total = Infinity; offset < total; offset += 200) {
    const { data, error } = await supabase.rpc("contract_remnants", { p_contract_id: contractId, p_offset: offset, p_limit: 200 });
    if (error || !data) return null;
    const view = data as { total: number; rows: Remnant[] };
    total = Number(view.total);
    rows.push(...view.rows);
    if (view.rows.length === 0) break;
  }
  return {
    filename: "revision-remanentes.xlsx",
    filters: [],
    sheets: [{
      name: "Remanentes", title: "Remanentes del proceso", totalLabel: "Total",
      cols: [
        { title: "Fecha", width: 13 }, { title: "Factura", width: 11 }, { title: "N.º de factura", width: 20, fmt: "text" }, { title: "Proveedor", width: 30 }, { title: "Producto o servicio", width: 42 },
        { title: "Tipo", width: 11 }, { title: "SKU", width: 14, fmt: "text" }, { title: "Comprado", width: 11, fmt: "qty", total: true }, { title: "Asignado", width: 11, fmt: "qty", total: true },
        { title: "Remanente", width: 11, fmt: "qty", total: true }, { title: "Valor c/IVA", width: 16, fmt: "usd", total: true },
      ],
      rows: rows.map((r) => [formatIso(r.purchased_on), purchaseCode(Number(r.seq)), r.number ?? "", r.supplier, r.item_name, r.is_service ? "Servicio" : "Producto", r.sku ?? "", Number(r.quantity), Number(r.assigned), Number(r.remaining), Number(r.value_cents)]),
      empty: "No hay remanentes: todo lo comprado está asignado a una línea.",
      notes: ["Remanente = unidades de las facturas del proceso (productos y servicios) que no se asignaron a ninguna línea en Abastecimiento."],
    }],
  };
};

// Una fila por ítem de cada factura, con todo lo que se sabe de él: la tabla para armar reportes en pantalla.
const baseItems: Builder = async ({ supabase, orgId, contractId, from, to }) => {
  const sheet = await loadItemBase(supabase, orgId, contractId, { from, to });
  return sheet && { filename: "base-por-item.xlsx", filters: [rangeText(from, to)].filter(Boolean), sheets: [sheet] };
};

// ---------------------------------------------------------------- Plantillas de la tabla de trabajo (lib/report-templates)
const one = (filename: string, sheet: TableSheet, from = "", to = "", more: string[] = []): Built => ({ filename, filters: [rangeText(from, to), ...more].filter(Boolean), sheets: [sheet] });
const within = (iso: string, from: string, to: string) => (!from || iso >= from) && (!to || iso <= to);

const tablaFacturas: Builder = async ({ supabase, orgId, contractId, from, to }) => {
  const data = await loadInvoiceData(supabase, orgId, contractId, { from, to });
  if (!data) return null;
  const today = todayEcuador();
  return one("facturas.xlsx", {
    name: "Facturas", title: "Facturas", totalLabel: "Total",
    cols: [
      { title: "Código", width: 10 }, { title: "N.º de factura", width: 20, fmt: "text" }, { title: "Fecha", width: 12, fmt: "date" }, { title: "Período", width: 10, fmt: "text" }, { title: "Proveedor", width: 30 }, { title: "RUC", width: 15, fmt: "text" },
      { title: "Total a pagar", width: 14, fmt: "usd", total: true }, { title: "Pagado", width: 14, fmt: "usd", total: true }, { title: "Descuento", width: 12, fmt: "usd", total: true }, { title: "A crédito", width: 12, fmt: "usd", total: true }, { title: "En cheques por cobrar", width: 16, fmt: "usd", total: true },
      { title: "Saldo", width: 14, fmt: "usd", total: true }, { title: "Vencido", width: 14, fmt: "usd", total: true }, { title: "Estado de pago", width: 17 }, { title: "Vence", width: 12, fmt: "date" }, { title: "Días de atraso", width: 11, fmt: "int" },
    ],
    rows: data.invoices.map((r) => {
      const late = r.state === "Crédito vencido";
      return [r.code, r.number, r.dateIso, r.period, r.supplier, r.ruc, r.totalCents, r.paidCents, r.discountCents, r.creditCents, r.chequeCents ?? 0, r.owedCents, late ? r.owedCents : 0, r.state, r.dueIso, late && r.dueIso ? Math.max(0, daysBetween(r.dueIso, today)) : null];
    }),
    empty: "No hay facturas en el período.",
    notes: ["Solo facturas completas. Pagado = pagos, anticipos y notas de crédito aplicados. Vencido = saldo de un crédito cuya fecha ya pasó."],
  }, from, to, data.truncated ? [`Se muestran las primeras ${MAX_INVOICES} facturas`] : []);
};

// Pagos de facturas, gastos y anticipos en una sola tabla. «Salida de dinero» no cuenta dos veces: un anticipo sale al entregarlo, no al
// aplicarlo a una factura; crédito, descuento y nota de crédito no mueven dinero.
const tablaPagos: Builder = async (ctx) => {
  const { supabase, orgId, contractId, from, to } = ctx;
  const [data, spent, pending] = await Promise.all([
    loadInvoiceData(supabase, orgId, contractId),
    gastosAnticipos(ctx),
    // Cheques de anticipo sin cobrar. Sin su migración no hay ninguno.
    supabase.from("supplier_cheques").select("issued_on, due_on, amount_cents, reference, notes, suppliers(name), bank_accounts(bank, account_number)").eq("contract_id", contractId).order("issued_on").limit(2000),
  ]);
  if (!data || !spent) return null;
  const cheques = (pending.data ?? []) as unknown as { issued_on: string; due_on: string; amount_cents: number; reference: string; notes: string; suppliers: { name: string } | null; bank_accounts: { bank: string; account_number: string } | null }[];
  const [expenses, advances] = spent.sheets;
  // Las hojas de gastos y anticipos traen la fecha escrita («09 nov 2026»): la tabla la reconoce como fecha.
  const rows: Cell[][] = [
    ...data.payments.filter((p) => within(p.dateIso, from, to)).map((p): Cell[] => [p.date, "Factura", p.type, p.supplier, p.code, p.number, p.method, p.account, p.reference, p.dueOn, p.amountCents, p.type === MOVEMENT_LABEL.payment ? p.amountCents : null, null, null, p.notes]),
    ...expenses.rows.map((e): Cell[] => [e[0], "Gasto", e[2], e[3], "", e[1], e[4], e[5], e[6], "", e[7], e[7], null, null, e[8]]),
    ...advances.rows.map((a): Cell[] => [a[0], "Anticipo", "Anticipo entregado", a[1], "", "", a[2], a[3], a[4], "", a[5], a[5], a[6], a[7], a[8]]),
    ...cheques.filter((c) => within(c.issued_on, from, to)).map((c): Cell[] => [formatIso(c.issued_on), "Anticipo", CHEQUE_LABEL, c.suppliers?.name ?? "", "", "", PAY_METHODS.check, c.bank_accounts ? `${c.bank_accounts.bank} · ${c.bank_accounts.account_number}` : "", c.reference, formatIso(c.due_on), Number(c.amount_cents), null, null, null, c.notes]),
  ];
  return one("pagos-y-gastos.xlsx", {
    name: "Pagos y gastos", title: "Pagos y gastos", totalLabel: "Total",
    cols: [
      { title: "Fecha", width: 13 }, { title: "Origen", width: 11 }, { title: "Tipo", width: 18 }, { title: "Proveedor / beneficiario", width: 30 }, { title: "Factura", width: 11 }, { title: "Detalle", width: 34 }, { title: "Forma de pago", width: 14 },
      { title: "Cuenta bancaria", width: 26 }, { title: "Comprobante / referencia", width: 24, fmt: "text" }, { title: "Vence / cobro", width: 13 }, { title: "Monto", width: 14, fmt: "usd" }, { title: "Salida de dinero", width: 15, fmt: "usd", total: true },
      { title: "Anticipo aplicado", width: 15, fmt: "usd", total: true }, { title: "Saldo del anticipo", width: 15, fmt: "usd", total: true }, { title: "Notas", width: 32 },
    ],
    rows,
    empty: "No hay pagos, gastos ni anticipos en el período.",
    notes: ["«Salida de dinero» suma pagos, gastos y anticipos entregados. Un anticipo aplicado a una factura, un crédito, un cheque posfechado sin cobrar, un descuento o una nota de crédito no sacan dinero: se ven en «Monto», que por eso no se totaliza."],
  }, from, to);
};

const tablaEntregas: Builder = async (ctx) => {
  const built = await costoActivo(ctx);
  if (!built) return null;
  // La hoja «Detalle» de costo por activo ya es una fila por ítem entregado y activo; la fecha viene escrita.
  const detail = built.sheets[1];
  const rows = detail.rows.map((r): Cell[] => [shownDateToIso(String(r[1])), r[2], r[3], r[0], r[4], r[5]]).filter((r) => within(String(r[0] ?? ""), ctx.from, ctx.to));
  return one("entregas.xlsx", {
    name: "Entregas", title: "Ítems entregados", totalLabel: "Total",
    cols: [{ title: "Fecha de entrega", width: 14, fmt: "date" }, { title: "Entrega", width: 11 }, { title: "Ítem", width: 52 }, { title: "Activo", width: 32 }, { title: "Costo (c/IVA)", width: 16, fmt: "usd", total: true }, { title: "Observación", width: 28 }],
    rows,
    empty: "No hay ítems entregados en el período.",
    notes: ["Solo entregas vigentes. Un ítem compartido entre varios activos sale una vez por activo, con su costo repartido en partes iguales."],
  }, ctx.from, ctx.to);
};

const tablaLineas: Builder = async (ctx) => {
  const built = await abastecimiento(ctx);
  return built && one("lineas-del-proceso.xlsx", built.sheets[1]);
};

export const REPORT_BUILDERS: Record<string, Builder> = {
  "tabla-items": baseItems,
  "tabla-facturas": tablaFacturas,
  "tabla-pagos": tablaPagos,
  "tabla-entregas": tablaEntregas,
  "tabla-lineas": tablaLineas,
  "base-items": baseItems,
  "por-pagar": porPagar,
  "compras-productos": comprasProductos,
  "gastos-anticipos": gastosAnticipos,
  utilidad,
  "costo-activo": costoActivo,
  abastecimiento,
  "revision-gastos": revisionGastos,
  "revision-servicios": revisionServicios,
  "revision-remanentes": revisionRemanentes,
};
