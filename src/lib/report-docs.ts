// Motor de documentos de los reportes de un proceso: cada reporte se arma UNA vez como documento (título, datos del proceso y hojas
// con columnas, filas, totales y notas) y ese documento se imprime o se guarda como PDF desde el navegador (report-document.tsx).
// Los datos salen de los mismos cargadores que el Excel (report-loaders, invoice-data, report-builders), así ambos dicen lo mismo.
import type { SupabaseClient } from "@supabase/supabase-js";
import { BILLING_COLUMNS, type BillingColumnKey } from "@/lib/billing-columns";
import { loadAcquisition } from "@/lib/acquisition-report";
import { calcOf, omittedWhy, summaryOf, type BillingExcelInput, type BillingExcelLine, type ConsolidatedInput, type ItemsExcelRow } from "@/lib/billing-excel";
import { queryDate } from "@/lib/date-params";
import { formatIso } from "@/lib/dates";
import { DELIVERY_COLUMNS } from "@/lib/delivery-columns";
import type { DeliveryExcelInput } from "@/lib/delivery-excel";
import type { InvoicesExcelInput } from "@/lib/invoices-excel";
import { loadInvoiceData, MAX_INVOICES } from "@/lib/invoice-data";
import { REPORT_BUILDERS } from "@/lib/report-builders";
import { contractInfo, loadConsolidated, loadDeliveryBilling, loadDeliverySheet, loadItems, type ContractInfo, type ContractRef, type Loaded } from "@/lib/report-loaders";
import { REPORT_TEMPLATES } from "@/lib/report-templates";
import { REPORTS } from "@/lib/reports";
import type { Cell, TableCol, TableSheet } from "@/lib/table-excel";
import { unitLabel } from "@/lib/units";

export type ReportDoc = {
  title: string;
  info: [string, string][];
  sheets: TableSheet[];
  // Aviso destacado arriba del documento (por ejemplo, una entrega anulada).
  warning?: string;
};

export type DocContext = { supabase: SupabaseClient; c: ContractRef; orgId: string; params: URLSearchParams };
type DocBuilder = (ctx: DocContext) => Promise<Loaded<ReportDoc>>;

const contractRows = (k: ContractInfo): [string, string][] => [["Proceso", `${k.code} · ${k.name}`], ["Cliente", k.client]];
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const round1 = (x: number) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- Cobro (detalle de líneas)
// La misma selección que el Excel: las líneas que cuentan y, en gris, las que tienen costo pero no valor final (su costo suma, su valor no). Las omitidas
// en Utilidad y las que no tienen nada asignado no se listan: una nota dice cuántas son y por qué.
type DetailRow = { delivery: string; dateIso: string; line: BillingExcelLine };
const BILLING_FMT: Partial<Record<BillingColumnKey, TableCol["fmt"]>> = { n: "int", date: "date", qty: "qty", cost: "usd", margin: "pct", final: "usd", profit: "usd", part: "text" };
// En Excel, la utilidad de cada línea es una fórmula (valor final − costo) cuando ambas columnas van en la hoja.
const BILLING_FORMULA: Partial<Record<BillingColumnKey, string>> = { profit: "{final}-{cost}" };

export function billingDetailSheet(name: string, title: string, rows: DetailRow[], columns: BillingColumnKey[], extraNotes: string[] = []): TableSheet {
  const base = BILLING_COLUMNS.filter((c) => columns.includes(c.key));
  const calcs = rows.map((r) => ({ r, calc: calcOf(r.line) }));
  const counted = calcs.filter((x) => x.calc.counts);
  const pending = calcs.filter((x) => !x.calc.counts && !x.r.line.excluded && x.r.line.sources > 0);
  const listed = calcs.filter((x) => x.calc.counts || pending.includes(x));
  const omitted = rows.length - listed.length;

  const cols: TableCol[] = [...base.map((c) => ({ title: c.title, width: c.width, fmt: BILLING_FMT[c.key], key: c.key, formula: BILLING_FORMULA[c.key] }))];
  const out: Cell[][] = listed.map(({ r: { line: l, delivery, dateIso }, calc }, i) => {
    const waiting = !calc.counts;
    const value = (k: BillingColumnKey): Cell => {
      switch (k) {
        case "n": return i + 1;
        case "delivery": return delivery;
        case "date": return dateIso;
        case "part": return l.part_number ?? "";
        case "desc": return l.description;
        case "asset": return l.assets?.length ? l.assets.join("; ") : "—";
        case "supplier": return l.suppliers || "—";
        case "qty": return l.quantity;
        case "unit": return unitLabel(l.unit);
        case "cost": return l.costCents;
        case "margin": return waiting ? "—" : calc.marginPct === null ? null : round1(calc.marginPct);
        case "final": return waiting ? "—" : (calc.finalCents ?? 0);
        case "profit": return waiting ? "—" : (calc.profitCents ?? 0);
      }
    };
    return base.map((c) => value(c.key));
  });

  // Costo: todas las líneas listadas. Valor final, utilidad y margen: solo las que tienen valor final.
  const sumCost = sum(listed.map((x) => x.r.line.costCents));
  const sumCountedCost = sum(counted.map((x) => x.r.line.costCents));
  const sumFinal = sum(counted.map((x) => x.calc.finalCents ?? 0));
  const label = pending.length > 0 ? `Total · ${listed.length} ${listed.length === 1 ? "línea" : "líneas"} (${pending.length} sin valor final)` : `Total · ${listed.length} ${listed.length === 1 ? "línea" : "líneas"}`;
  const labelAt = Math.max(0, base.findIndex((c) => c.key === "desc"));
  const totals: Cell[] = cols.map((_, i) => {
    const k = base[i]?.key;
    if (i === labelAt) return label;
    if (k === "cost") return sumCost;
    if (k === "final") return sumFinal;
    if (k === "profit") return sumFinal - sumCountedCost;
    if (k === "margin") return sumCountedCost > 0 ? round1(((sumFinal - sumCountedCost) / sumCountedCost) * 100) : 0;
    return null;
  });

  return {
    name, title, cols, rows: out, totals,
    // Excel: costo y valor final suman la columna (los «—» no cuentan); utilidad y margen del total son fórmulas solo si todas las líneas
    // tienen valor final (si no, el total de utilidad no es «valor final − costo» de la hoja y queda el valor calculado).
    totalFormulas: { cost: "SUM", final: "SUM", ...(pending.length === 0 ? { profit: "{final}-{cost}", margin: "IF({cost}>0,{profit}/{cost}*100,0)" } : {}) },
    muted: listed.map((x, i) => (x.calc.counts ? -1 : i)).filter((i) => i >= 0),
    empty: "No hay líneas con costo para este reporte.",
    notes: [
      "Costo total = lo realmente pagado por lo asignado a la línea, con IVA. Margen aplicado = utilidad ÷ costo total. Utilidad generada = valor final − costo total.",
      columns.includes("asset") ? "Activo = vehículo o maquinaria con el que se relaciona el producto de la línea (se define en el item de la bodega)." : "",
      omitted > 0 ? `${omitted} ${omitted === 1 ? "línea no se incluye" : "líneas no se incluyen"} en este reporte${omittedWhy(rows.map((r) => r.line))}.` : "",
      pending.length > 0 ? `${pending.length} ${pending.length === 1 ? "línea en gris tiene" : "líneas en gris tienen"} costo pero todavía no valor final (sin precio referencial ni margen ajustado): su costo suma en el costo total, pero no en valor final, utilidad ni margen.` : "",
      counted.length === 0 && rows.length > 0 ? "Ninguna línea tiene costo y valor final calculados todavía. Revisa las líneas en Utilidad: asigna lo que falta y el precio referencial." : "",
      ...extraNotes,
    ].filter(Boolean),
  };
}

export function billingDoc(input: BillingExcelInput): ReportDoc {
  const d = input.delivery;
  return {
    title: `Reporte de entrega · ${d.code}`,
    warning: d.voided ? "Esta entrega está ANULADA." : undefined,
    info: [...contractRows(input.contract), ["Entrega", d.code], ["Fecha de entrega", d.date], ["Lista", d.list], ["Recibe", d.receivedBy ?? "—"]],
    sheets: [billingDetailSheet("Reporte de entrega", "Utilidad de la entrega", input.lines.map((line) => ({ delivery: d.code, dateIso: d.dateIso, line })), input.columns ?? BILLING_COLUMNS.filter((c) => !("consolidatedOnly" in c)).map((c) => c.key))],
  };
}

export function consolidatedDoc(input: ConsolidatedInput): ReportDoc {
  const summary = input.deliveries.map((d) => ({ d, ...summaryOf(d.lines) }));
  const cost = sum(summary.map((s) => s.cost));
  const countedCost = sum(summary.map((s) => s.countedCost));
  const final = sum(summary.map((s) => s.final));
  const margin = (c: number, f: number) => (c > 0 ? round1(((f - c) / c) * 100) : 0);
  return {
    title: "Reporte de entregas consolidado",
    info: [...contractRows(input.contract), ["Entregas", String(input.deliveries.length)]],
    sheets: [
      {
        name: "Resumen", title: "Resumen por entrega",
        cols: [
          { title: "Entrega", width: 11 }, { title: "Fecha de entrega", width: 13, fmt: "date" }, { title: "Lista", width: 26 }, { title: "Líneas incluidas", width: 9, fmt: "int", key: "counted" },
          { title: "Sin valor final", width: 9, fmt: "int", key: "pending" }, { title: "Líneas omitidas", width: 9, fmt: "int", key: "omitted" }, { title: "Costo total (c/IVA)", width: 15, fmt: "usd", key: "cost" },
          { title: "Margen aplicado", width: 10, fmt: "pct" }, { title: "Valor final", width: 15, fmt: "usd", key: "final" }, { title: "Utilidad generada", width: 15, fmt: "usd", key: "profit" },
        ],
        totalFormulas: { counted: "SUM", pending: "SUM", omitted: "SUM", cost: "SUM", final: "SUM", profit: "SUM" },
        rows: summary.map((s) => [s.d.code, s.d.dateIso, s.d.list, s.counted, s.pending, s.omitted, s.cost, margin(s.countedCost, s.final), s.final, s.final - s.countedCost]),
        totals: [`Total · ${summary.length} ${summary.length === 1 ? "entrega" : "entregas"}`, null, null, sum(summary.map((s) => s.counted)), sum(summary.map((s) => s.pending)), sum(summary.map((s) => s.omitted)), cost, margin(countedCost, final), final, final - countedCost],
        empty: "No hay entregas vigentes para este reporte.",
        notes: ["Solo entregas vigentes (sin anuladas). El costo total suma todo lo asignado a las líneas no omitidas. Valor final, margen y utilidad solo cuentan las líneas incluidas; las «sin valor final» tienen costo pero aún no precio referencial ni margen ajustado en Utilidad."],
      },
      billingDetailSheet("Detalle", "Detalle de líneas", input.deliveries.flatMap((d) => d.lines.map((line) => ({ delivery: d.code, dateIso: d.dateIso, line }))), input.columns ?? BILLING_COLUMNS.map((c) => c.key)),
    ],
  };
}

// ---------------------------------------------------------------- Hoja de entrega
const DELIVERY_FMT: Record<string, TableCol["fmt"]> = { n: "int", qty: "qty", cost: "usd", part: "text" };
export function deliveryDoc(input: DeliveryExcelInput): ReportDoc {
  const cols = DELIVERY_COLUMNS.filter((c) => !input.columns || input.columns.includes(c.key));
  const value = (l: DeliveryExcelInput["lines"][number], k: (typeof cols)[number]["key"]): Cell => {
    switch (k) {
      case "n": return l.n;
      case "date": return l.date;
      case "part": return l.partNumber;
      case "desc": return l.description;
      case "asset": return l.asset || "—";
      case "products": return l.products;
      case "supplier": return l.suppliers;
      case "qty": return l.quantity;
      case "unit": return l.unit;
      case "cost": return l.costCents ?? "—";
    }
  };
  const n = input.lines.length;
  const totals: Cell[] = cols.map((c, i) => (i === 0 ? `${n} ${n === 1 ? "línea" : "líneas"}` : c.key === "qty" ? sum(input.lines.map((l) => l.quantity)) : c.key === "cost" ? sum(input.lines.map((l) => l.costCents ?? 0)) : null));
  const unknown = input.lines.filter((l) => l.costCents === null).length;
  return {
    title: `Entrega ${input.delivery.code}${input.delivery.voided ? " (anulada)" : ""}`,
    warning: input.delivery.voided ? "Entrega anulada: sus líneas volvieron a la bodega." : undefined,
    info: [...contractRows(input.contract), ["Fecha de entrega", input.delivery.date], ["Lista", input.delivery.list], ["Recibe", input.delivery.receivedBy ?? "—"]],
    sheets: [{
      name: input.delivery.code, title: "Líneas entregadas",
      cols: cols.map((c) => ({ title: c.title, width: c.width, fmt: DELIVERY_FMT[c.key], key: c.key })),
      totalFormulas: { qty: "SUM", cost: "SUM" },
      rows: input.lines.map((l) => cols.map((c) => value(l, c.key))),
      totals, empty: "La entrega no tiene líneas.",
      notes: [
        "Costo final = lo pagado por los productos que cubrieron la línea, con IVA, transporte y descuento.",
        unknown > 0 ? `${unknown} ${unknown === 1 ? "línea no tiene" : "líneas no tienen"} costo conocido: no suman en el total.` : "",
      ].filter(Boolean),
    }],
  };
}

// ---------------------------------------------------------------- Ítems entregados
export function itemsDoc({ contract, rows }: { contract: ContractInfo; rows: ItemsExcelRow[] }): ReportDoc {
  return {
    title: "Consolidado de ítems",
    info: contractRows(contract),
    sheets: [{
      name: "Consolidado", title: "Ítems de todas las entregas",
      cols: [{ title: "Fecha", width: 13, fmt: "date" }, { title: "Entrega", width: 11 }, { title: "Ítem", width: 52 }, { title: "Activo", width: 34 }, { title: "Costo (c/IVA)", width: 16, fmt: "usd", key: "cost" }],
      totalFormulas: { cost: "SUM" },
      rows: rows.map((r) => [r.dateIso, r.delivery, r.description, r.assets.join(", ") || "—", r.costCents ?? "—"]),
      totals: [`${rows.length} ${rows.length === 1 ? "ítem" : "ítems"}`, null, null, "Total", sum(rows.map((r) => r.costCents ?? 0))],
      empty: "Todavía no hay ítems entregados.",
    }],
  };
}

// ---------------------------------------------------------------- Facturas y pagos
export function invoicesDocOf({ contract, filters, invoices, payments }: InvoicesExcelInput): ReportDoc {
  return {
    title: "Facturas y pagos",
    info: [...contractRows(contract), ["Filtros", filters.length ? filters.join(" · ") : "Todas las facturas"]],
    sheets: [
      {
        name: "Facturas", title: "Facturas de compra", totalLabel: `Total · ${invoices.length} ${invoices.length === 1 ? "factura" : "facturas"}`,
        cols: [
          { title: "Código", width: 10 }, { title: "N.º de factura", width: 18, fmt: "text" }, { title: "Fecha", width: 12 }, { title: "Período", width: 10, fmt: "text" }, { title: "Proveedor", width: 28 },
          { title: "Total a pagar", width: 13, fmt: "usd", total: true }, { title: "Pagado", width: 13, fmt: "usd", total: true }, { title: "Descuento", width: 12, fmt: "usd", total: true },
          { title: "A crédito", width: 12, fmt: "usd", total: true }, { title: "Saldo", width: 13, fmt: "usd", total: true }, { title: "Estado de pago", width: 14 }, { title: "Vence", width: 12 },
        ],
        rows: invoices.map((r) => [r.code, r.number, r.date, r.period, r.supplier, r.totalCents, r.paidCents, r.discountCents, r.creditCents, r.owedCents, r.state, r.dueOn]),
        empty: "No hay facturas para este reporte.",
        notes: ["Total a pagar = factura con IVA más el transporte aparte con su IVA. Pagado = pagos, anticipos y notas de crédito aplicados. No incluye borradores.", "Período = mes al que se carga la factura: el de su fecha o el que se eligió en Compras. Las fechas del reporte cortan por él."],
      },
      {
        name: "Pagos", title: "Pagos de las facturas", totalLabel: "Total",
        cols: [
          { title: "Fecha", width: 12 }, { title: "Factura", width: 10 }, { title: "Proveedor", width: 24 }, { title: "Tipo", width: 16 }, { title: "Forma de pago", width: 13 },
          { title: "Cuenta bancaria", width: 24 }, { title: "Comprobante / referencia", width: 24 }, { title: "Vence", width: 12 }, { title: "Monto", width: 13, fmt: "usd", total: true },
        ],
        rows: payments.map((p) => [p.date, p.code, p.supplier, p.type, p.method, p.account, p.reference, p.dueOn, p.amountCents]),
        empty: "Las facturas de este reporte no tienen pagos registrados.",
      },
    ],
  };
}


async function invoicesDoc({ supabase, c, orgId, params }: DocContext): Promise<Loaded<ReportDoc>> {
  const from = queryDate(params.get("desde") ?? undefined);
  const to = queryDate(params.get("hasta") ?? undefined);
  const only = params.get("estado");
  const [data, contract] = await Promise.all([loadInvoiceData(supabase, orgId, c.id, { from, to }), contractInfo(supabase, c)]);
  if (!data) return null;
  const invoices = data.invoices.filter((r) => (only === "paid" ? r.state === "Pagada" : only === "pending" ? r.state !== "Pagada" : true));
  const keep = new Set(invoices.map((r) => `${r.code}|${r.number}`));
  const payments = data.payments.filter((p) => keep.has(`${p.code}|${p.number}`));
  const filters = [
    from || to ? `Facturas cargadas al período del ${from ? formatIso(from) : "…"} al ${to ? formatIso(to) : "…"}` : "",
    only === "pending" ? "Con saldo pendiente" : only === "paid" ? "Solo pagadas" : "",
    data.truncated ? `Se muestran las primeras ${MAX_INVOICES} facturas` : "",
  ].filter(Boolean);
  return invoicesDocOf({ contract, filters, invoices, payments });
}

// Adquisición y pagos del proceso: lo calcula la base (acquisition_report) y se arma en acquisition-report.
async function acquisitionDocOf({ supabase, c, orgId, params }: DocContext): Promise<Loaded<ReportDoc>> {
  const [doc, contract] = await Promise.all([
    loadAcquisition(supabase, orgId, c.id, { from: queryDate(params.get("desde") ?? undefined), to: queryDate(params.get("hasta") ?? undefined) }, params.get("corte") === "banco" ? "bank" : params.get("corte") === "entrega" ? "delivery" : "purchase"),
    contractInfo(supabase, c),
  ]);
  if (!doc) return null;
  return { title: doc.title, info: [...contractRows(contract), ...doc.info], sheets: doc.sheets };
}

// ---------------------------------------------------------------- Registro
const TITLES: Record<string, string> = {
  ...Object.fromEntries(REPORTS.map((r) => [r.id, r.title])),
  ...Object.fromEntries(REPORT_TEMPLATES.map((t) => [t.id, t.title])),
  "revision-gastos": "Gastos y utilidad del proceso",
  "revision-servicios": "Servicios del proceso",
  "revision-remanentes": "Remanentes del proceso",
};

// Reportes de tablas (report-builders): el documento es el mismo libro que va al Excel.
const fromTable = (key: string): DocBuilder => async ({ supabase, c, orgId, params }) => {
  const build = REPORT_BUILDERS[key];
  const [built, contract] = await Promise.all([
    build({ supabase, orgId, contractId: c.id, from: queryDate(params.get("desde") ?? undefined), to: queryDate(params.get("hasta") ?? undefined) }),
    contractInfo(supabase, c),
  ]);
  if (!built) return null;
  return { title: TITLES[key] ?? key, info: [...contractRows(contract), ...(built.filters.length ? [["Filtros", built.filters.join(" · ")] as [string, string]] : [])], sheets: built.sheets };
};

const wrap = <T,>(load: (ctx: DocContext) => Promise<Loaded<T>>, toDoc: (x: T) => ReportDoc): DocBuilder => async (ctx) => {
  const x = await load(ctx);
  if (x === null) return null;
  if (x === "not-found") return "not-found";
  return toDoc(x as T);
};

export const REPORT_DOCS: Record<string, DocBuilder> = {
  ...Object.fromEntries(Object.keys(REPORT_BUILDERS).map((k) => [k, fromTable(k)])),
  "cobro-entregas": wrap(({ supabase, c, params }) => loadConsolidated(supabase, c, params), consolidatedDoc),
  "cobro-entrega": wrap(({ supabase, c, params }) => loadDeliveryBilling(supabase, c, params.get("entrega") ?? "", params), billingDoc),
  "hoja-entrega": wrap(({ supabase, c, params }) => loadDeliverySheet(supabase, c, params.get("entrega") ?? "", params), deliveryDoc),
  "items-entregados": wrap(({ supabase, c }) => loadItems(supabase, c), itemsDoc),
  "facturas-pagos": invoicesDoc,
  "adquisicion-pagos": acquisitionDocOf,
};

export const reportTitle = (key: string) => TITLES[key] ?? "Reporte";
