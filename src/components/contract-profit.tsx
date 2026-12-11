import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { PageLoading } from "@/components/page-loading";
import { ExportBarButton } from "@/components/export-bar-button";
import { BillingTable, type BillingLine, type BillingServerTotals } from "@/components/billing-table";
import { PageSection, STATS } from "@/components/page-section";
import { assetsForLines } from "@/lib/line-assets";
import { ProfitTabs, type ProfitTab } from "@/components/profit-tabs";
import { deliveryCode } from "@/lib/report-loaders";
import type { PageFigure } from "@/components/page-shortcuts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBillingTotals, getContract } from "@/lib/contract-data";
import { formatIso } from "@/lib/dates";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, ok } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { readPage } from "@/lib/pagination";
import { summarizeProfit } from "@/lib/profit";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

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
  // El resumen del proceso (y los totales de cobro) solo se muestra en la lista de entregas (la pantalla de entrada): al abrir una
  // entrega no se pide, así esa pantalla no carga cálculos de todo el proceso en cada cambio.
  const wanted = first(sp.pestana);
  const isDeliveryTab = !!wanted && /^[0-9a-f-]{36}$/i.test(wanted);
  const wantsSummary = !isDeliveryTab;
  // El costo por entrega (cálculo pesado: suma el costo de cada línea del proceso) solo se pide al abrir una entrega. Para las demás
  // pestañas bastan dos conteos: cuántas entregas vigentes hay y cuántas líneas suman (lo que muestran las pestañas).
  const openingDelivery = !!wanted && /^[0-9a-f-]{36}$/i.test(wanted);
  // La lista de entregas (con sus totales) va a la vez que el proceso. El resumen del proceso, que es el cálculo más pesado, no se
  // espera aquí: llega aparte en su propia franja (SummaryStrip), así la lista aparece sin esperarlo.
  const [contract, deliveriesRes, deliveryCountRes, listRows] = await Promise.all([
    getContract(org, id),
    openingDelivery ? supabase.rpc("contract_profit_deliveries", { p_contract_id: id }) : null,
    openingDelivery ? null : supabase.from("deliveries").select("id", { count: "exact", head: true }).eq("contract_id", id).is("voided_at", null),
    openingDelivery ? null : consolidatedRows(supabase, id),
  ]);
  if (!contract) notFound();
  const credit = contract.c.kind === "credit";
  const base = `/${org}/contratos/${id}`;

  // Una pestaña por entrega (en lugar de una por lista).
  if (deliveriesRes) ok("entregas", deliveriesRes);
  const deliveries = ((deliveriesRes?.data ?? []) as DeliverySummary[]).map((d) => ({ ...d, id: d.id, name: `Entrega ${d.number}` }));
  const deliveryCount = deliveriesRes ? deliveries.length : (deliveryCountRes?.count ?? 0);
  const delivery = deliveries.find((d) => d.id === wanted);
  const active = delivery ? delivery.id : "consolidado";
  // Una entrega que ya no existe: vuelve a la primera pestaña (que sí lleva el resumen del proceso).
  if (!wantsSummary && active === "consolidado" && !delivery) redirect(`${base}/revision`);
  const page = readPage(sp);

  // Una sola pestaña: la lista de entregas. Servicios y Remanentes pasaron a Compras.
  const tabs: ProfitTab[] = [
    { key: "consolidado", label: "Entregas", count: deliveryCount },
  ];


  let panel: React.ReactNode;
  let toolbar: { title: string; description: string; actions?: React.ReactNode };
  let barFigures: PageFigure[];
  // Entregas que se pueden abrir como pestaña (con su código), para rotular las que la persona dejó abiertas.
  let openable: { id: string; label: string }[];
  if (delivery) {
    openable = deliveries.map((d) => ({ id: d.id, label: deliveryCode(d.number) }));
    const g = summarizeProfit([totalsOf(delivery)], 0);
    const lines = await deliveryLines(supabase, delivery.id, page);
    toolbar = {
      title: `Entrega ${delivery.number}`,
      description: "Las líneas de esta entrega con su costo, margen aplicado y valor final. Ajusta los márgenes u omite líneas antes de cobrar.",
      actions: <ExportBarButton columns="delivery" href={`${base}/revision/entrega/${delivery.id}/excel`} pdfHref={`${base}/reportes/cobro-entrega/pdf?entrega=${delivery.id}`} filename="reporte-de-entrega.xlsx" title="Exportar el reporte de cobro de esta entrega a Excel" />,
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
  } else {
    const rows = listRows ?? [];
    openable = rows.map((r) => ({ id: r.id, label: deliveryCode(r.number) }));
    panel = <ConsolidatedPanel rows={rows} base={base} />;
    toolbar = {
      title: "Lista de entregas",
      description: "Una fila por entrega vigente con su costo, valor final y utilidad ya revisados. Abre una entrega para ajustar sus márgenes.",
      actions: <ExportBarButton columns="consolidated" href={`${base}/revision/consolidado/excel`} pdfHref={`${base}/reportes/cobro-entregas/pdf`} filename="reporte-de-entregas.xlsx" title="Exportar el consolidado de todas las entregas a Excel" />,
    };
    const counted = rows.reduce((a, r) => a + r.counted, 0);
    const final = rows.reduce((a, r) => a + r.final_cents, 0);
    const cost = rows.reduce((a, r) => a + r.cost_cents, 0);
    barFigures = [
      { label: rows.length === 1 ? "Entrega" : "Entregas", value: String(rows.length) },
      { label: "Líneas incluidas", value: String(counted) },
      { label: "Utilidad generada", value: formatCents(final - cost), ...(final - cost < 0 ? { tone: "warn" as const } : {}) },
    ];
  }

  return (
    <ProfitTabs
      tabs={tabs}
      // Cada entrega abierta es una pestaña junto a la lista; se recuerdan en este navegador y se cierran con su x.
      activeKey={active}
      scope={id}
      openable={openable}
      figures={barFigures}
      toolbar={toolbar}
      // Con una entrega abierta se oculta el resumen del proceso: solo quedan las cifras de esa entrega, para no confundirlas.
      top={
        delivery ? undefined : (
          <Suspense fallback={<SummaryStripSkeleton />}>
            <SummaryStrip id={id} credit={credit} />
          </Suspense>
        )
      }
    >
      {panel}
    </ProfitTabs>
  );
}

// Franja con las cifras de todo el proceso (precio de referencia o valor final, costo, gastos y utilidad). Es el cálculo más pesado de
// la sección: llega aparte, en su propio <Suspense>, para que la lista de entregas no lo espere.
async function SummaryStrip({ id, credit }: { id: string; credit: boolean }) {
  const supabase = await createClient();
  const [summaryRes, billingRes] = await Promise.all([
    supabase.rpc("contract_profit_summary", { p_contract_id: id }),
    // Proceso a crédito: el valor final del proceso es la suma del valor final de cada entrega revisada.
    credit ? getBillingTotals(id) : null,
  ]);
  if (summaryRes.error || !summaryRes.data) {
    if (summaryRes.error) logDbError("revisión de rentabilidad", summaryRes.error);
    return (
      <div role="alert" className="border-b p-4 text-sm text-destructive">
        {summaryRes.error && isSchemaError(summaryRes.error) ? SCHEMA_MESSAGE : "No se pudo calcular la rentabilidad. Actualiza la sección para reintentar."}
      </div>
    );
  }
  const summary = summaryRes.data as Summary;
  const billing = billingRes?.data as { cost_cents: number; final_cents: number; included: number; excluded: number; uncalculated: number } | null | undefined;
  const sum = credit && billing
    ? summarizeProfit([{ reference: Number(billing.final_cents), cost: Number(billing.cost_cents), pending: 0, noPrice: Number(billing.uncalculated), partial: 0 }], Number(summary.expenses_cents))
    : summarizeProfit(summary.lists.map(totalsOf), Number(summary.expenses_cents));
  const figures: { label: string; value: string; note?: string; strong?: boolean; negative?: boolean }[] = [
    credit
      ? { label: "Valor final sin IVA", value: formatCents(sum.reference), note: billing && billing.uncalculated > 0 ? `${billing.uncalculated} líneas por revisar` : "Suma de las entregas revisadas" }
      : { label: "Precio ref. sin IVA", value: formatCents(sum.reference), note: summary.contract_cents === null ? "Proceso a crédito" : `Contrato: ${formatCents(Number(summary.contract_cents))}` },
    { label: "Costo c/IVA", value: formatCents(sum.cost), note: "Lo realmente pagado" },
    { label: "Utilidad de items", value: formatCents(sum.itemsProfit), negative: sum.itemsProfit < 0 },
    { label: "Gastos", value: formatCents(sum.expenses) },
    { label: "Utilidad del proceso", value: formatCents(sum.profit), note: `Margen ${pct(sum.marginPct)}`, strong: true, negative: sum.profit < 0 },
  ];
  return (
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
  );
}

// Mientras llega la franja del resumen: el mismo alto, para que la lista de abajo no salte.
function SummaryStripSkeleton() {
  return (
    <PageSection className="p-0">
      <dl className={cn(STATS, "sm:grid-cols-2 lg:grid-cols-5")} aria-busy>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex min-w-0 flex-col gap-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-6 w-28" />
            <Skeleton className="h-3 w-20" />
          </div>
        ))}
      </dl>
    </PageSection>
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
  const pending = rows.reduce((a, r) => a + r.uncalculated, 0);
  return (
    <PageSection className="p-0">
      {pending > 0 && <p className="px-4 pt-3 text-xs text-muted-foreground">{pending} {pending === 1 ? "línea por revisar" : "líneas por revisar"}: sin compra o sin valor final todavía.</p>}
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

export function ContractProfitPage({ params, searchParams }: { params: IdParams; searchParams: Search }) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Profit params={params} searchParams={searchParams} />
    </Suspense>
  );
}
