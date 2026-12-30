import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { LegacyProcesses } from "@/components/legacy-processes";
import { PageLoading } from "@/components/page-loading";
import { getLegacyProcesses } from "@/lib/legacy-actions";
import { getMyRole, getOrgId } from "@/lib/orgs";

type Params = PageProps<"/[org]/ajustes/procesos-anteriores">["params"];

async function Legacy({ params }: { params: Params }) {
  await connection();
  const { org } = await params;
  const orgId = await getOrgId(org);
  if (!orgId) notFound();
  const [list, role] = await Promise.all([getLegacyProcesses(org), getMyRole(orgId)]);
  if (!list.rows) return <p role="alert" className="p-6 text-sm text-destructive">{list.error}</p>;
  return <LegacyProcesses org={org} rows={list.rows} canEdit={role === "admin" || role === "operator"} />;
}

export default function Page({ params }: { params: Params }) {
  return (
    <>
      <h1 className="sr-only">Procesos anteriores</h1>
      <Suspense fallback={<PageLoading />}>
        <Legacy params={params} />
      </Suspense>
    </>
  );
}
