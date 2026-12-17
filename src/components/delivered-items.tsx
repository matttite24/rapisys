import Link from "next/link";
import { connection } from "next/server";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { PageFigures } from "@/components/page-shortcuts";
import { PageSection } from "@/components/page-section";
import { NavPending, PendingBody } from "@/components/filter-pending";
import { Pager } from "@/components/pager";
import { DateRangeFilter } from "@/components/date-range-filter";
import { ConsolidatedExport } from "@/components/consolidated-export";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { queryDate } from "@/lib/date-params";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { readPage } from "@/lib/pagination";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";
import { unitLabel } from "@/lib/units";

const SIZE = 50;
type Search = Record<string, string | string[] | undefined>;
type Row = {
  id: string; delivery_id: string; number: number; delivered_on: string; description: string; part_numbers: string | null;
  quantity: number; unit: string; received_by: string | null; list_name: string | null; assets: string[]; cost_cents: number; sources: number;
};

const code = (n: number) => `ENT-${String(Number(n)).padStart(3, "0")}`;

// Lista detallada: todas las líneas entregadas de todas las entregas vigentes, con búsqueda y rango de fechas en el servidor.
export async function DeliveredItems({ org, id, sp }: { org: string; id: string; sp: Search }) {
  await connection();
  const page = readPage(sp);
  const q = cleanSearch((Array.isArray(sp.q) ? sp.q[0] : sp.q) ?? "").slice(0, 200);
  const from = queryDate(sp.desde);
  const to = queryDate(sp.hasta);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("contract_delivered_items", {
    p_contract_id: id, p_q: q, p_from: from || null, p_to: to || null, p_offset: (page - 1) * SIZE, p_limit: SIZE,
  });
  if (error) {
    logDbError("entregas: lista completa", error);
    return <p role="alert" className="p-6 text-sm text-destructive">{isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo cargar la lista completa."}</p>;
  }
  const view = (data ?? { total: 0, units: 0, items: [] }) as { total: number; units: number; items: Row[] };
  const rows = view.items;
  const total = Number(view.total);
  const contractBase = `/${org}/contratos/${id}`;
  const base = `${contractBase}/entregas`;
  const filtered = Boolean(q || from || to);

  return (
    <NavPending>
      {/* El mismo «Exportar» que el Resumen (columnas, Excel y PDF), con el rango de fechas de esta lista. */}
      {(total > 0 || filtered) && (
        <ConsolidatedExport primary href={`${contractBase}/revision/consolidado/excel`} pdfHref={`${contractBase}/reportes/cobro-entregas/pdf`} from={from} to={to} />
      )}
      <PageFigures figures={[
        { label: total === 1 ? "Línea entregada" : "Líneas entregadas", value: String(total), ...(filtered ? { note: "Con los filtros aplicados" } : {}) },
        { label: "Unidades", value: String(Number(view.units)) },
      ]} />
      <PageSection className="p-0">
        {/* Igual que el Resumen: búsqueda en su fila y, debajo, una fila de filtros con las fechas a la derecha. */}
        <SearchBar inline className="static z-auto">
          <UrlSearch q={q} label="Buscar líneas entregadas" placeholder="Buscar por línea, n.º de parte, entrega, activo, lista, fecha o quién recibe" />
        </SearchBar>
        <div className="flex items-center gap-2 overflow-x-auto border-b px-4 py-2 [scrollbar-width:none]">
          <div className="ml-auto shrink-0">
            <DateRangeFilter from={from} to={to} />
          </div>
        </div>
        <div>
          <Table>
            <TableHeader className="top-12">
              <TableRow>
                <TableHead>Fecha</TableHead>
                <TableHead>Entrega</TableHead>
                <TableHead>Línea</TableHead>
                <TableHead className="text-right">Cantidad</TableHead>
                <TableHead>Activo</TableHead>
                <TableHead>Lista</TableHead>
                <TableHead className="text-right">Costo</TableHead>
              </TableRow>
            </TableHeader>
            <PendingBody cols={7} empty={rows.length === 0 ? (
              filtered
                ? <EmptyState fill image={NO_RESULTS_IMAGE}>Ninguna línea entregada coincide con los filtros.</EmptyState>
                : <EmptyState fill image="File Cabinet ">Todavía no hay líneas entregadas.</EmptyState>
            ) : undefined}>
              {rows.map((r) => (
                <TableRow key={r.id} className="relative hover:bg-accent/40">
                  <TableCell className="num whitespace-nowrap">{formatIso(r.delivered_on)}</TableCell>
                  <TableCell>
                    <Link href={`${base}/${r.delivery_id}`} className="font-mono underline-offset-4 after:absolute after:inset-0 hover:underline" title="Abrir esta entrega">
                      {code(r.number)}
                    </Link>
                  </TableCell>
                  <TableCell className="min-w-56 whitespace-normal">
                    {r.description}
                    {r.part_numbers && <p className="font-mono text-xs text-muted-foreground">{r.part_numbers}</p>}
                  </TableCell>
                  <TableCell className="num whitespace-nowrap text-right">{Number(r.quantity)} {unitLabel(r.unit)}</TableCell>
                  <TableCell className="whitespace-normal">{r.assets.length ? r.assets.join(", ") : <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="whitespace-normal">{r.list_name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="num whitespace-nowrap text-right">{Number(r.sources) > 0 ? formatCents(Number(r.cost_cents)) : "—"}</TableCell>
                </TableRow>
              ))}
            </PendingBody>
          </Table>
        </div>
        <Pager basePath={base} page={page} total={total} size={SIZE} params={{ vista: "completa", ...(q ? { q } : {}), ...(from ? { desde: from } : {}), ...(to ? { hasta: to } : {}) }} />
      </PageSection>
    </NavPending>
  );
}
