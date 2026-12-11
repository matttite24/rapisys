import type { NextRequest } from "next/server";
import { exportReport, withParam } from "@/lib/report-export";

// Reporte de cobro de una entrega en Excel (?cols= elige columnas). Mismo motor que el resto (report-export).
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/revision/entrega/[deliveryId]/excel">) {
  const { org, id, deliveryId } = await ctx.params;
  return exportReport("xlsx", "cobro-entrega", org, id, withParam(req.nextUrl.searchParams, "entrega", deliveryId));
}
