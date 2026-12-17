import Link from "next/link";
import { applySearch } from "@/lib/search";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { HeaderAction } from "@/components/header-action";
import { PageFigures } from "@/components/page-shortcuts";
import { ListFallback } from "@/components/list-fallback";
import { PageSection } from "@/components/page-section";
import { NavPending, PendingBody } from "@/components/filter-pending";
import { Pager } from "@/components/pager";
import { SupplierImport } from "@/components/supplier-import";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { getOrgId } from "@/lib/orgs";
import { pageRange, readPage } from "@/lib/pagination";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

type Params = Promise<{ org: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

type Row = { id: string; name: string; trade_name: string | null; ruc: string | null; city: string | null; address: string | null; company_contact: string | null; seller_contact: string | null };

// Lista de proveedores: razón social, RUC, ciudad, dirección y contactos.
async function List({ params, searchParams }: { params: Params; searchParams: Search }) {
  await connection();
  const { org } = await params;
  const sp = await searchParams;
  const page = readPage(sp);
  const q = cleanSearch((Array.isArray(sp.q) ? sp.q[0] : sp.q) ?? "").slice(0, 200);
  const orgId = await getOrgId(org);
  if (!orgId) notFound();

  const supabase = await createClient();
  let query = supabase
    .from("suppliers")
    .select("id, name, trade_name, ruc, city, address, company_contact, seller_contact", { count: "exact" })
    .eq("organization_id", orgId)
    .order("name")
    .order("id")
    .range(...pageRange(page));
  query = applySearch(query, ["name", "trade_name", "ruc", "city", "address", "company_contact", "seller_contact"], q);
  const { data, count, error } = await query;
  if (error) {
    logDbError("proveedores: listado", error);
    return <p role="alert" className="p-6 text-sm text-destructive">{isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar los proveedores."}</p>;
  }
  const rows = (data ?? []) as Row[];
  const total = count ?? 0;
  const newHref = `/${org}/proveedores/nuevo`;

  return (
    <>
      <SupplierImport org={org} />
      <HeaderAction icon={Add01Icon} label="Nuevo proveedor" href={newHref} />
      <PageFigures figures={[{ label: total === 1 ? "Proveedor" : "Proveedores", value: String(total), ...(q ? { note: "Resultados de búsqueda" } : {}) }]} />
      <NavPending>
      <SearchBar>
        <UrlSearch q={q} label="Buscar proveedores" placeholder="Buscar por razón social, nombre comercial, RUC, ciudad, dirección o contacto" />
      </SearchBar>
      <PageSection className="p-0">
                  <div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Razón social</TableHead>
                  <TableHead>Nombre comercial</TableHead>
                  <TableHead>RUC</TableHead>
                  <TableHead>Ciudad</TableHead>
                  <TableHead>Dirección</TableHead>
                  <TableHead>Contacto de empresa</TableHead>
                  <TableHead>Contacto de vendedor</TableHead>
                </TableRow>
              </TableHeader>
              <PendingBody cols={7} empty={rows.length === 0 ? (<>
          q ? (
            <EmptyState fill image={NO_RESULTS_IMAGE}>Ningún proveedor coincide con la búsqueda.</EmptyState>
          ) : (
            <EmptyState fill image="File Cabinet " action={<Link href={newHref} className={buttonVariants({ variant: "brand" })}>Crear el primero</Link>}>
              Todavía no hay proveedores.
            </EmptyState>
          )
</>) : undefined}>
                {rows.map((r) => (
                  <TableRow key={r.id} className="border-b last:border-b-0 hover:bg-accent/60">
                    <TableCell className="p-0">
                      <Link href={`/${org}/proveedores/${r.id}`} className="block px-4 py-3 font-medium underline-offset-4 hover:underline">{r.name}</Link>
                    </TableCell>
                    <TableCell>{r.trade_name ?? "—"}</TableCell>
                    <TableCell className="num">{r.ruc ?? "—"}</TableCell>
                    <TableCell>{r.city ?? "—"}</TableCell>
                    <TableCell>{r.address ?? "—"}</TableCell>
                    <TableCell>{r.company_contact ?? "—"}</TableCell>
                    <TableCell>{r.seller_contact ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </PendingBody>
            </Table>
          </div>
        <Pager basePath={`/${org}/proveedores`} page={page} total={total} params={q ? { q } : {}} />
      </PageSection>
      </NavPending>
    </>
  );
}

export function SupplierListPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <>
      <h1 className="sr-only">Proveedores</h1>
      {/* Mientras carga, la búsqueda y la cabecera de la tabla ya están en su sitio: solo las filas van en esqueleto. */}
      <Suspense fallback={<ListFallback columns={["Razón social", "RUC", "Ciudad", "Dirección", "Contacto de empresa", "Contacto de vendedor"]} search={{ label: "Buscar proveedores", placeholder: "Buscar por nombre, RUC, ciudad, dirección o contacto" }} />}>
        <List params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
