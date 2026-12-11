// Exportación ÚNICA de los reportes de un proceso. Cada reporte se arma una vez como documento (REPORT_DOCS) y de ese documento salen
// el Excel (table-excel) y el PDF (report-pdf) — la página de impresión usa el mismo documento —, así todas las salidas dicen lo mismo
// y se ven igual. Las rutas de descarga solo eligen el reporte y el formato. Todo se lee con la sesión del usuario: RLS limita a su
// organización, y cada consulta va filtrada por el proceso.
import "server-only";
import { getContract } from "@/lib/contract-data";
import { formatIso, todayEcuador } from "@/lib/dates";
import { contractRef, fileSlug, pdfResponse, xlsxResponse } from "@/lib/report-http";
import { REPORT_DOCS, type ReportDoc } from "@/lib/report-docs";
import { buildReportPdf } from "@/lib/report-pdf";
import { createClient } from "@/lib/supabase/server";
import { buildTableWorkbook, type TableWorkbook } from "@/lib/table-excel";

export type ReportFormat = "xlsx" | "pdf";

// El documento como libro de Excel: el aviso (entrega anulada) va primero entre los datos del encabezado.
export function docWorkbook(doc: ReportDoc): TableWorkbook {
  return { info: doc.warning ? [["Aviso", doc.warning], ...doc.info] : doc.info, sheets: doc.sheets };
}

export async function exportReport(format: ReportFormat, report: string, org: string, id: string, params: URLSearchParams): Promise<Response> {
  const build = Object.hasOwn(REPORT_DOCS, report) ? REPORT_DOCS[report] : undefined;
  if (!build) return new Response("No existe ese reporte", { status: 404 });
  try {
    const supabase = await createClient();
    const [{ data: auth }, found] = await Promise.all([supabase.auth.getClaims(), getContract(org, id)]);
    if (!auth?.claims) return new Response("No autorizado", { status: 401 });
    if (!found) return new Response("No encontramos el proceso", { status: 404 });

    // El nombre de la organización solo va en el PDF (encabezado y pie): se pide a la vez que los datos.
    const [doc, orgRes] = await Promise.all([
      build({ supabase, c: contractRef(id, found.c), orgId: found.orgId, params }),
      format === "pdf" ? supabase.from("organizations").select("name").eq("id", found.orgId).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    if (doc === "not-found") return new Response("No encontramos lo que pide el reporte", { status: 404 });
    if (!doc) {
      console.error(`reporte ${format} ${report}: el cargador no devolvió datos`);
      return new Response("No se pudieron leer los datos del reporte", { status: 500 });
    }

    const name = `${doc.title}-${found.c.code ?? ""}`;
    if (format === "xlsx") return xlsxResponse(await buildTableWorkbook(docWorkbook(doc)), fileSlug(name));
    const orgName = ((orgRes.data as { name?: string } | null)?.name) ?? "";
    return pdfResponse(await buildReportPdf(doc, orgName, formatIso(todayEcuador())), name);
  } catch (e) {
    // Cualquier fallo (datos, fuentes, pdfmake o exceljs) queda en el registro del servidor y el usuario ve un motivo corto.
    console.error(`reporte ${format} ${report}:`, e);
    return new Response(format === "pdf" ? "No se pudo generar el PDF" : "No se pudo generar el Excel", { status: 500 });
  }
}

// Las direcciones de descarga de antes (revision/…/excel, entregas/…/excel, compras/excel) siguen funcionando: pasan aquí con el
// reporte que corresponde y, si hace falta, la entrega como parámetro.
export function withParam(params: URLSearchParams, key: string, value: string): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set(key, value);
  return next;
}
