import { ContractReportsPage } from "@/components/contract-reports-page";

export default function Page({ params }: PageProps<"/[org]/contratos/[id]/reportes">) {
  return <ContractReportsPage params={params} />;
}
