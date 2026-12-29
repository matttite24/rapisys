import { Suspense } from "react";
import { connection } from "next/server";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { DateRangeFilter } from "@/components/date-range-filter";
import { NavPending } from "@/components/filter-pending";
import { HeaderAction, HeaderCrumb } from "@/components/header-action";
import { PageSection } from "@/components/page-section";
import { ReportGrid } from "@/components/report-grid";
import { loadBankReport } from "@/lib/bank-report";

type Props = { params: Promise<{ org: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Review({ params, searchParams }: Props) {
  await connection();
  const [{ org, id }, sp] = await Promise.all([params, searchParams]);
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const value = Array.isArray(v) ? v[0] : v;
    if (value !== undefined && k !== "page") query.set(k, value);
  }
  const report = await loadBankReport(id, query);
  const qs = query.toString();
  return (
    <NavPending>
      <HeaderAction icon={ArrowLeft01Icon} label="Volver" title="Volver a los movimientos" href={`/${org}/bancos/${id}${qs ? `?${qs}` : ""}`} secondary />
      <HeaderCrumb>Revisión</HeaderCrumb>
      {report instanceof Response ? (
        <p role="alert" className="p-6 text-sm text-destructive">No se pudo preparar la revisión de la cuenta. Actualiza la página para reintentar.</p>
      ) : (
        <div className="flex h-full flex-col">
          {/* Las fechas deciden qué movimientos se cargan; el resto de filtros trabaja sobre lo cargado. */}
          <div className="border-b px-4 py-2"><DateRangeFilter from={query.get("desde") ?? ""} to={query.get("hasta") ?? ""} /></div>
          <div className="min-h-0 flex-1">
            <ReportGrid doc={report.doc} report="bank-account" scope={id} exportBase={`/${org}/bancos/${id}`} query={qs} />
          </div>
        </div>
      )}
    </NavPending>
  );
}

// Los movimientos de una cuenta como tabla de trabajo: columnas, filtros, orden, grupos y vistas guardadas, exportable tal como se ve.
export function BankReviewPage(props: Props) {
  return (
    <Suspense fallback={<PageSection label="Preparando la cuenta…" />}>
      <Review {...props} />
    </Suspense>
  );
}
