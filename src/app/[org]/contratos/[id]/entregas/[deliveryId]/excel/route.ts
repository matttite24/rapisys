import type { NextRequest } from "next/server";
import { exportReport, withParam } from "@/lib/report-export";

// Hoja de una entrega en Excel: sus líneas, los productos que las cubrieron y el costo final. Mismo motor que el resto (report-export).
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/entregas/[deliveryId]/excel">) {
  const { org, id, deliveryId } = await ctx.params;
  return exportReport("xlsx", "hoja-entrega", org, id, withParam(req.nextUrl.searchParams, "entrega", deliveryId));
}
