import { Suspense } from "react";
import { applySearchColumn } from "@/lib/search";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { CreditNoteList } from "@/components/credit-note-list";
import { CreditNoteAction } from "@/components/credit-note-wizard";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { PageFigures } from "@/components/page-shortcuts";
import { ListFallback } from "@/components/list-fallback";
import { PageSection } from "@/components/page-section";
import { NavPending } from "@/components/filter-pending";
import { Pager } from "@/components/pager";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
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
  query = applySearchColumn(query, "number", q);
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
      <NavPending>
      <SearchBar>
        <UrlSearch q={q} label="Buscar notas de crédito" placeholder="Buscar por número de nota" />
      </SearchBar>
      <PageSection className="p-0">
          <CreditNoteList
            empty={rows.length === 0 ? (
              <EmptyState fill image={q ? NO_RESULTS_IMAGE : "File Cabinet "}>
                            {q ? "Ninguna nota de crédito coincide con la búsqueda." : "Todavía no hay notas de crédito. Registra la primera con el botón de arriba."}
                          </EmptyState>
            ) : undefined}
            org={org}
            canManage={canManage}
            notes={rows.map((r) => ({
              id: r.id, supplierId: r.supplier_id, supplierName: first(r.suppliers)?.name ?? "—", number: r.number, issuedOn: r.issued_on,
              amountCents: Number(r.amount_cents), usedCents: used.get(r.id) ?? 0, purchaseNumber: first(r.purchases)?.number ?? null, notes: r.notes,
            }))}
          />
        <Pager basePath={`/${org}/proveedores/notas-de-credito`} page={page} total={total} params={q ? { q } : {}} />
      </PageSection>
      </NavPending>
    </>
  );
}

export function CreditNoteListPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <>
      <h1 className="sr-only">Notas de crédito</h1>
      {/* Mientras carga, la búsqueda y la cabecera de la tabla ya están en su sitio: solo las filas van en esqueleto. */}
      <Suspense fallback={<ListFallback columns={["Fecha", "N.º", "Proveedor", "Factura de origen", { title: "Monto", right: true }, { title: "Usado", right: true }, { title: "Saldo", right: true }]} search={{ label: "Buscar notas de crédito", placeholder: "Buscar por número de nota" }} />}>
        <List params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
