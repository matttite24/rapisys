import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { CreditNoteAction } from "@/components/credit-note-wizard";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { PageFigures } from "@/components/page-shortcuts";
import { PageLoading } from "@/components/page-loading";
import { PageSection } from "@/components/page-section";
import { Pager } from "@/components/pager";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { creditNoteRemaining } from "@/lib/credit-notes";
import { formatIso } from "@/lib/dates";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { getMyRole, getOrgId } from "@/lib/orgs";
import { pageRange, readPage } from "@/lib/pagination";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

type Params = Promise<{ org: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;
type One<T> = T | T[] | null;
const first = <T,>(v: One<T>) => (Array.isArray(v) ? v[0] : v) ?? null;

// Todas las notas de crédito de los proveedores, con lo usado y el saldo de cada una.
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
    .from("supplier_credit_notes")
    .select("id, supplier_id, number, issued_on, amount_cents, notes, suppliers(name), purchases(number)", { count: "exact" })
    .eq("organization_id", orgId)
    .order("issued_on", { ascending: false })
    .order("id")
    .range(...pageRange(page));
  if (q) query = query.ilike("number", `%${q}%`);
  const [{ data, count, error }, role] = await Promise.all([query, getMyRole(orgId)]);
  if (error) {
    logDbError("notas de crédito: listado", error);
    return <p role="alert" className="p-6 text-sm text-destructive">{isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar las notas de crédito."}</p>;
  }
  type R = { id: string; supplier_id: string; number: string; issued_on: string; amount_cents: number; notes: string; suppliers: One<{ name: string }>; purchases: One<{ number: string }> };
  const rows = (data ?? []) as unknown as R[];
  const { data: usedRows } = rows.length ? await supabase.from("purchase_payments").select("credit_note_id, amount_cents").in("credit_note_id", rows.map((r) => r.id)) : { data: [] };
  const used = new Map<string, number>();
  for (const u of (usedRows ?? []) as { credit_note_id: string; amount_cents: number }[]) used.set(u.credit_note_id, (used.get(u.credit_note_id) ?? 0) + Number(u.amount_cents));
  const total = count ?? 0;
  const canManage = role === "admin" || role === "operator";

  return (
    <>
      {canManage && <CreditNoteAction org={org} primary />}
      <PageFigures figures={[{ label: total === 1 ? "Nota de crédito" : "Notas de crédito", value: String(total), ...(q ? { note: "Resultados de búsqueda" } : {}) }]} />
      <SearchBar>
        <UrlSearch q={q} label="Buscar notas de crédito" placeholder="Buscar por número de nota" />
      </SearchBar>
      <PageSection className="p-0">
        {rows.length === 0 ? (
          <EmptyState fill image={q ? NO_RESULTS_IMAGE : "File Cabinet "}>
            {q ? "Ninguna nota de crédito coincide con la búsqueda." : "Todavía no hay notas de crédito. Registra la primera con el botón de arriba."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>N.º</TableHead>
                  <TableHead>Proveedor</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Factura de origen</TableHead>
                  <TableHead className="text-right">Monto</TableHead>
                  <TableHead className="text-right">Usado</TableHead>
                  <TableHead className="text-right">Saldo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const u = used.get(r.id) ?? 0;
                  const left = creditNoteRemaining(Number(r.amount_cents), u);
                  return (
                    <TableRow key={r.id} className="border-b last:border-b-0 hover:bg-accent/60">
                      <TableCell className="num font-medium">{r.number}</TableCell>
                      <TableCell className="p-0">
                        <Link href={`/${org}/proveedores/${r.supplier_id}`} className="block px-4 py-3 underline-offset-4 hover:underline">{first(r.suppliers)?.name ?? "—"}</Link>
                      </TableCell>
                      <TableCell className="num">{formatIso(r.issued_on)}</TableCell>
                      <TableCell className="num">{first(r.purchases)?.number ?? "—"}</TableCell>
                      <TableCell className="num text-right">{formatCents(Number(r.amount_cents))}</TableCell>
                      <TableCell className="num text-right">{formatCents(u)}</TableCell>
                      <TableCell className="num text-right font-medium">{left === 0 ? "Usada" : formatCents(left)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        <Pager basePath={`/${org}/proveedores/notas-de-credito`} page={page} total={total} params={q ? { q } : {}} />
      </PageSection>
    </>
  );
}

export function CreditNoteListPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <>
      <h1 className="sr-only">Notas de crédito</h1>
      <Suspense fallback={<PageLoading />}>
        <List params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
