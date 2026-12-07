import { ContractHistoryPage } from "@/components/contract-history-page";

export default function Page({ params, searchParams }: PageProps<"/[org]/contratos/[id]/historial">) {
  return <ContractHistoryPage params={params} searchParams={searchParams} />;
}
