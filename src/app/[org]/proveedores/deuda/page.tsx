import { SupplierDebtPage } from "@/components/supplier-debt-page";

export default function Page({ params }: { params: Promise<{ org: string }> }) {
  return <SupplierDebtPage params={params} />;
}
