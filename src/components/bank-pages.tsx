import Link from "next/link";
import { FormLoading } from "@/components/form-loading";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Add01Icon, PencilEdit01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { BankForm } from "@/components/bank-form";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { HeaderAction } from "@/components/header-action";
import { PageLoading } from "@/components/page-loading";
import { PageSection } from "@/components/page-section";
import { NavPending, PendingSwap } from "@/components/filter-pending";
import { TableSkeleton } from "@/components/table-skeleton";
import { Pager } from "@/components/pager";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { ACCOUNT_TYPES, embeddedName, type BankAccount } from "@/lib/banks";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, ok } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { getMyRole, getOrgId } from "@/lib/orgs";
import { pageRange, readPage } from "@/lib/pagination";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

type Params = Promise<{ org: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;
type IdParams = Promise<{ org: string; id: string }>;

async function List({ params, searchParams }: { params: Params; searchParams: Search }) {
  await connection();
  const { org } = await params;
  const sp = await searchParams;
  const page = readPage(sp);
  const q = cleanSearch((Array.isArray(sp.q) ? sp.q[0] : sp.q) ?? "");
  const orgId = await getOrgId(org);
  if (!orgId) notFound();

  const supabase = await createClient();
  let query = supabase
    .from("bank_accounts")
    .select("id, bank, account_type, account_number, initial_cents, manager_id, contract_managers(name)", { count: "exact" })
    .eq("organization_id", orgId)
    .order("bank")
    .order("account_number")
    .range(...pageRange(page));
  if (q) query = query.or(`bank.ilike.%${q}%,account_number.ilike.%${q}%`);
  let { data, count, error } = await query;
  // Respaldo: si la consulta con el responsable embebido falla, se piden las cuentas solas y los nombres aparte.
  if (error && !isSchemaError(error)) {
    logDbError("bancos: listado con responsable", error);
    let plain = supabase
      .from("bank_accounts")
      .select("id, bank, account_type, account_number, initial_cents, manager_id", { count: "exact" })
      .eq("organization_id", orgId)
      .order("bank")
      .order("account_number")
      .range(...pageRange(page));
    if (q) plain = plain.or(`bank.ilike.%${q}%,account_number.ilike.%${q}%`);
    const res = await plain;
    if (!res.error) {
      const ids = [...new Set(res.data.map((r) => r.manager_id).filter(Boolean))] as string[];
      const names = ids.length ? (await supabase.from("contract_managers").select("id, name").in("id", ids)).data ?? [] : [];
      const byId = new Map(names.map((n) => [n.id, n.name]));
      data = res.data.map((r) => ({ ...r, contract_managers: r.manager_id ? { name: byId.get(r.manager_id) ?? "" } : null })) as unknown as typeof data;
      count = res.count;
      error = null;
    }
  }
  if (error) {
    logDbError("bancos: listado", error);
    return <p role="alert" className="p-6 text-sm text-destructive">{isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar las cuentas."}</p>;
  }
  const rows = (data ?? []) as unknown as (BankAccount & { contract_managers: { name: string } | { name: string }[] | null })[];
  const total = count ?? 0;
  const newHref = `/${org}/bancos/nuevo`;

  return (
    <>
      <NavPending>
      <SearchBar>
        <UrlSearch q={q} label="Buscar cuentas" placeholder="Buscar por banco o número de cuenta" />
      </SearchBar>
      <PendingSwap fallback={<PageSection className="p-0"><TableSkeleton rows={8} cols={8} /></PageSection>}>
      <PageSection className="p-0">
        <HeaderAction icon={Add01Icon} label="Nueva cuenta" href={newHref} />
        {rows.length === 0 ? (
          q ? (
            <EmptyState fill image={NO_RESULTS_IMAGE}>Ninguna cuenta coincide con la búsqueda.</EmptyState>
          ) : (
            <EmptyState fill image="File Cabinet " action={<Link href={newHref} className={buttonVariants({ variant: "brand" })}>Nueva cuenta</Link>}>
              Todavía no hay cuentas bancarias.
            </EmptyState>
          )
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Banco</TableHead>
                  <TableHead>Tipo de cuenta</TableHead>
                  <TableHead>Número de cuenta</TableHead>
                  <TableHead>Dueño</TableHead>
                  <TableHead className="text-right">Saldo inicial</TableHead>
                  <TableHead className="w-px"><span className="sr-only">Acciones</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} className="border-b last:border-b-0 hover:bg-accent/60">
                    <TableCell className="p-0">
                      <Link href={`/${org}/bancos/${r.id}`} className="block px-4 py-3 font-medium underline-offset-4 hover:underline">{r.bank}</Link>
                    </TableCell>
                    <TableCell>{ACCOUNT_TYPES[r.account_type] ?? r.account_type}</TableCell>
                    <TableCell className="num">{r.account_number}</TableCell>
                    <TableCell>{embeddedName(r.contract_managers) || "—"}</TableCell>
                    <TableCell className="num text-right">{formatCents(Number(r.initial_cents))}</TableCell>
                    <TableCell className="py-1.5 text-right">
                      <Link
                        href={`/${org}/bancos/${r.id}/editar`}
                        aria-label={`Editar la cuenta ${r.bank} ${r.account_number}`}
                        className={buttonVariants({ variant: "ghost", size: "sm" })}
                      >
                        <HugeiconsIcon icon={PencilEdit01Icon} className="size-4" />
                        Editar
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pager basePath={`/${org}/bancos`} page={page} total={total} params={q ? { q } : {}} />
      </PageSection>
      </PendingSwap>
      </NavPending>
    </>
  );
}

export function BankListPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <>
      <h1 className="sr-only">Bancos</h1>
      <Suspense fallback={<PageLoading />}>
        <List params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

// Responsables de contrato para elegir el asociado a la cuenta.
async function managerOptions(orgId: string) {
  const supabase = await createClient();
  const { data } = ok("responsables", await supabase.from("contract_managers").select("id, name").eq("organization_id", orgId).order("name").limit(500));
  return (data ?? []) as { id: string; name: string }[];
}

async function NewForm({ params }: { params: Params }) {
  await connection();
  const { org } = await params;
  const orgId = await getOrgId(org);
  if (!orgId) notFound();
  return <BankForm org={org} managers={await managerOptions(orgId)} />;
}

export function BankNewPage({ params }: { params: Params }) {
  return (
    <>
      <h1 className="sr-only">Nueva cuenta</h1>
      <Suspense fallback={<FormLoading />}>
        <NewForm params={params} />
      </Suspense>
    </>
  );
}

async function EditForm({ params }: { params: IdParams }) {
  await connection();
  const { org, id } = await params;
  const orgId = await getOrgId(org);
  if (!orgId) notFound();
  const supabase = await createClient();
  const [{ data, error }, managers, role] = await Promise.all([
    supabase.from("bank_accounts").select("id, bank, account_type, account_number, initial_cents, manager_id").eq("id", id).eq("organization_id", orgId).maybeSingle(),
    managerOptions(orgId),
    getMyRole(orgId),
  ]);
  if (error) {
    logDbError("bancos: editar", error);
    return <p role="alert" className="p-6 text-sm text-destructive">{isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo cargar la cuenta."}</p>;
  }
  if (!data) notFound();
  const account = { ...(data as BankAccount), initial_cents: Number((data as BankAccount).initial_cents) };
  return <BankForm org={org} account={account} managers={managers} canDelete={role === "admin"} />;
}

export function BankEditPage({ params }: { params: IdParams }) {
  return (
    <>
      <h1 className="sr-only">Editar cuenta</h1>
      <Suspense fallback={<FormLoading />}>
        <EditForm params={params} />
      </Suspense>
    </>
  );
}
