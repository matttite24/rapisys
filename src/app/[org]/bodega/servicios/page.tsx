import { ServiceListPage } from "@/components/service-pages";

export default function Page({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <ServiceListPage params={params} searchParams={searchParams} />;
}
