"use client";

import Link from "next/link";

import { Add01Icon } from "@hugeicons/core-free-icons";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { HeaderAction } from "@/components/header-action";
import { PageSection } from "@/components/page-section";
import { ContractToolbar } from "@/components/contract-toolbar";
import { PageFigures, PagePagination } from "@/components/page-shortcuts";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusChip } from "@/components/status-chip";
import { addDaysIso, daysLeft, formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { PAGE_SIZE } from "@/lib/pagination";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { DIM, useSlow } from "@/components/filter-pending";
import { ListFallback } from "@/components/list-fallback";
import { SkeletonRows, TableEmptyRow } from "@/components/table-skeleton";
import { useContractFilter } from "@/components/use-contract-filter";
import { cn } from "@/lib/utils";

// Columnas del listado: las usa la tabla y su estado de carga (la cabecera es la misma, no salta al llegar los datos).
const COLUMNS = [
  { title: "Estado" }, { title: "Código" }, { title: "Proceso" }, { title: "Cliente" }, { title: "Responsable" }, { title: "Inicio" },
  { title: "Total (IVA incl.)", right: true }, { title: "Plazo" },
] as const;
const SEARCH = { label: "Buscar procesos", placeholder: "Buscar por código o nombre del proceso" };

// Primera carga del listado: búsqueda y cabecera reales, solo las filas en esqueleto.
export function ContractListFallback() {
  return <ListFallback columns={COLUMNS} search={SEARCH} />;
}
import { CONTRACT_FILTERS, type ContractListView } from "@/lib/contract-filters";

export function ContractListError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const router = useRouter();
  return <div role="alert" className="space-y-3 p-6"><p className="text-sm text-destructive">{message}</p><Button variant="outline" onClick={onRetry ?? (() => router.refresh())}>Reintentar</Button></div>;
}
export function ContractListBoard({ org, initial }: { org: string; initial: ContractListView }) {
  const router = useRouter();
  const { rows, total, page, q, filter, loading, error, retry } = useContractFilter(org, initial);
  // Una respuesta rápida solo atenúa las filas; si tarda, pasan a esqueleto (sin tocar la cabecera).
  const slow = useSlow(loading);
  const newHref = `/${org}/contratos/nuevo`;
  const basePath = "/contratos";
  const size = PAGE_SIZE;
  return (
    <PageSection className="p-0">
      <h1 className="sr-only">{CONTRACT_FILTERS[filter].title}</h1>
      <HeaderAction icon={Add01Icon} label="Nuevo proceso" href={newHref} />
      <PageFigures figures={[{ label: total === 1 ? "Proceso" : "Procesos", value: slow || error ? "—" : String(total), ...(q ? { note: "Resultados de búsqueda" } : {}) }]} />
      <ContractToolbar q={q} />
      {error ? <ContractListError message={error} onRetry={() => void retry()} /> : (
        <Table>
          <TableHeader>
            <TableRow>
              {COLUMNS.map((c) => <TableHead key={c.title} className={cn("right" in c && "text-right")}>{c.title}</TableHead>)}
            </TableRow>
          </TableHeader>
          {/* Al cambiar de filtro o página la cabecera se queda: las filas se atenúan y, si tarda, pasan a esqueleto. */}
          <TableBody aria-busy={loading || undefined} className={loading && !slow ? DIM : undefined}>
            {loading && slow ? <SkeletonRows rows={8} cols={COLUMNS.length} /> : !loading && rows.length === 0 ? (
              <TableEmptyRow cols={COLUMNS.length}>
                <EmptyState
                  fill
                  image={q ? NO_RESULTS_IMAGE : "File Cabinet "}
                  action={
                    !q && (
                      <Link href={newHref} className={buttonVariants({ variant: "brand" })}>
                        Crear proceso
                      </Link>
                    )
                  }
                >
                  {q ? "Ningún proceso coincide con la búsqueda." : CONTRACT_FILTERS[filter].empty}
                </EmptyState>
              </TableEmptyRow>
            ) : rows.map((r) => (
              <TableRow
                key={r.id}
                className="cursor-pointer"
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("a, button, input, select, textarea") || window.getSelection()?.toString()) return;
                  const href = `/${org}/contratos/${r.id}`;
                  if (event.metaKey || event.ctrlKey) {
                    window.open(href, "_blank", "noopener,noreferrer");
                  } else {
                    router.push(href);
                  }
                }}
              >
                <TableCell>
                  <StatusChip status={r.status} kind={r.kind} deliveries={r.deliveries} />
                </TableCell>
                <TableCell className="num">{r.code}</TableCell>
                <TableCell className="p-0">
                  <Link
                    href={`/${org}/contratos/${r.id}`}
                    className="block px-4 py-3 font-medium underline-offset-4 hover:underline"
                  >
                    {r.name}
                  </Link>
                </TableCell>
                <TableCell>{r.clients?.name}</TableCell>
                <TableCell>{r.contract_managers?.name}</TableCell>
                <TableCell className="num whitespace-nowrap">{formatIso(r.start_date)}</TableCell>
                <TableCell className="num text-right">{r.total_cents === null ? "—" : formatCents(r.total_cents)}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {r.term_days === null ? (
                    <span>Proceso a crédito</span>
                  ) : (
                    <Deadline start={r.start_date} term={r.term_days} status={r.status} />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <PagePagination basePath={`/${org}${basePath}`} page={page} total={slow || error ? 0 : total} size={size} params={{ ...(q ? { q } : {}), ...(filter ? { estado: filter } : {}) }} />
    </PageSection>
  );
}

// Plazo de un proceso abierto: los días que faltan para la entrega (o de atraso), no el plazo total.
// Con el proceso ya cerrado (finalizado, facturado, cobrado) el plazo ya no corre: se muestra el total.
function Deadline({ start, term, status }: { start: string; term: number; status: string }) {
  const open = status === "new" || status === "in_progress";
  const left = open ? daysLeft(start, term) : null;
  const end = addDaysIso(start, term);
  const days = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;
  return (
    <>
      {left === null ? (
        <span className="num">{days(term)}</span>
      ) : left < 0 ? (
        <span className="num font-medium text-destructive">{days(-left)} de atraso</span>
      ) : left === 0 ? (
        <span className="num font-medium">Vence hoy</span>
      ) : (
        <span className="num">{days(left)} restantes</span>
      )}
      <span className="block text-xs text-muted-foreground">
        {left === null ? `desde ${formatIso(start)}` : `entrega ${end ? formatIso(end) : "—"}`}
      </span>
    </>
  );
}
