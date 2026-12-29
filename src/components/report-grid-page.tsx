import { Suspense } from "react";
import { connection } from "next/server";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { HeaderAction, HeaderCrumb } from "@/components/header-action";
import { PageSection } from "@/components/page-section";
import { ReportGrid } from "@/components/report-grid";
import { loadReportPage, type ReportPageParams, type ReportPageSearch } from "@/lib/report-page";

type Props = { params: ReportPageParams; searchParams: ReportPageSearch };

async function GridView({ params, searchParams }: Props) {
  await connection();
  const { doc, query, report, contractId, back } = await loadReportPage(params, searchParams);
  return (
    <>
      <HeaderAction icon={ArrowLeft01Icon} label="Volver" title="Volver a Reportes" href={back} secondary />
      {doc ? (
        <>
          <HeaderCrumb>{doc.title}</HeaderCrumb>
          <ReportGrid doc={doc} report={report} scope={contractId} exportBase={`${back}/${report}`} query={query.toString()} />
        </>
      ) : (
        <p role="alert" className="p-6 text-sm text-destructive">No se pudo preparar el reporte. Actualiza la página para reintentar.</p>
      )}
    </>
  );
}

// Un reporte del proceso en pantalla, como una tabla que se filtra, ordena y agrupa (el mismo documento que su Excel y su PDF).
export function ReportGridPage(props: Props) {
  return (
    <Suspense fallback={<PageSection label="Preparando el reporte…" />}>
      <GridView {...props} />
    </Suspense>
  );
}
