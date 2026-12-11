import type { NextRequest } from "next/server";
import { buildBillingWorkbook } from "@/lib/billing-excel";
import { getContract } from "@/lib/contract-data";
import { contractRef, xlsxResponse } from "@/lib/report-http";
import { loadDeliveryBilling } from "@/lib/report-loaders";
import { createClient } from "@/lib/supabase/server";

// Descarga el reporte de cobro de una entrega (ya revisada) en Excel: todas sus líneas, con los ajustes de margen. ?cols= elige columnas.
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/revision/entrega/[deliveryId]/excel">) {
  const { org, id, deliveryId } = await ctx.params;
  const supabase = await createClient();
  const [{ data: auth }, found] = await Promise.all([supabase.auth.getClaims(), getContract(org, id)]);
  if (!auth?.claims) return new Response("No autorizado", { status: 401 });
  if (!found) return new Response("No encontramos el proceso", { status: 404 });
  const input = await loadDeliveryBilling(supabase, contractRef(id, found.c), deliveryId, req.nextUrl.searchParams);
  if (input === "not-found") return new Response("No encontramos la entrega", { status: 404 });
  if (!input) return new Response("No se pudo preparar el reporte", { status: 500 });
  return xlsxResponse(await buildBillingWorkbook(input), `reporte-de-entrega-${input.delivery.code}-${input.contract.code}`);
}
