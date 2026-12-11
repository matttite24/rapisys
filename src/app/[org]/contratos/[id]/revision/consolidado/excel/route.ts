import type { NextRequest } from "next/server";
import { buildConsolidatedWorkbook } from "@/lib/billing-excel";
import { getContract } from "@/lib/contract-data";
import { contractRef, xlsxResponse } from "@/lib/report-http";
import { loadConsolidated } from "@/lib/report-loaders";
import { createClient } from "@/lib/supabase/server";

// Descarga el reporte de cobro consolidado: todas las entregas vigentes (sin anuladas), hojas «Resumen» y «Detalle».
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/revision/consolidado/excel">) {
  const { org, id } = await ctx.params;
  const supabase = await createClient();
  // La sesión y el proceso no dependen uno del otro: se piden a la vez.
  const [{ data: auth }, found] = await Promise.all([supabase.auth.getClaims(), getContract(org, id)]);
  if (!auth?.claims) return new Response("No autorizado", { status: 401 });
  if (!found) return new Response("No encontramos el proceso", { status: 404 });
  const input = await loadConsolidated(supabase, contractRef(id, found.c), req.nextUrl.searchParams);
  if (!input) return new Response("No se pudo preparar el reporte", { status: 500 });
  return xlsxResponse(await buildConsolidatedWorkbook(input), `reporte-de-entregas-consolidado-${input.contract.code}`);
}
