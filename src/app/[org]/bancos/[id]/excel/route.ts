import type { NextRequest } from "next/server";
import { loadBankReport } from "@/lib/bank-report";
import { todayEcuador } from "@/lib/dates";
import { applyDocView, docWorkbook, reason } from "@/lib/report-export";
import { xlsxResponse } from "@/lib/report-http";
import { buildTableWorkbook } from "@/lib/table-excel";

// Descarga en Excel el reporte de la cuenta, por el motor único de reportes (el mismo documento que su PDF).
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/bancos/[id]/excel">) {
  const { id } = await ctx.params;
  try {
    const report = await loadBankReport(id, req.nextUrl.searchParams);
    if (report instanceof Response) return report;
    return xlsxResponse(await buildTableWorkbook(docWorkbook(applyDocView(report.doc, req.nextUrl.searchParams))), `cuenta-${report.accountNumber}-${todayEcuador()}`);
  } catch (e) {
    console.error("reporte de cuenta (excel):", e);
    return new Response(`No se pudo generar el Excel${reason(e)}`, { status: 500 });
  }
}
