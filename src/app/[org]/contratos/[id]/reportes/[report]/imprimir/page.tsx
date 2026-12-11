import { ReportPrintPage } from "@/components/report-print-page";

export default function Page({ params, searchParams }: PageProps<"/[org]/contratos/[id]/reportes/[report]/imprimir">) {
  return <ReportPrintPage params={params} searchParams={searchParams} />;
}
