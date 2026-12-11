import Link from "next/link";
import { applySearchColumn } from "@/lib/search";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { PageFigures } from "@/components/page-shortcuts";
import { ListFallback } from "@/components/list-fallback";
import { PageSection } from "@/components/page-section";
import { NavPending, PendingBody } from "@/components/filter-pending";
import { Pager } from "@/components/pager";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { getOrgId } from "@/lib/orgs";
import { pageRange, readPage } from "@/lib/pagination";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

type Params = Promise<{ org: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;
type One<T> = T | T[] | null;
const first = <T,>(v: One<T>) => (Array.isArray(v) ? v[0] : v) ?? null;

// Servicios que llegaron con las facturas (torno, reparaciones, tapizado…): no son inventario. Cada uno se agota al asignarlo a una
// línea de una lista; aquí se ve de qué proveedor es, cuánto queda y en qué línea se usó.
async function List({ params, searchParams }: { params: Params; searchParams: Search }) {
  await connection();
  const { org } = await params;
  const sp = await searchParams;
  const page = readPage(sp);
  const q = cleanSearch((Array.isArray(sp.q) ? sp.q[0] : sp.q) ?? "").slice(0, 100);
  const orgId = await getOrgId(org);
  if (!orgId) notFound();

  const supabase = await createClient();
  let query = supabase
    .from("stock_lots")
    .select("id, note, unit_cost_cents, received_qty, remaining_qty, created_at, items!inner(name, is_service), suppliers(name)", { count: "exact" })
    .eq("organization_id", orgId)
    .eq("items.is_service", true)
    .order("created_at", { ascending: false })
    .order("id")
    .range(...pageRange(page));
  query = applySearchColumn(query, "items.name", q);
  const { data, count, error } = await query;
  if (error) {
    logDbError("servicios: listado", error);
    return <p role="alert" className="p-6 text-sm text-destructive">{isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar los servicios."}</p>;
  }
  type R = { id: string; note: string | null; unit_cost_cents: number | null; received_qty: number; remaining_qty: number; items: One<{ name: string }>; suppliers: One<{ name: string }> };
  const rows = (data ?? []) as unknown as R[];

  // Dónde se usó cada servicio: las líneas de lista a las que se asignó.
  type Use = { lot_id: string; quantity: number; contract_items: One<{ description: string; contract_id: string; contracts: One<{ code: string; name: string }> }> };
  const { data: usedRows } = rows.length
    ? await supabase.from("supply_sources").select("lot_id, quantity, contract_items(description, contract_id, contracts(code, name))").in("lot_id", rows.map((r) => r.id))
    : { data: [] };
  const uses = new Map<string, Use[]>();
  for (const u of (usedRows ?? []) as unknown as Use[]) uses.set(u.lot_id, [...(uses.get(u.lot_id) ?? []), u]);
  const total = count ?? 0;

  return (
    <>
      <PageFigures figures={[{ label: total === 1 ? "Servicio" : "Servicios", value: String(total), ...(q ? { note: "Resultados de búsqueda" } : {}) }]} />
      <NavPending>
      <SearchBar>
        <UrlSearch q={q} label="Buscar servicios" placeholder="Buscar por nombre del servicio" />
      </SearchBar>
      <PageSection className="p-0">
                  <div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Servicio</TableHead>
                  <TableHead>Proveedor</TableHead>
                  <TableHead>Factura</TableHead>
                  <TableHead className="text-right">Cantidad</TableHead>
                  <TableHead className="text-right">Disponible</TableHead>
                  <TableHead className="text-right">Costo s/IVA</TableHead>
                  <TableHead>Usado en (proceso · línea)</TableHead>
                </TableRow>
              </TableHeader>
              <PendingBody cols={7} empty={rows.length === 0 ? (<>
          <EmptyState fill image={q ? NO_RESULTS_IMAGE : "File Cabinet "}>
            {q ? "Ningún servicio coincide con la búsqueda." : "Todavía no hay servicios. Marca una línea de la factura como servicio al cargar una compra."}
          </EmptyState>
</>) : undefined}>
                {rows.map((r) => {
                  const used = uses.get(r.id) ?? [];
                  const left = Number(r.remaining_qty);
                  return (
                    <TableRow key={r.id} className="border-b last:border-b-0 hover:bg-accent/60">
                      <TableCell className="font-medium">{first(r.items)?.name ?? "—"}</TableCell>
                      <TableCell>{first(r.suppliers)?.name ?? "—"}</TableCell>
                      <TableCell className="num">{(r.note ?? "").replace(/^Factura /, "").replace(/ \(recepción anulada\)$/, "") || "—"}</TableCell>
                      <TableCell className="num text-right">{Number(r.received_qty)}</TableCell>
                      <TableCell className="num text-right font-medium">{left === 0 ? "Agotado" : left}</TableCell>
                      <TableCell className="num text-right">{r.unit_cost_cents === null ? "—" : formatCents(Number(r.unit_cost_cents))}</TableCell>
                      <TableCell className="max-w-72">
                        {used.length === 0 ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <ul className="flex flex-col gap-0.5">
                            {used.map((u, i) => {
                              const line = first(u.contract_items);
                              const process = first(line?.contracts ?? null);
                              const detail = `${Number(u.quantity)} × ${line?.description ?? "línea del proceso"}`;
                              const title = `${process ? `${process.code} · ${process.name} — ` : ""}${detail}`;
                              return (
                                <li key={i} className="flex min-w-0 flex-col" title={title}>
                                  {line && process ? (
                                    <Link href={`/${org}/contratos/${line.contract_id}/abastecimiento`} className="truncate font-medium underline-offset-4 hover:underline">
                                      <span className="num">{process.code}</span> · {process.name}
                                    </Link>
                                  ) : null}
                                  <span className="truncate text-xs text-muted-foreground">{detail}</span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </PendingBody>
            </Table>
          </div>
        <Pager basePath={`/${org}/bodega/servicios`} page={page} total={total} params={q ? { q } : {}} />
      </PageSection>
      </NavPending>
    </>
  );
}

export function ServiceListPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <>
      <h1 className="sr-only">Servicios</h1>
      {/* Mientras carga, la búsqueda y la cabecera de la tabla ya están en su sitio: solo las filas van en esqueleto. */}
      <Suspense fallback={<ListFallback columns={["Servicio", "Proveedor", "Factura", { title: "Cantidad", right: true }, { title: "Disponible", right: true }, { title: "Costo s/IVA", right: true }, "Usado en (proceso · línea)"]} search={{ label: "Buscar servicios", placeholder: "Buscar por nombre del servicio" }} />}>
        <List params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
