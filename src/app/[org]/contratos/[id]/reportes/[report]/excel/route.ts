import type { NextRequest } from "next/server";
import { exportReport } from "@/lib/report-export";

// Cualquier reporte del proceso en Excel, desde el mismo documento que su PDF y su página de impresión (ver report-export).
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/reportes/[report]/excel">) {
  const { org, id, report } = await ctx.params;
  return exportReport("xlsx", report, org, id, req.nextUrl.searchParams);
}
