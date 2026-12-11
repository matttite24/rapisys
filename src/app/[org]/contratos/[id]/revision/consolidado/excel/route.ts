import type { NextRequest } from "next/server";
import { exportReport } from "@/lib/report-export";

// Reporte de cobro consolidado (todas las entregas vigentes): hojas «Resumen» y «Detalle». Mismo motor que el resto (report-export).
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/revision/consolidado/excel">) {
  const { org, id } = await ctx.params;
  return exportReport("xlsx", "cobro-entregas", org, id, req.nextUrl.searchParams);
}
