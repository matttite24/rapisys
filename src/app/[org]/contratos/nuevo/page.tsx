import { Suspense } from "react";
import { FormLoading } from "@/components/form-loading";
import { connection } from "next/server";
import { ContractForm } from "@/components/contract-form";
import { PageSection } from "@/components/page-section";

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
      <PageSection>
        <h1 className="text-xl font-semibold tracking-tight">Nuevo proceso</h1>
      </PageSection>
      <Suspense fallback={<FormLoading />}>
        <Form params={params} />
      </Suspense>
    </>
  );
}
