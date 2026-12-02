import { BankMovementsPage } from "@/components/bank-movements";

export default function Page({ params, searchParams }: PageProps<"/[org]/bancos/[id]">) {
  return <BankMovementsPage params={params} searchParams={searchParams} />;
}
