import { Suspense } from "react";
import { connection } from "next/server";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { AutoPrint } from "@/components/auto-print";
import { HeaderAction, HeaderCrumb } from "@/components/header-action";
import { PageSection } from "@/components/page-section";
import { PrintAction } from "@/components/print-button";
import { ReportDocument } from "@/components/report-document";
import { formatIso, todayEcuador } from "@/lib/dates";
import { loadReportPage, type ReportPageParams, type ReportPageSearch } from "@/lib/report-page";

type Params = ReportPageParams;
type Search = ReportPageSearch;

async function PrintView({ params, searchParams }: { params: Params; searchParams: Search }) {
  await connection();
  const { doc, query, back, supabase, orgId } = await loadReportPage(params, searchParams);
  if (!doc) {
    return (
      <>
        <HeaderAction icon={ArrowLeft01Icon} label="Volver" title="Volver a Reportes" href={back} secondary />
        <p role="alert" className="p-6 text-sm text-destructive">No se pudo preparar el reporte. Actualiza la página para reintentar.</p>
      </>
    );
  }
  const orgRes = await supabase.from("organizations").select("name").eq("id", orgId).maybeSingle();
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
