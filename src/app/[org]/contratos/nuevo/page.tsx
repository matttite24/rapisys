import { Suspense } from "react";
import { FormLoading } from "@/components/form-loading";
import { connection } from "next/server";
import { HeaderTitle } from "@/components/header-action";
import { ContractForm } from "@/components/contract-form";

async function Form({ params }: { params: PageProps<"/[org]/contratos/nuevo">["params"] }) {
  await connection();
  const { org } = await params;

  return (
    <ContractForm org={org} />
  );
}

export default function NewContractPage({ params }: PageProps<"/[org]/contratos/nuevo">) {
  return (
    <>
      <h1 className="sr-only">Nuevo proceso</h1>
      <HeaderTitle>Nuevo proceso</HeaderTitle>
      <Suspense fallback={<FormLoading />}>
        <Form params={params} />
      </Suspense>
    </>
  );
}
