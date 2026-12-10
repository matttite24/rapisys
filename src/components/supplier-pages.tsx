import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { HeaderAction } from "@/components/header-action";
import { PageFigures } from "@/components/page-shortcuts";
import { PageLoading } from "@/components/page-loading";
import { PageSection } from "@/components/page-section";
import { NavPending, PendingSwap } from "@/components/filter-pending";
import { TableSkeleton } from "@/components/table-skeleton";
import { Pager } from "@/components/pager";
import { SupplierImport } from "@/components/supplier-import";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { getOrgId } from "@/lib/orgs";
import { pageRange, readPage } from "@/lib/pagination";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

type Params = Promise<{ org: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

type Row = { id: string; name: string; ruc: string | null; city: string | null; address: string | null; company_contact: string | null; seller_contact: string | null };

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
    .select("id, name, ruc, city, address, company_contact, seller_contact", { count: "exact" })
    .eq("organization_id", orgId)
    .order("name")
    .order("id")
    .range(...pageRange(page));
  if (q) query = query.or(`name.ilike.%${q}%,ruc.ilike.%${q}%,city.ilike.%${q}%,address.ilike.%${q}%,company_contact.ilike.%${q}%,seller_contact.ilike.%${q}%`);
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
        <UrlSearch q={q} label="Buscar proveedores" placeholder="Buscar por nombre, RUC, ciudad, dirección o contacto" />
      </SearchBar>
      <PendingSwap fallback={<PageSection className="p-0"><TableSkeleton rows={8} cols={8} /></PageSection>}>
      <PageSection className="p-0">
        {rows.length === 0 ? (
          q ? (
            <EmptyState fill image={NO_RESULTS_IMAGE}>Ningún proveedor coincide con la búsqueda.</EmptyState>
          ) : (
            <EmptyState fill image="File Cabinet " action={<Link href={newHref} className={buttonVariants({ variant: "brand" })}>Crear el primero</Link>}>
              Todavía no hay proveedores.
            </EmptyState>
          )
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Razón social</TableHead>
                  <TableHead>RUC</TableHead>
                  <TableHead>Ciudad</TableHead>
                  <TableHead>Dirección</TableHead>
                  <TableHead>Contacto de empresa</TableHead>
                  <TableHead>Contacto de vendedor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} className="border-b last:border-b-0 hover:bg-accent/60">
                    <TableCell className="p-0">
                      <Link href={`/${org}/proveedores/${r.id}`} className="block px-4 py-3 font-medium underline-offset-4 hover:underline">{r.name}</Link>
                    </TableCell>
                    <TableCell className="num">{r.ruc ?? "—"}</TableCell>
                    <TableCell>{r.city ?? "—"}</TableCell>
                    <TableCell>{r.address ?? "—"}</TableCell>
                    <TableCell>{r.company_contact ?? "—"}</TableCell>
                    <TableCell>{r.seller_contact ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pager basePath={`/${org}/proveedores`} page={page} total={total} params={q ? { q } : {}} />
      </PageSection>
      </PendingSwap>
      </NavPending>
    </>
  );
}

export function SupplierListPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <>
      <h1 className="sr-only">Proveedores</h1>
      <Suspense fallback={<PageLoading />}>
        <List params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
