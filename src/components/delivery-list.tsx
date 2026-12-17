"use client";

import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { matchesSearch } from "@/lib/search";
import { Suspense, use, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import Link from "next/link";
import { PageFigures } from "@/components/page-shortcuts";
import { PageSection } from "@/components/page-section";
import { SearchInput } from "@/components/search-input";
import { SearchBar } from "@/components/url-search";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ConsolidatedExport } from "@/components/consolidated-export";
import { DateRangeFilter } from "@/components/date-range-filter";
import { NavPending, PendingBody } from "@/components/filter-pending";
import { formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { CHIP } from "@/components/filter-chip";
import { cn } from "@/lib/utils";

export type DeliveryListRow = {
  id: string; number: number; delivered_on: string; received_by: string | null;
  listName: string; lines: number; units: number; voided?: boolean;
  // Costo total con IVA, transporte y descuento (null: anulada o no disponible) y cuántas líneas no tienen costo conocido.
  costCents?: number | null; costUnknown?: number;
};
// Costo de cada entrega por id. Es un cálculo pesado: el servidor lo manda aparte (una promesa) y la lista no lo espera; las celdas
// de costo y la cifra del pie se completan cuando llega.
export type DeliveryCosts = Record<string, { cost_cents: number; unknown: number }>;
const deliveryCode = (n: number) => `ENT-${String(n).padStart(3, "0")}`;

// Costo de una fila: del mapa que llegó aparte o, sin él, el que trae la fila.
function costOf(row: DeliveryListRow, map?: DeliveryCosts) {
  if (!map) return { cents: row.costCents ?? null, unknown: row.costUnknown ?? 0 };
  const c = map[row.id];
  return c ? { cents: Number(c.cost_cents), unknown: Number(c.unknown) } : { cents: null, unknown: 0 };
}

function CostText({ cents, unknown }: { cents: number | null; unknown: number }) {
  if (cents == null) return <>—</>;
  return (
    <span title={unknown ? `${unknown} ${unknown === 1 ? "línea sin costo conocido no suma" : "líneas sin costo conocido no suman"}` : "Con IVA, transporte y descuento"}>
      {formatCents(cents)}{unknown ? <span className="text-destructive"> *</span> : null}
    </span>
  );
}

function CostCell({ row, costs }: { row: DeliveryListRow; costs?: Promise<DeliveryCosts> }) {
  if (!costs) return <CostText {...costOf(row)} />;
  return (
    <Suspense fallback={<Skeleton className="ml-auto h-4 w-16" aria-label="Calculando costo" />}>
      <ResolvedCost row={row} costs={costs} />
    </Suspense>
  );
}
function ResolvedCost({ row, costs }: { row: DeliveryListRow; costs: Promise<DeliveryCosts> }) {
  return <CostText {...costOf(row, use(costs))} />;
}

// Cifras del pie: número de entregas y la suma del costo de las que se ven (las anuladas no cuentan).
function Figures({ count, shown, costs }: { count: { label: string; value: string }; shown: DeliveryListRow[]; costs?: Promise<DeliveryCosts> }) {
  if (!costs) return <FigureList count={count} shown={shown} />;
  return (
    <Suspense fallback={<PageFigures figures={[count, { label: "Costo total", value: "…" }]} />}>
      <ResolvedFigures count={count} shown={shown} costs={costs} />
    </Suspense>
  );
}
function ResolvedFigures({ count, shown, costs }: { count: { label: string; value: string }; shown: DeliveryListRow[]; costs: Promise<DeliveryCosts> }) {
  return <FigureList count={count} shown={shown} map={use(costs)} />;
}
function FigureList({ count, shown, map }: { count: { label: string; value: string }; shown: DeliveryListRow[]; map?: DeliveryCosts }) {
  const totalCost = shown.reduce((sum, d) => sum + (costOf(d, map).cents ?? 0), 0);
  const unknownLines = shown.reduce((sum, d) => sum + costOf(d, map).unknown, 0);
  return (
    <PageFigures figures={[
      count,
      // Las líneas sin costo conocido no suman.
      { label: "Costo total", value: formatCents(totalCost), ...(unknownLines > 0 ? { tone: "warn" as const, note: `${unknownLines} ${unknownLines === 1 ? "línea sin costo" : "líneas sin costo"}` } : {}) },
    ]} />
  );
}
type Status = "all" | "delivered" | "voided";
const STATUS_LABEL: Record<Status, string> = { all: "Todas", delivered: "Entregadas", voided: "Anuladas" };
const STATUS_DOT: Partial<Record<Status, string>> = { delivered: "bg-state-delivered", voided: "bg-muted-foreground/50" };

export function DeliveryList({ org, contractId: id, rows, costs, from = "", to = "" }: { org: string; contractId: string; rows: DeliveryListRow[]; costs?: Promise<DeliveryCosts>; from?: string; to?: string }) {
  const [query, setQuery] = useState("");
  // Estado: todas, solo las entregadas (vigentes) o solo las anuladas.
  const [status, setStatus] = useState<Status>("all");
  // Entregas elegidas para exportar (sin ninguna, se exportan todas las del filtro).
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const counts: Record<Status, number> = { all: rows.length, delivered: rows.filter((r) => !r.voided).length, voided: rows.filter((r) => r.voided).length };
  const deliveries = rows.filter((row) => {
    if (status === "delivered" && row.voided) return false;
    if (status === "voided" && !row.voided) return false;
    return matchesSearch([deliveryCode(row.number), row.voided ? "anulada" : "entregada", row.number, row.delivered_on, formatIso(row.delivered_on), row.listName, row.received_by], query);
  });
  const filtered = Boolean(from || to);
  // Solo cuentan las que siguen en la lista (el rango o la búsqueda pudieron quitar alguna) y las vigentes: las anuladas no se exportan.
  const exportable = rows.filter((r) => !r.voided);
  const chosen = exportable.filter((r) => picked.has(r.id)).map((r) => r.id);
  const shown = deliveries.filter((d) => !d.voided);
  const allShown = shown.length > 0 && shown.every((d) => picked.has(d.id));
  const toggle = (id: string) => setPicked((cur) => {
    const next = new Set(cur);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const toggleShown = () => setPicked((cur) => {
    const next = new Set(cur);
    for (const d of shown) {
      if (allShown) next.delete(d.id);
      else next.add(d.id);
    }
    return next;
  });
  return (
    <NavPending>
    <PageSection className="p-0">
      {rows.length > 0 && <ConsolidatedExport primary href={`/${org}/contratos/${id}/revision/consolidado/excel`} pdfHref={`/${org}/contratos/${id}/reportes/cobro-entregas/pdf`} from={from} to={to} ids={chosen} />}
      <Figures
        count={{ label: rows.length === 1 ? "Entrega" : "Entregas", value: query.trim() ? `${deliveries.length} de ${rows.length}` : String(rows.length) }}
        shown={shown}
        costs={costs}
      />
      <SearchBar inline className="static z-auto">
        <SearchInput label="Buscar entregas" placeholder="Buscar por entrega, estado, fecha, lista o quién recibe" value={query} onChange={setQuery} />
      </SearchBar>
      {/* Una sola fila de filtros: el estado en chips (como en Abastecimiento) y, a su lado, las fechas (este mes, mes anterior, año
          o un rango propio; el Excel exportado respeta el mismo rango). */}
      <div className="flex items-center gap-2 overflow-x-auto border-b px-4 py-2 [scrollbar-width:none]">
        <div role="group" aria-label="Filtrar por estado" className="flex shrink-0 items-center gap-2">
          {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={status === s}
              onClick={() => setStatus(s === "all" || status !== s ? s : "all")}
              className={cn(CHIP(status === s), counts[s] === 0 && status !== s && "opacity-60")}
            >
              {STATUS_DOT[s] && <span aria-hidden className={cn("size-2 rounded-full", STATUS_DOT[s])} />}
              {STATUS_LABEL[s]}
              <span className="num text-xs opacity-70">{counts[s]}</span>
            </button>
          ))}
        </div>
        {/* Las fechas, a la derecha; si no cabe todo, la fila se desliza. */}
        <div className="ml-auto shrink-0">
          <DateRangeFilter from={from} to={to} />
        </div>
      </div>
        <div>
          <Table>
            <TableHeader className="top-12">
              <TableRow>
                <TableHead className="w-10 pr-0">
                  <input type="checkbox" className="size-4 align-middle" checked={allShown} onChange={toggleShown} disabled={shown.length === 0} aria-label="Elegir todas las entregas de la lista para exportar" />
                </TableHead>
                <TableHead>Entrega</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead>Lista</TableHead>
                <TableHead className="text-right">Líneas</TableHead>
                <TableHead className="text-right">Unidades</TableHead>
                <TableHead className="text-right">Costo total</TableHead>
                <TableHead>Recibe</TableHead>
              </TableRow>
            </TableHeader>
            <PendingBody cols={9} empty={(rows.length === 0 && filtered ? (
          <p role="status" className="p-6 text-sm text-muted-foreground">No hay entregas en estas fechas. Cambia el rango o quítalo para ver todas.</p>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-start gap-4 p-6">
          <p className="max-w-xl text-muted-foreground">
            Aún no hay entregas. Se generan desde Abastecimiento, con las líneas que ya tienen stock.
          </p>
          <Link href={`/${org}/contratos/${id}/abastecimiento`} className={buttonVariants({ variant: "outline" })}>
            Ir a Abastecimiento
          </Link>
        </div>
        ) : deliveries.length === 0 ? (
          <p role="status" className="p-6 text-sm text-muted-foreground">
          {status === "all" ? "Ninguna entrega coincide con la búsqueda." : query.trim() ? "Ninguna entrega coincide con la búsqueda y el estado elegidos." : status === "voided" ? "No hay entregas anuladas." : "No hay entregas vigentes."}
        </p>
        ) : undefined)}>
              {deliveries.map((d) => (
                <TableRow key={d.id} className={`border-b last:border-b-0 hover:bg-accent/60 ${d.voided ? "text-muted-foreground line-through decoration-muted-foreground/40" : ""}`}>
                  <TableCell className="w-10 pr-0">
                    {!d.voided && (
                      <input type="checkbox" className="size-4 align-middle" checked={picked.has(d.id)} onChange={() => toggle(d.id)} aria-label={`Elegir ${deliveryCode(d.number)} para exportar`} />
                    )}
                  </TableCell>
                  <TableCell className="p-0">
                    <Link
                      href={`/${org}/contratos/${id}/entregas/${d.id}`}
                      className="block px-4 py-3 font-mono font-medium underline-offset-4 hover:underline"
                    >
                      {deliveryCode(d.number)}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge variant={d.voided ? "destructive" : "solid-stock"}>{d.voided ? "Anulada" : "Entregada"}</Badge>
                  </TableCell>
                  <TableCell className="num whitespace-nowrap">{formatIso(d.delivered_on)}</TableCell>
                  <TableCell>{d.listName}</TableCell>
                  <TableCell className="num text-right">{d.lines}</TableCell>
                  <TableCell className="num text-right">{d.units}</TableCell>
                  <TableCell className="num whitespace-nowrap text-right">
                    <CostCell row={d} costs={costs} />
                  </TableCell>
                  <TableCell>{d.received_by ?? "—"}</TableCell>
                </TableRow>
              ))}
            </PendingBody>
          </Table>
        </div>
    </PageSection>
    </NavPending>
  );
}
