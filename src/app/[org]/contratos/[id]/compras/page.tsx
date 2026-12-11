import { PurchaseListPage } from "@/components/purchase-pages";

export default function Page({ params, searchParams }: PageProps<"/[org]/contratos/[id]/compras">) {
  return <PurchaseListPage params={params} searchParams={searchParams} />;
}
