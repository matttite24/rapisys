import type { NextRequest } from "next/server";
import { exportReport } from "@/lib/report-export";

// Cualquier reporte del proceso como PDF de verdad (archivo que se descarga), desde el mismo documento que su Excel (ver report-export).
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/reportes/[report]/pdf">) {
  const { org, id, report } = await ctx.params;
  return exportReport("pdf", report, org, id, req.nextUrl.searchParams);
}
