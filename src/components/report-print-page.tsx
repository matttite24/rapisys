import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { AutoPrint } from "@/components/auto-print";
import { HeaderAction, HeaderCrumb } from "@/components/header-action";
import { PageSection } from "@/components/page-section";
import { PrintAction } from "@/components/print-button";
import { ReportDocument } from "@/components/report-document";
import { getContract } from "@/lib/contract-data";
import { formatIso, todayEcuador } from "@/lib/dates";
import { contractRef } from "@/lib/report-http";
import { REPORT_DOCS } from "@/lib/report-docs";
import { createClient } from "@/lib/supabase/server";

type Params = Promise<{ org: string; id: string; report: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

async function PrintView({ params, searchParams }: { params: Params; searchParams: Search }) {
  await connection();
  const [{ org, id, report }, sp] = await Promise.all([params, searchParams]);
  const build = Object.hasOwn(REPORT_DOCS, report) ? REPORT_DOCS[report] : undefined;
  if (!build) notFound();
  const found = await getContract(org, id);
  if (!found) notFound();
  const supabase = await createClient();
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const value = Array.isArray(v) ? v[0] : v;
    if (value !== undefined) query.set(k, value);
  }
  const [doc, orgRes] = await Promise.all([
    build({ supabase, c: contractRef(id, found.c), orgId: found.orgId, params: query }),
    supabase.from("organizations").select("name").eq("id", found.orgId).maybeSingle(),
  ]);
  if (doc === "not-found") notFound();
  const back = `/${org}/contratos/${id}/reportes`;
  if (!doc) {
    return (
      <>
        <HeaderAction icon={ArrowLeft01Icon} label="Volver" title="Volver a Reportes" href={back} secondary />
        <p role="alert" className="p-6 text-sm text-destructive">No se pudo preparar el reporte. Actualiza la página para reintentar.</p>
      </>
    );
  }
  return (
    <>
      <HeaderCrumb>{doc.title}</HeaderCrumb>
      <HeaderAction icon={ArrowLeft01Icon} label="Volver" title="Volver a Reportes" href={back} secondary />
      <PrintAction />
      {/* Desde los botones «PDF» la página llega con ?imprimir=1 y abre el diálogo sola. */}
      <AutoPrint enabled={query.get("imprimir") === "1"} />
      <ReportDocument doc={doc} orgName={(orgRes.data?.name as string | undefined) ?? ""} generatedOn={formatIso(todayEcuador())} />
    </>
  );
}

// Un reporte del proceso como documento para imprimir o guardar como PDF (diálogo de impresión del navegador).
export function ReportPrintPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <Suspense fallback={<PageSection label="Preparando el reporte…" />}>
      <PrintView params={params} searchParams={searchParams} />
    </Suspense>
  );
}
