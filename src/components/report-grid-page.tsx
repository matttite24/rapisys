import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { DateRangeFilter } from "@/components/date-range-filter";
import { NavPending } from "@/components/filter-pending";
import { HeaderAction, HeaderCrumb } from "@/components/header-action";
import { PageSection } from "@/components/page-section";
import { ReportGrid } from "@/components/report-grid";
import { buttonVariants } from "@/components/ui/button";
import { REPORT_TEMPLATES } from "@/lib/report-templates";
import { loadReportPage, type ReportPageParams, type ReportPageSearch } from "@/lib/report-page";

type Props = { params: ReportPageParams; searchParams: ReportPageSearch };

async function GridView({ params, searchParams }: Props) {
  await connection();
  const { doc, query, report, contractId, back } = await loadReportPage(params, searchParams);
  // `back` es la pestaña Reportes del proceso: de ella cuelgan las plantillas y sus descargas.
  const template = REPORT_TEMPLATES.find((t) => t.id === report);
  const grid = doc ? (
    <ReportGrid key={report} doc={doc} report={report} scope={contractId} exportBase={`${back}/${report}`} query={query.toString()} presets={template?.presets} />
  ) : (
    <p role="alert" className="p-6 text-sm text-destructive">No se pudo preparar el reporte. Actualiza la página para reintentar.</p>
  );
  return (
    <>
      <HeaderAction icon={ArrowLeft01Icon} label="Volver" title="Volver a Reportes" href={back} secondary />
      {doc && <HeaderCrumb>{doc.title}</HeaderCrumb>}
      {!template ? grid : (
        <NavPending>
          <div className="flex h-full flex-col">
            {/* Cambiar de plantilla o de fechas vuelve a pedir los datos; las columnas y filtros trabajan sobre lo cargado. */}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2">
              <nav aria-label="Plantillas de filas" className="flex flex-wrap gap-1">
                {REPORT_TEMPLATES.map((t) => (
                  <Link key={t.id} href={`${back}/${t.id}/ver${query.size ? `?${query}` : ""}`} prefetch={false} aria-current={t.id === report ? "page" : undefined} className={buttonVariants({ variant: t.id === report ? "secondary" : "ghost", size: "sm" })}>
                    {t.title}
                  </Link>
                ))}
              </nav>
              {template.dates && (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-xs whitespace-nowrap text-muted-foreground">{template.dates}</span>
                  <DateRangeFilter from={query.get("desde") ?? ""} to={query.get("hasta") ?? ""} />
                </div>
              )}
            </div>
            <div className="min-h-0 flex-1">{grid}</div>
          </div>
        </NavPending>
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
