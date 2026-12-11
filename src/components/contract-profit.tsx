import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { PageLoading } from "@/components/page-loading";
import { ExportBarButton } from "@/components/export-bar-button";
import { BillingTable, type BillingLine, type BillingServerTotals } from "@/components/billing-table";
import { PageSection, STATS } from "@/components/page-section";
import { assetsForLines } from "@/lib/line-assets";
import { Pager } from "@/components/pager";
import { ServicesPanel, serviceRows } from "@/components/contract-services";
import { ProfitTabs, type ProfitTab } from "@/components/profit-tabs";
import type { PageFigure } from "@/components/page-shortcuts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getContract } from "@/lib/contract-data";
import { formatIso } from "@/lib/dates";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, ok, fetchAll } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { purchaseCode } from "@/lib/purchase-code";
import { readPage } from "@/lib/pagination";
import { summarizeProfit } from "@/lib/profit";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

type IdParams = Promise<{ org: string; id: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;
type Supabase = Awaited<ReturnType<typeof createClient>>;

// Líneas por página de una lista.
const LINES_PAGE = 50;

type ListSummary = {
  id: string;
  name: string;
  lines: number;
  reference_cents: number;
  cost_cents: number;
  no_price: number;
  pending: number;
  partial: number;
};
type DeliverySummary = ListSummary & { number: number; delivered_on: string; list_id: string; list_name: string };
type Summary = { contract_cents: number | null; expenses_cents: number; lists: ListSummary[] };

type Row = {
  id: string;
  part_number: string | null;
  description: string;
  quantity: number;
  unit: string;
  reference_cents: number | null;
  cost_cents: number;
  unknown: number;
  sources: number;
};

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const pct = (n: number | null) => (n === null ? "—" : `${n.toFixed(1).replace(".", ",")}%`);
const totalsOf = (l: ListSummary) => ({
  reference: Number(l.reference_cents),
  cost: Number(l.cost_cents),
  pending: Number(l.pending),
  noPrice: Number(l.no_price),
  partial: Number(l.partial),
});

// Revisión de rentabilidad. Las cifras llegan sumadas por la base y solo se piden los datos de la pestaña abierta
// (una página de líneas de una lista, las facturas o los gastos), para que la pantalla no crezca con el proceso.
async function Profit({ params, searchParams }: { params: IdParams; searchParams: Search }) {
  await connection();
  const [{ org, id }, sp, supabase] = await Promise.all([params, searchParams, createClient()]);
  // El resumen del proceso (y los totales de cobro) solo se muestran en Facturas y Gastos: en Consolidado, Lista de
  // entregas y cada entrega no se piden, así esas pestañas no cargan cálculos de todo el proceso en cada cambio.
  const wanted = first(sp.pestana);
  const wantsSummary = !wanted || wanted === "gastos" || !/^[0-9a-f-]{36}$/i.test(wanted) && wanted !== "consolidado" && wanted !== "items" && wanted !== "servicios" && wanted !== "remanentes";
  // El costo por entrega (cálculo pesado: suma el costo de cada línea del proceso) solo se pide al abrir una entrega. Para las demás
  // pestañas bastan dos conteos: cuántas entregas vigentes hay y cuántas líneas suman (lo que muestran las pestañas).
  const openingDelivery = !!wanted && /^[0-9a-f-]{36}$/i.test(wanted);
  const [contract, summaryRes, navRes, deliveriesRes, deliveryCountRes, deliveryLinesCountRes, servicesRes] = await Promise.all([
    getContract(org, id),
    wantsSummary ? supabase.rpc("contract_profit_summary", { p_contract_id: id }) : null,
    supabase.rpc("contract_nav_counts", { p_contract_id: id }),
    openingDelivery ? supabase.rpc("contract_profit_deliveries", { p_contract_id: id }) : null,
    openingDelivery ? null : supabase.from("deliveries").select("id", { count: "exact", head: true }).eq("contract_id", id).is("voided_at", null),
    openingDelivery ? null : supabase.from("delivery_lines").select("id, deliveries!inner(contract_id, voided_at)", { count: "exact", head: true }).eq("deliveries.contract_id", id).is("deliveries.voided_at", null),
    // Cuántos servicios tiene el proceso (para la pestaña); la lista solo se pide al abrirla.
    supabase.from("purchase_lines").select("id, purchases!inner(contract_id)", { count: "exact", head: true }).eq("purchases.contract_id", id).eq("is_service", true),
  ]);
  if (!contract) notFound();
  const credit = contract.c.kind === "credit";
  // Proceso a crédito: el valor final del proceso es la suma del valor final de cada entrega revisada.
  const billingRes = wantsSummary && credit ? await supabase.rpc("contract_billing_totals", { p_contract_id: id }) : null;
  if (wantsSummary && (!summaryRes || summaryRes.error || !summaryRes.data)) {
    if (summaryRes?.error) logDbError("revisión de rentabilidad", summaryRes.error);
    return (
      <div role="alert" className="p-6 text-sm text-destructive">
        {summaryRes?.error && isSchemaError(summaryRes.error) ? SCHEMA_MESSAGE : "No se pudo calcular la rentabilidad. Actualiza la sección para reintentar."}
      </div>
    );
  }
  const summary: Summary = (summaryRes?.data as Summary | null | undefined) ?? { contract_cents: null, expenses_cents: 0, lists: [] };
  const nav = (navRes.data ?? {}) as { purchases?: number; expenses?: number };
  const base = `/${org}/contratos/${id}`;
  const billing = billingRes?.data as { cost_cents: number; final_cents: number; included: number; excluded: number; uncalculated: number } | null | undefined;
  const sum = credit && billing
    ? summarizeProfit([{ reference: Number(billing.final_cents), cost: Number(billing.cost_cents), pending: 0, noPrice: Number(billing.uncalculated), partial: 0 }], Number(summary.expenses_cents))
    : summarizeProfit(summary.lists.map(totalsOf), Number(summary.expenses_cents));

  // Una pestaña por entrega (en lugar de una por lista).
  if (deliveriesRes) ok("entregas", deliveriesRes);
  const deliveries = ((deliveriesRes?.data ?? []) as DeliverySummary[]).map((d) => ({ ...d, id: d.id, name: `Entrega ${d.number}` }));
  const deliveryCount = deliveriesRes ? deliveries.length : (deliveryCountRes?.count ?? 0);
  const deliveryLineCount = deliveriesRes ? deliveries.reduce((a, d) => a + Number(d.lines), 0) : (deliveryLinesCountRes?.count ?? 0);
  const delivery = deliveries.find((d) => d.id === wanted);
  const active = delivery ? delivery.id : wanted === "gastos" ? "gastos" : wanted === "consolidado" ? "consolidado" : wanted === "items" ? "items" : wanted === "servicios" ? "servicios" : wanted === "remanentes" ? "remanentes" : "gastos";
  // Una entrega que ya no existe: vuelve a la primera pestaña (que sí lleva el resumen del proceso).
  if (!wantsSummary && active === "gastos") redirect(`${base}/revision`);
  const page = readPage(sp);

  const tabs: ProfitTab[] = [
    { key: "gastos", label: "Gastos", count: Number(nav.expenses ?? 0) },
    // Lista de entregas (una fila por entrega), antes de cada una.
    { key: "consolidado", label: "Lista de entregas", count: deliveryCount },
    // Todas las líneas de todas las entregas en una sola lista, item por item.
    { key: "items", label: "Consolidado", count: deliveryLineCount },
    // Servicios cargados con las facturas (torno, reparaciones, tapizado…).
    { key: "servicios", label: "Servicios", count: servicesRes.error ? 0 : (servicesRes.count ?? 0) },
    // Lo comprado que no se asignó a ninguna línea (el recuento solo se calcula al abrir la pestaña).
    { key: "remanentes", label: "Remanentes" },
  ];

  const figures: { label: string; value: string; note?: string; strong?: boolean; negative?: boolean }[] = [
    credit
      ? { label: "Valor final sin IVA", value: formatCents(sum.reference), note: billing && billing.uncalculated > 0 ? `${billing.uncalculated} líneas por revisar` : "Suma de las entregas revisadas" }
      : { label: "Precio ref. sin IVA", value: formatCents(sum.reference), note: summary.contract_cents === null ? "Proceso a crédito" : `Contrato: ${formatCents(Number(summary.contract_cents))}` },
    { label: "Costo c/IVA", value: formatCents(sum.cost), note: "Lo realmente pagado" },
    { label: "Utilidad de items", value: formatCents(sum.itemsProfit), negative: sum.itemsProfit < 0 },
    { label: "Gastos", value: formatCents(sum.expenses) },
    { label: "Utilidad del proceso", value: formatCents(sum.profit), note: `Margen ${pct(sum.marginPct)}`, strong: true, negative: sum.profit < 0 },
  ];

  let panel: React.ReactNode;
  let toolbar: { title: string; description: string; actions?: React.ReactNode };
  const excel = (slug: string, filename: string, title: string) => <ExportBarButton href={`${base}/reportes/${slug}/excel`} pdfHref={`${base}/reportes/${slug}/pdf`} filename={filename} title={title} />;
  let barFigures: PageFigure[];
  if (delivery) {
    const g = summarizeProfit([totalsOf(delivery)], 0);
    const lines = await deliveryLines(supabase, delivery.id, page);
    toolbar = {
      title: `Entrega ${delivery.number}`,
      description: "Las líneas de esta entrega con su costo, margen aplicado y valor final. Ajusta los márgenes u omite líneas antes de cobrar.",
      actions: <ExportBarButton columns="delivery" href={`${base}/revision/entrega/${delivery.id}/excel`} pdfHref={`${base}/reportes/cobro-entrega/pdf?entrega=${delivery.id}`} filename="cobro-de-entrega.xlsx" title="Exportar el reporte de cobro de esta entrega a Excel" />,
    };
    panel = (
      <BillingTable
        org={org}
        contractId={id}
        deliveryId={delivery.id}
        listId={delivery.list_id}
        base={base}
        lines={lines.rows}
        total={lines.total}
        totals={lines.totals}
        page={page}
        tab={delivery.id}
        canEdit={contract.c.status !== "paid"}
        title={`Entrega ${delivery.number}`}
        // Las listas creadas desde una factura se llaman «Factura N · Proveedor»: aquí va solo el número de factura.
        subtitle={`Fecha de entrega ${formatIso(delivery.delivered_on)} · ${delivery.list_name.startsWith("Factura ") ? delivery.list_name.split(" · ")[0] : delivery.list_name}`}
        warnings={[
          g.pending > 0 ? `${g.pending} sin compra todavía no cuentan` : "",
          g.noPrice > 0 ? `${g.noPrice} sin valor final no se pueden calcular` : "",
          g.partial > 0 ? `${g.partial} con costo incompleto` : "",
        ].filter(Boolean)}
      />
    );
    barFigures = [
      { label: Number(delivery.lines) === 1 ? "Línea" : "Líneas", value: String(delivery.lines) },
      { label: "Utilidad de la entrega", value: formatCents(lines.totals.final_cents - lines.totals.cost_cents), ...(lines.totals.final_cents - lines.totals.cost_cents < 0 ? { tone: "warn" as const } : {}) },
    ];
  } else if (active === "consolidado") {
    const rows = await consolidatedRows(supabase, id);
    panel = <ConsolidatedPanel rows={rows} base={base} />;
    toolbar = {
      title: "Lista de entregas",
      description: "Una fila por entrega vigente con su costo, valor final y utilidad ya revisados. Abre una entrega para ajustar sus márgenes.",
      actions: <ExportBarButton columns="consolidated" href={`${base}/revision/consolidado/excel`} pdfHref={`${base}/reportes/cobro-entregas/pdf`} filename="cobro-de-entregas.xlsx" title="Exportar el consolidado de todas las entregas a Excel" />,
    };
    const counted = rows.reduce((a, r) => a + r.counted, 0);
    const final = rows.reduce((a, r) => a + r.final_cents, 0);
    const cost = rows.reduce((a, r) => a + r.cost_cents, 0);
    barFigures = [
      { label: rows.length === 1 ? "Entrega" : "Entregas", value: String(rows.length) },
      { label: "Líneas incluidas", value: String(counted) },
      { label: "Utilidad generada", value: formatCents(final - cost), ...(final - cost < 0 ? { tone: "warn" as const } : {}) },
    ];
  } else if (active === "items") {
    const items = await itemRows(supabase, id, page);
    panel = <ItemsPanel rows={items.rows} total={items.total} page={page} base={base} />;
    toolbar = {
      title: "Consolidado de ítems",
      description: "Todos los ítems entregados, uno por fila, con su fecha, entrega, activo relacionado y costo total con IVA.",
      actions: <ExportBarButton href={`${base}/revision/items/excel`} pdfHref={`${base}/reportes/items-entregados/pdf`} filename="consolidado-de-items.xlsx" title="Exportar el consolidado de ítems a Excel" />,
    };
    barFigures = [
      { label: items.total === 1 ? "Item" : "Items", value: String(items.total) },
      { label: "Entregas", value: String(deliveryCount) },
    ];
  } else if (active === "remanentes") {
    const remnants = await remnantRows(supabase, id, page);
    panel = <RemnantsPanel view={remnants} base={base} org={org} contractId={id} page={page} />;
    tabs[tabs.length - 1].count = remnants.total;
    toolbar = {
      title: "Remanentes",
      description: "Lo comprado en las facturas que no se asignó a ninguna línea, con su valor con IVA.",
      actions: excel("revision-remanentes", "remanentes.xlsx", "Exportar los remanentes a Excel"),
    };
    barFigures = [
      { label: remnants.total === 1 ? "Remanente" : "Remanentes", value: String(remnants.total) },
      { label: "Unidades sin asignar", value: String(remnants.units) },
      { label: "Valor c/IVA", value: formatCents(remnants.valueCents) },
    ];
  } else if (active === "servicios") {
    const services = await serviceRows(supabase, id);
    panel = <ServicesPanel rows={services} org={org} />;
    toolbar = {
      title: "Servicios",
      description: "Servicios cargados con las facturas (torno, reparaciones, tapizado…), su proveedor, su costo y las líneas donde se usaron.",
      actions: excel("revision-servicios", "servicios.xlsx", "Exportar los servicios a Excel"),
    };
    barFigures = [
      { label: services.length === 1 ? "Servicio" : "Servicios", value: String(services.length) },
      { label: "Total c/IVA", value: formatCents(services.reduce((a, s) => a + s.totalCents, 0)) },
      { label: "Sin asignar", value: String(services.filter((s) => s.available > 0).length), ...(services.some((s) => s.available > 0) ? { tone: "warn" as const } : {}) },
    ];
  } else {
    const expenses = await listExpenses(supabase, id);
    panel = <ExpensesPanel rows={expenses} base={base} />;
    toolbar = {
      title: "Gastos y utilidad del proceso",
      description: "El resumen de lo que dejan los ítems menos lo gastado, y la lista de gastos registrados en el proceso.",
      actions: excel("revision-gastos", "gastos-y-utilidad.xlsx", "Exportar el resumen de utilidad y los gastos a Excel"),
    };
    barFigures = [
      { label: "Gastos", value: String(nav.expenses ?? expenses.length) },
      { label: "Total", value: formatCents(sum.expenses) },
    ];
  }

  return (
    <ProfitTabs
      tabs={tabs}
      // Una entrega abierta desde la Lista de entregas deja marcada esa pestaña.
      activeKey={delivery ? "consolidado" : active}
      figures={barFigures}
      toolbar={toolbar}
      // Con una entrega abierta se oculta el resumen del proceso: solo quedan las cifras de esa entrega, para no confundirlas.
      top={
        delivery || active === "consolidado" || active === "servicios" || active === "remanentes" ? undefined : (
        <PageSection className="p-0">
          <dl className={cn(STATS, "sm:grid-cols-2 lg:grid-cols-5")}>
            {figures.map((f) => (
              <div key={f.label} className={cn("flex min-w-0 flex-col gap-1", f.strong && "bg-muted")}>
                <dt className="caps text-muted-foreground">{f.label}</dt>
                <dd className={cn("num font-mono text-lg", f.strong && "font-semibold", f.negative && "text-destructive")}>{f.value}</dd>
                {f.note && <p className="text-xs text-muted-foreground">{f.note}</p>}
              </div>
            ))}
          </dl>
        </PageSection>
        )
      }
    >
      {panel}
    </ProfitTabs>
  );
}

async function deliveryLines(supabase: Supabase, deliveryId: string, page: number) {
  const { data } = ok("revisión: líneas de la entrega", await supabase.rpc("contract_billing_lines", { p_delivery_id: deliveryId, p_offset: (page - 1) * LINES_PAGE, p_limit: LINES_PAGE }));
  const view = (data ?? { total: 0, totals: { cost_cents: 0, final_cents: 0, included: 0, excluded: 0, uncalculated: 0 }, lines: [] }) as {
    total: number;
    totals: Record<keyof BillingServerTotals, number>;
    lines: (Row & { margin_override: number | null; excluded: boolean })[];
  };
  const assets = await assetsForLines(supabase, view.lines.map((r) => r.id));
  return {
    total: Number(view.total),
    totals: {
      cost_cents: Number(view.totals.cost_cents), final_cents: Number(view.totals.final_cents),
      included: Number(view.totals.included), excluded: Number(view.totals.excluded), uncalculated: Number(view.totals.uncalculated),
    } satisfies BillingServerTotals,
    rows: view.lines.map((r): BillingLine => ({
      id: r.id, description: r.description, part_number: r.part_number, quantity: Number(r.quantity), unit: r.unit,
      referenceCents: r.reference_cents === null ? null : Number(r.reference_cents),
      costCents: Number(r.cost_cents), unknown: Number(r.unknown), sources: Number(r.sources),
      marginOverride: r.margin_override === null ? null : Number(r.margin_override), excluded: r.excluded,
      assets: assets.get(r.id) ?? [],
    })),
  };
}

type RemnantRow = { id: string; purchase_id: string; seq: number; number: string | null; purchased_on: string; supplier: string; item_name: string; sku: string | null; quantity: number; assigned: number; received_qty: number; remaining: number; value_cents: number };

// Una página de remanentes: líneas de las facturas del proceso con unidades que no se asignaron a ninguna línea en Abastecimiento.
async function remnantRows(supabase: Supabase, contractId: string, page: number) {
  const { data } = ok("revisión: remanentes", await supabase.rpc("contract_remnants", { p_contract_id: contractId, p_offset: (page - 1) * LINES_PAGE, p_limit: LINES_PAGE }));
  const view = (data ?? { total: 0, units: 0, value_cents: 0, rows: [] }) as { total: number; units: number; value_cents: number; rows: RemnantRow[] };
  return {
    total: Number(view.total), units: Number(view.units), valueCents: Number(view.value_cents),
    rows: view.rows.map((r) => ({ ...r, seq: Number(r.seq), quantity: Number(r.quantity), assigned: Number(r.assigned), received_qty: Number(r.received_qty), remaining: Number(r.remaining), value_cents: Number(r.value_cents) })),
  };
}

function RemnantsPanel({ view, base, page }: { view: Awaited<ReturnType<typeof remnantRows>>; base: string; org: string; contractId: string; page: number }) {
  return (
    <PageSection className="p-0">
      {view.rows.length === 0 ? (
        <p className="p-6 text-sm text-muted-foreground">No hay remanentes: todo lo comprado en las facturas del proceso está asignado a una línea.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Factura</TableHead>
              <TableHead>Proveedor</TableHead>
              <TableHead>Producto</TableHead>
              <TableHead className="text-right">Comprado</TableHead>
              <TableHead className="text-right">Asignado</TableHead>
              <TableHead className="text-right">Remanente</TableHead>
              <TableHead className="text-right">Valor c/IVA</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.rows.map((r) => (
              <TableRow key={r.id} className="hover:bg-accent/40">
                <TableCell className="whitespace-nowrap">
                  {/* Solo el código es enlace: así el resto de la fila se puede seleccionar y copiar. */}
                  <Link href={`${base}/compras/${r.purchase_id}`} className="underline-offset-4 hover:underline" title="Abrir la factura">
                    <span className="num font-mono">{purchaseCode(r.seq)}</span>
                    {r.number && <span className="ml-2 text-muted-foreground">{r.number}</span>}
                  </Link>
                  <p className="num text-xs text-muted-foreground">{formatIso(r.purchased_on)}</p>
                </TableCell>
                <TableCell>{r.supplier || "—"}</TableCell>
                <TableCell className="min-w-48">
                  {r.item_name}
                  {r.sku && <p className="font-mono text-xs text-muted-foreground">{r.sku}</p>}
                </TableCell>
                <TableCell className="num text-right">{r.quantity}</TableCell>
                <TableCell className="num text-right">{r.assigned}</TableCell>
                <TableCell className="num text-right font-medium">{r.remaining}</TableCell>
                <TableCell className="num whitespace-nowrap text-right">{formatCents(r.value_cents)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pager basePath={`${base}/revision`} page={page} total={view.total} size={LINES_PAGE} params={{ pestana: "remanentes" }} />
    </PageSection>
  );
}

type ItemRow = { id: string; deliveryId: string; deliveryNumber: number; date: string; description: string; assets: string[]; costCents: number; hasCost: boolean };

// Una página de la lista de items de todas las entregas: la base corta la página y calcula costo y activos solo de esas filas.
async function itemRows(supabase: Supabase, contractId: string, page: number) {
  const { data } = ok("revisión: items", await supabase.rpc("contract_billing_items", { p_contract_id: contractId, p_offset: (page - 1) * LINES_PAGE, p_limit: LINES_PAGE }));
  const view = (data ?? { total: 0, items: [] }) as {
    total: number;
    items: { id: string; delivery_id: string; number: number; delivered_on: string; description: string; cost_cents: number; sources: number; assets: string[] }[];
  };
  const rows: ItemRow[] = view.items.map((r) => ({
    id: r.id, deliveryId: r.delivery_id, deliveryNumber: Number(r.number), date: r.delivered_on, description: r.description,
    assets: r.assets, costCents: Number(r.cost_cents), hasCost: Number(r.sources) > 0,
  }));
  return { rows, total: Number(view.total) };
}

function ItemsPanel({ rows, total, page, base }: { rows: ItemRow[]; total: number; page: number; base: string }) {
  return (
    <PageSection className="p-0">
      {rows.length === 0 ? (
        <p className="p-6 text-sm text-muted-foreground">Todavía no hay items entregados.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Fecha</TableHead>
              <TableHead>Entrega</TableHead>
              <TableHead>Item</TableHead>
              <TableHead>Activo</TableHead>
              <TableHead className="text-right">Costo</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="relative hover:bg-accent/40">
                <TableCell className="num whitespace-nowrap">{formatIso(r.date)}</TableCell>
                <TableCell>
                  <Link href={`${base}/revision?pestana=${r.deliveryId}`} className="font-mono underline-offset-4 after:absolute after:inset-0 hover:underline" title="Revisar esta entrega">
                    ENT-{String(r.deliveryNumber).padStart(3, "0")}
                  </Link>
                </TableCell>
                <TableCell>{r.description}</TableCell>
                <TableCell>{r.assets.length ? r.assets.join(", ") : <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell className="num whitespace-nowrap text-right">{r.hasCost ? formatCents(r.costCents) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pager basePath={`${base}/revision`} page={page} total={total} size={LINES_PAGE} params={{ pestana: "items" }} />
    </PageSection>
  );
}

type ConsolidatedRow = {
  id: string; number: number; delivered_on: string; list_name: string; lines: number; counted: number; excluded: number;
  uncalculated: number; cost_cents: number; final_cents: number;
};

// Una fila por entrega vigente con sus totales ya revisados (valor final con los márgenes ajustados, sin líneas omitidas).
async function consolidatedRows(supabase: Supabase, contractId: string): Promise<ConsolidatedRow[]> {
  const { data } = ok("revisión: consolidado", await supabase.rpc("contract_billing_deliveries", { p_contract_id: contractId }));
  return ((data ?? []) as ConsolidatedRow[]).map((r) => ({
    ...r, number: Number(r.number), lines: Number(r.lines), counted: Number(r.counted), excluded: Number(r.excluded),
    uncalculated: Number(r.uncalculated), cost_cents: Number(r.cost_cents), final_cents: Number(r.final_cents),
  }));
}

function ConsolidatedPanel({ rows, base }: { rows: ConsolidatedRow[]; base: string }) {
  const cost = rows.reduce((a, r) => a + r.cost_cents, 0);
  const final = rows.reduce((a, r) => a + r.final_cents, 0);
  const profit = final - cost;
  const pending = rows.reduce((a, r) => a + r.uncalculated, 0);
  const strip = "flex min-w-0 flex-col gap-1";
  return (
    <PageSection className="p-0">
      {pending > 0 && <p className="px-4 pt-3 text-xs text-muted-foreground">{pending} {pending === 1 ? "línea por revisar" : "líneas por revisar"}: sin compra o sin valor final todavía.</p>}
      <dl className={cn(STATS, "grid-cols-2 sm:grid-cols-4")}>
        <div className={strip}><dt className="caps text-muted-foreground" title="Lo realmente pagado, con IVA">Costo total</dt><dd className="num font-mono text-lg">{formatCents(cost)}</dd></div>
        <div className={strip}><dt className="caps text-muted-foreground" title="Suma del valor final de cada entrega revisada">Valor final</dt><dd className="num font-mono text-lg">{formatCents(final)}</dd></div>
        <div className={strip}><dt className="caps text-muted-foreground" title="Valor final − costo total">Utilidad generada</dt><dd className={cn("num font-mono text-lg font-semibold", profit < 0 && "text-destructive")}>{formatCents(profit)}</dd></div>
        <div className={strip}><dt className="caps text-muted-foreground" title="Utilidad generada ÷ costo total">Margen aplicado</dt><dd className="num font-mono text-lg">{pct(cost > 0 ? (profit / cost) * 100 : null)}</dd></div>
      </dl>
      {rows.length === 0 ? (
        <p className="p-6 text-sm text-muted-foreground">Todavía no hay entregas.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Entrega</TableHead>
              <TableHead>Fecha de entrega</TableHead>
              <TableHead>Lista</TableHead>
              <TableHead className="text-right">Líneas</TableHead>
              <TableHead className="text-right">Costo total</TableHead>
              <TableHead className="text-right">Margen aplicado</TableHead>
              <TableHead className="text-right">Valor final</TableHead>
              <TableHead className="text-right">Utilidad generada</TableHead>
              <TableHead>Estado</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const p = r.final_cents - r.cost_cents;
              return (
                <TableRow key={r.id} className="relative hover:bg-accent/40">
                  <TableCell>
                    <Link href={`${base}/revision?pestana=${r.id}`} className="font-mono underline-offset-4 after:absolute after:inset-0 hover:underline" title="Revisar y ajustar esta entrega">
                      ENT-{String(r.number).padStart(3, "0")}
                    </Link>
                  </TableCell>
                  <TableCell className="num whitespace-nowrap">{formatIso(r.delivered_on)}</TableCell>
                  <TableCell>{r.list_name.startsWith("Factura ") ? r.list_name.split(" · ")[0] : r.list_name}</TableCell>
                  <TableCell className="num text-right">{r.counted} de {r.lines}</TableCell>
                  <TableCell className="num whitespace-nowrap text-right">{formatCents(r.cost_cents)}</TableCell>
                  <TableCell className="num whitespace-nowrap text-right">{pct(r.cost_cents > 0 ? (p / r.cost_cents) * 100 : null)}</TableCell>
                  <TableCell className="num whitespace-nowrap text-right">{formatCents(r.final_cents)}</TableCell>
                  <TableCell className={cn("num whitespace-nowrap text-right font-medium", p < 0 && "text-destructive")}>{formatCents(p)}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {r.uncalculated > 0 ? `${r.uncalculated} por revisar` : r.excluded > 0 ? `${r.excluded} omitidas` : "Revisada"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </PageSection>
  );
}

async function listExpenses(supabase: Supabase, contractId: string) {
  const data = await fetchAll<Record<string, unknown>>("revisión: gastos", (from, to) => supabase
    .from("contract_expenses")
    .select("id, spent_on, concept, payee, amount_cents")
    .eq("contract_id", contractId)
    .order("spent_on", { ascending: false })
    .order("id")
    .range(from, to));
  return (data ?? []) as { id: string; spent_on: string; concept: string; payee: string; amount_cents: number }[];
}

function ExpensesPanel({ rows, base }: { rows: { id: string; spent_on: string; concept: string; payee: string; amount_cents: number }[]; base: string }) {
  return (
    <PageSection className="p-0">
      {rows.length === 0 ? (
        <p className="p-6 text-sm text-muted-foreground">Aún no hay gastos registrados.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Concepto</TableHead>
              <TableHead>Pagado a</TableHead>
              <TableHead>Fecha</TableHead>
              <TableHead className="text-right">Monto</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((e) => (
              <TableRow key={e.id} className="relative hover:bg-accent/40">
                <TableCell>
                  <Link href={`${base}/gastos?${new URLSearchParams({ q: e.concept })}`} className="underline-offset-4 after:absolute after:inset-0 hover:underline" title="Ajustar en Gastos">
                    {e.concept}
                  </Link>
                </TableCell>
                <TableCell>{e.payee || "—"}</TableCell>
                <TableCell className="whitespace-nowrap">{formatIso(e.spent_on)}</TableCell>
                <TableCell className="num text-right">{formatCents(Number(e.amount_cents))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </PageSection>
  );
}

export function ContractProfitPage({ params, searchParams }: { params: IdParams; searchParams: Search }) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Profit params={params} searchParams={searchParams} />
    </Suspense>
  );
}
