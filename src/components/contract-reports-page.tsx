import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { ContractReports, type ReportDelivery } from "@/components/contract-reports";
import { PageLoading } from "@/components/page-loading";
import { PageSection } from "@/components/page-section";
import { getContract } from "@/lib/contract-data";
import { logDbError } from "@/lib/db-error";
import { createClient } from "@/lib/supabase/server";

type IdParams = Promise<{ org: string; id: string }>;

async function Reports({ params }: { params: IdParams }) {
  await connection();
  const { org, id } = await params;
  const supabase = await createClient();
  const [found, deliveries] = await Promise.all([
    getContract(org, id),
    // Solo las vigentes: las anuladas no tienen líneas que reportar.
    supabase.from("deliveries").select("id, number, delivered_on").eq("contract_id", id).is("voided_at", null).order("number", { ascending: false }).limit(500),
  ]);
  if (!found) notFound();
  if (deliveries.error) logDbError("reportes: entregas", deliveries.error);
  const list: ReportDelivery[] = ((deliveries.data ?? []) as { id: string; number: number; delivered_on: string }[])
    .map((d) => ({ id: d.id, number: Number(d.number), date: d.delivered_on }));
  return (
    <PageSection className="p-0">
      <ContractReports base={`/${org}/contratos/${id}`} deliveries={list} />
    </PageSection>
  );
}

export function ContractReportsPage({ params }: { params: IdParams }) {
  return (
    <>
      <h1 className="sr-only">Reportes</h1>
      <Suspense fallback={<PageLoading />}>
        <Reports params={params} />
      </Suspense>
    </>
  );
}
