import { BankEditPage } from "@/components/bank-pages";

export default function Page({ params }: PageProps<"/[org]/bancos/[id]/editar">) {
  return <BankEditPage params={params} />;
}
