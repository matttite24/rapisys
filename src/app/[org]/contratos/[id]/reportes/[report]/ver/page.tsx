import { ReportGridPage } from "@/components/report-grid-page";

export default function Page({ params, searchParams }: PageProps<"/[org]/contratos/[id]/reportes/[report]/ver">) {
  return <ReportGridPage params={params} searchParams={searchParams} />;
}
