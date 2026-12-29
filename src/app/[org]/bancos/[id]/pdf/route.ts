import type { NextRequest } from "next/server";
import { loadBankReport } from "@/lib/bank-report";
import { formatIso, todayEcuador } from "@/lib/dates";
import { getOrgId } from "@/lib/orgs";
import { applyDocView, reason } from "@/lib/report-export";
import { pdfResponse } from "@/lib/report-http";
import { buildReportPdf } from "@/lib/report-pdf";
import { createClient } from "@/lib/supabase/server";

// El reporte de la cuenta en PDF: el mismo documento que su Excel, por el motor único de reportes.
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/bancos/[id]/pdf">) {
  const { org, id } = await ctx.params;
  try {
    const [report, orgId] = await Promise.all([loadBankReport(id, req.nextUrl.searchParams), getOrgId(org)]);
    if (report instanceof Response) return report;
    const supabase = await createClient();
    const { data } = orgId ? await supabase.from("organizations").select("name").eq("id", orgId).maybeSingle() : { data: null };
    const file = await buildReportPdf(applyDocView(report.doc, req.nextUrl.searchParams), (data?.name as string | undefined) ?? "", formatIso(todayEcuador()));
    return pdfResponse(file, `cuenta-${report.accountNumber}-${todayEcuador()}`);
  } catch (e) {
    console.error("reporte de cuenta (pdf):", e);
    return new Response(`No se pudo generar el PDF${reason(e)}`, { status: 500 });
  }
}
