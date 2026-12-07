import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { ActivityList } from "@/components/activity-list";
import { PageLoading } from "@/components/page-loading";
import { PageSection } from "@/components/page-section";
import { PageFigures } from "@/components/page-shortcuts";
import { Pager } from "@/components/pager";
import { ACTIVITY_PAGE_SIZE, loadActivity } from "@/lib/activity";
import { getContract } from "@/lib/contract-data";
import { pageCount, readPage } from "@/lib/pagination";

type IdParams = Promise<{ org: string; id: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

async function History({ params, searchParams }: { params: IdParams; searchParams: Search }) {
  await connection();
  const [{ org, id }, sp] = await Promise.all([params, searchParams]);
  const found = await getContract(org, id);
  if (!found) notFound();
  const requested = readPage(sp);
  let res = await loadActivity(found.orgId, "process", id, requested);
  // Si la página pedida ya no existe, se muestra la última.
  const last = pageCount(res.total, ACTIVITY_PAGE_SIZE);
  const page = Math.min(requested, last);
  if (page !== requested) res = await loadActivity(found.orgId, "process", id, page);
  if (res.error) return <p role="alert" className="p-6 text-sm text-destructive">No se pudo cargar el historial.</p>;

  return (
    <>
      <PageFigures figures={[{ label: "", value: String(res.total), note: res.total === 1 ? "cambio" : "cambios" }]} />
      <PageSection className="p-0">
        <ActivityList rows={res.rows} empty="Todavía no hay cambios registrados en este proceso." />
        <Pager basePath={`/${org}/contratos/${id}/historial`} page={page} total={res.total} size={ACTIVITY_PAGE_SIZE} />
      </PageSection>
    </>
  );
}

export function ContractHistoryPage({ params, searchParams }: { params: IdParams; searchParams: Search }) {
  return (
    <>
      <h1 className="sr-only">Historial</h1>
      <Suspense fallback={<PageLoading />}>
        <History params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
