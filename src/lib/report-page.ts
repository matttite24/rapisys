// Lo común a las páginas de un reporte (imprimir y ver en pantalla): el documento que pide la dirección, con la sesión del usuario.
import "server-only";
import { notFound } from "next/navigation";
import { getContract } from "@/lib/contract-data";
import { contractRef } from "@/lib/report-http";
import { REPORT_DOCS } from "@/lib/report-docs";
import { createClient } from "@/lib/supabase/server";

export type ReportPageParams = Promise<{ org: string; id: string; report: string }>;
export type ReportPageSearch = Promise<Record<string, string | string[] | undefined>>;

export async function loadReportPage(params: ReportPageParams, searchParams: ReportPageSearch) {
  const [{ org, id, report }, sp] = await Promise.all([params, searchParams]);
  const build = Object.hasOwn(REPORT_DOCS, report) ? REPORT_DOCS[report] : undefined;
  if (!build) notFound();
  const found = await getContract(org, id);
  if (!found) notFound();
  const supabase = await createClient();
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const value = Array.isArray(v) ? v[0] : v;
    if (value !== undefined) query.set(k, value);
  }
  const doc = await build({ supabase, c: contractRef(id, found.c), orgId: found.orgId, params: query });
  if (doc === "not-found") notFound();
  return { doc, query, report, contractId: id, orgId: found.orgId, supabase, back: `/${org}/contratos/${id}/reportes` };
}
