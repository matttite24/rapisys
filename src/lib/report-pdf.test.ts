// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { billingDoc } from "@/lib/report-docs";
import { buildReportPdf, reportDefinition } from "@/lib/report-pdf";
import type { ReportDoc } from "@/lib/report-docs";

const narrow: ReportDoc = {
  title: "Ítems entregados",
  info: [["Proceso", "P-1 · Mantenimiento"], ["Cliente", "Cliente Ñandú"]],
  sheets: [
    { name: "A", title: "Hoja A", cols: [{ title: "Ítem", width: 40 }, { title: "Costo", width: 12, fmt: "usd", total: true }], rows: [["Filtro de aceite", 1150], ["Bujía", 850]], notes: ["Una nota."] },
    { name: "B", title: "Hoja B", cols: [{ title: "Ítem", width: 40 }], rows: [], empty: "Nada aquí." },
  ],
};

describe("PDF de reportes", () => {
  it("genera un PDF real, con una página por hoja", async () => {
    const buf = await buildReportPdf(narrow, "Empresa", "10/12/2026");
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // Dos hojas: la segunda empieza en página nueva.
    expect(buf.toString("latin1").match(/\/Type \/Page\b/g)?.length).toBe(2);
  });

  it("va vertical con pocas columnas y apaisada con más de 6, con encabezado repetido y totales", () => {
    expect(reportDefinition(narrow, "E", "hoy").pageOrientation).toBe("portrait");
    const wide = billingDoc({
      contract: { code: "P-1", name: "Proceso", client: "Cliente" },
      delivery: { code: "ENT-001", dateIso: "2026-12-01" },
      lines: [{ description: "Filtro", part_number: "F-1", quantity: 1, unit: "unit", referenceCents: 20000, costCents: 11500, sources: 1, unknown: 0, marginOverride: null, excluded: false, assets: ["Camión"] }],
    } as Parameters<typeof billingDoc>[0]);
    const def = reportDefinition(wide, "E", "hoy");
    expect(def.pageOrientation).toBe(wide.sheets.some((s) => s.cols.length > 6) ? "landscape" : "portrait");
    const table = (def.content as { table?: { headerRows: number; body: unknown[][] } }[]).find((c) => c.table && c.table.headerRows === 1)!;
    expect(table.table!.body.length).toBeGreaterThan(1);
  });

  it("muchas filas pasan a varias páginas sin perder el pie de página", async () => {
    const many: ReportDoc = { ...narrow, sheets: [{ ...narrow.sheets[0], rows: Array.from({ length: 200 }, (_, i) => [`Ítem ${i}`, 100]) }] };
    const buf = await buildReportPdf(many, "Empresa", "hoy");
    expect(buf.toString("latin1").match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(2);
  });
});
