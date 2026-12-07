import { SupplierListPage } from "@/components/supplier-pages";

export default function Page({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <SupplierListPage params={params} searchParams={searchParams} />;
}
