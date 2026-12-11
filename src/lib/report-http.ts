// Piezas comunes de las rutas de descarga de reportes.
import type { ContractRef } from "@/lib/report-loaders";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// El proceso que devolvió getContract, en la forma que usan los cargadores.
export const contractRef = (id: string, c: Record<string, unknown>): ContractRef => ({
  id, code: String(c.code ?? ""), name: String(c.name ?? ""), clientId: String(c.client_id ?? ""),
});

// Nombre de archivo seguro: sin espacios ni signos raros (el código del proceso puede traerlos).
export const safeName = (base: string) => base.replace(/[^\w.-]+/g, "_");

export function xlsxResponse(file: Buffer, base: string): Response {
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${safeName(base)}.xlsx"`, "Cache-Control": "no-store" },
  });
}

// Nombre legible para el PDF: el título del documento sin acentos ni signos («Reporte de entrega · ENT-002» → reporte-de-entrega-ent-002).
export const fileSlug = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "reporte";

export function pdfResponse(file: Buffer, base: string): Response {
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${fileSlug(base)}.pdf"`, "Cache-Control": "no-store" },
  });
}
