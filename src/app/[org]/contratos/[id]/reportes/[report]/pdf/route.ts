import type { NextRequest } from "next/server";
import { getContract } from "@/lib/contract-data";
import { formatIso, todayEcuador } from "@/lib/dates";
import { contractRef, pdfResponse } from "@/lib/report-http";
import { REPORT_DOCS } from "@/lib/report-docs";
import { buildReportPdf } from "@/lib/report-pdf";
import { createClient } from "@/lib/supabase/server";

// Cualquier reporte del proceso como PDF de verdad (archivo que se descarga), con los mismos parámetros que su Excel y su página de
// impresión. Todo se lee con la sesión del usuario: RLS limita a su organización, y cada consulta va filtrada por el proceso.
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/reportes/[report]/pdf">) {
  const { org, id, report } = await ctx.params;
  const build = Object.hasOwn(REPORT_DOCS, report) ? REPORT_DOCS[report] : undefined;
  if (!build) return new Response("No existe ese reporte", { status: 404 });

  try {
    const supabase = await createClient();
    const [{ data: auth }, found] = await Promise.all([supabase.auth.getClaims(), getContract(org, id)]);
    if (!auth?.claims) return new Response("No autorizado", { status: 401 });
    if (!found) return new Response("No encontramos el proceso", { status: 404 });

    const [doc, orgRes] = await Promise.all([
      build({ supabase, c: contractRef(id, found.c), orgId: found.orgId, params: req.nextUrl.searchParams }),
      supabase.from("organizations").select("name").eq("id", found.orgId).maybeSingle(),
    ]);
    if (doc === "not-found") return new Response("No encontramos lo que pide el reporte", { status: 404 });
    if (!doc) {
      console.error(`reporte pdf ${report}: el cargador no devolvió datos`);
      return new Response("No se pudieron leer los datos del reporte", { status: 500 });
    }

    const file = await buildReportPdf(doc, (orgRes.data?.name as string | undefined) ?? "", formatIso(todayEcuador()));
    return pdfResponse(file, `${doc.title}-${found.c.code ?? ""}`);
  } catch (e) {
    // Cualquier fallo (datos, fuentes o pdfmake) queda en el registro del servidor y el usuario ve un motivo corto.
    console.error(`reporte pdf ${report}:`, e);
    return new Response("No se pudo generar el PDF", { status: 500 });
  }
}
