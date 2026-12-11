import type { NextRequest } from "next/server";
import { buildItemsWorkbook } from "@/lib/billing-excel";
import { getContract } from "@/lib/contract-data";
import { contractRef, xlsxResponse } from "@/lib/report-http";
import { loadItems } from "@/lib/report-loaders";
import { createClient } from "@/lib/supabase/server";

// Descarga el consolidado de items (fecha, entrega, item, activo y costo) de todas las entregas vigentes.
export async function GET(_req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/revision/items/excel">) {
  const { org, id } = await ctx.params;
  const supabase = await createClient();
  const [{ data: auth }, found] = await Promise.all([supabase.auth.getClaims(), getContract(org, id)]);
  if (!auth?.claims) return new Response("No autorizado", { status: 401 });
  if (!found) return new Response("No encontramos el proceso", { status: 404 });
  const input = await loadItems(supabase, contractRef(id, found.c));
  if (!input) return new Response("No se pudo preparar el reporte", { status: 500 });
  return xlsxResponse(await buildItemsWorkbook(input), `consolidado-de-items-${input.contract.code}`);
}
