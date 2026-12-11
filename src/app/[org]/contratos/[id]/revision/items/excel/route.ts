import type { NextRequest } from "next/server";
import { exportReport } from "@/lib/report-export";

// Consolidado de items (fecha, entrega, item, activo y costo) de todas las entregas vigentes. Mismo motor que el resto (report-export).
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/revision/items/excel">) {
  const { org, id } = await ctx.params;
  return exportReport("xlsx", "items-entregados", org, id, req.nextUrl.searchParams);
}
