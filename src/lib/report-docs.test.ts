import { describe, expect, it } from "vitest";
import type { BillingExcelLine } from "@/lib/billing-excel";
import { billingDoc, consolidatedDoc, deliveryDoc, itemsDoc, REPORT_DOCS } from "@/lib/report-docs";
import { REPORT_BUILDERS } from "@/lib/report-builders";
import { REPORTS, reportPdfUrl } from "@/lib/reports";
import { showCell } from "@/lib/report-cells";

const contract = { code: "P-1", name: "Proceso", client: "Cliente" };
const line = (o: Partial<BillingExcelLine>): BillingExcelLine => ({
  description: "Filtro", part_number: "F-1", quantity: 1, unit: "unit", referenceCents: 20000, costCents: 11500, sources: 1, unknown: 0, marginOverride: null, excluded: false, assets: ["Camión"], ...o,
});

describe("documentos de reportes (PDF)", () => {
  it("hay un documento para cada reporte del catálogo y para cada exportación de tablas", () => {
    for (const r of REPORTS) expect(Object.hasOwn(REPORT_DOCS, r.id)).toBe(true);
    for (const k of Object.keys(REPORT_BUILDERS)) expect(Object.hasOwn(REPORT_DOCS, k)).toBe(true);
  });

  it("el cobro de una entrega lista las líneas que cuentan, en gris las que no tienen valor final, y suma su costo pero no su valor", () => {
    const doc = billingDoc({
      contract,
      delivery: { code: "ENT-001", date: "05 nov 2026", dateIso: "2026-11-05", list: "Lista", receivedBy: null, voided: true },
      lines: [line({}), line({ description: "Sin precio", referenceCents: null, costCents: 5000 }), line({ description: "Omitida", excluded: true })],
      columns: ["n", "desc", "cost", "final", "profit"],
    });
    expect(doc.warning).toMatch(/ANULADA/);
    const [s] = doc.sheets;
    expect(s.cols.map((c) => c.title)).toEqual(["N.º", "Descripción", "Costo total (c/IVA)", "Valor final", "Utilidad generada", "Observación"]);
    expect(s.rows).toEqual([[1, "Filtro", 11500, 20000, 8500, ""], [2, "Sin precio", 5000, "—", "—", "Sin precio referencial: no suma en valor final ni utilidad"]]);
    expect(s.muted).toEqual([1]);
    // Costo de todo lo listado (115 + 50); valor y utilidad solo de lo que tiene valor final: 200 y 200 − 115 = 85.
    expect(s.totals).toEqual([null, "Total · 2 líneas (1 sin valor final)", 16500, 20000, 8500, null]);
    expect(s.notes!.join(" ")).toContain("1 línea no se incluye en este reporte: 1 omitidas en Utilidad");
  });

  it("el consolidado resume cada entrega con su margen", () => {
    const doc = consolidatedDoc({
      contract,
      deliveries: [{ code: "ENT-001", date: "05 nov 2026", dateIso: "2026-11-05", list: "Lista", receivedBy: null, lines: [line({}), line({ excluded: true })] }],
    });
    expect(doc.sheets.map((s) => s.name)).toEqual(["Resumen", "Detalle"]);
    // Margen = (200 − 115) / 115 = 73.9 %.
    // La fecha va en ISO: Excel la escribe como fecha y el PDF y la impresión la leen «05 nov 2026».
    expect(doc.sheets[0].rows[0]).toEqual(["ENT-001", "2026-11-05", "Lista", 1, 0, 1, 11500, 73.9, 20000, 8500]);
    expect(showCell(doc.sheets[0].rows[0][1], doc.sheets[0].cols[1].fmt)).toBe("05 nov 2026");
    expect(doc.sheets[1].cols[1].title).toBe("Entrega");
  });

  it("el resumen cuenta el costo de las líneas sin valor final en vez de dejar la entrega en cero", () => {
    const doc = consolidatedDoc({
      contract,
      deliveries: [{ code: "ENT-002", date: "06 nov 2026", dateIso: "2026-11-06", list: "Lista", receivedBy: null, lines: [line({ referenceCents: null }), line({ excluded: true })] }],
    });
    // Sin precio referencial: la línea tiene costo ($115) pero no cuenta para valor final, margen ni utilidad.
    expect(doc.sheets[0].rows[0]).toEqual(["ENT-002", "2026-11-06", "Lista", 0, 1, 1, 11500, 0, 0, 0]);
    expect(doc.sheets[0].totals?.[6]).toBe(11500);
  });

  it("la hoja de entrega suma cantidades y costos conocidos y avisa de los que faltan", () => {
    const doc = deliveryDoc({
      contract,
      delivery: { code: "ENT-002", date: "06 nov 2026", list: "Lista", receivedBy: "Juan", voided: false },
      lines: [
        { n: 1, date: "06 nov 2026", partNumber: "A", description: "Filtro", asset: "", quantity: 2, unit: "Unidad", products: "Filtro X", suppliers: "Prov", costCents: 3000 },
        { n: 2, date: "06 nov 2026", partNumber: "B", description: "Perno", asset: "Camión", quantity: 1, unit: "Unidad", products: "", suppliers: "", costCents: null },
      ],
      columns: ["n", "desc", "asset", "qty", "cost"],
    });
    const [s] = doc.sheets;
    expect(s.rows).toEqual([[1, "Filtro", "—", 2, 3000], [2, "Perno", "Camión", 1, "—"]]);
    expect(s.totals).toEqual(["2 líneas", null, null, 3, 3000]);
    expect(s.notes!.join(" ")).toContain("1 línea no tiene costo conocido");
  });

  it("los ítems sin costo muestran un guion y no suman", () => {
    const doc = itemsDoc({ contract, rows: [{ dateIso: "2026-11-05", delivery: "ENT-001", description: "Filtro", assets: [], costCents: 1000 }, { dateIso: "2026-11-05", delivery: "ENT-001", description: "Perno", assets: ["A"], costCents: null }] });
    expect(doc.sheets[0].rows[1]).toEqual(["2026-11-05", "ENT-001", "Perno", "A", "—"]);
    expect(doc.sheets[0].totals![4]).toBe(1000);
  });

  it("la dirección del PDF lleva lo elegido en el panel", () => {
    const by = (id: string) => REPORTS.find((r) => r.id === id)!;
    const base = "/o/contratos/c";
    expect(reportPdfUrl(by("cobro-entregas"), base, { from: "2026-01-01", deliveries: ["a", "b"], cols: ["n"] })).toBe(`${base}/reportes/cobro-entregas/pdf?desde=2026-01-01&entregas=a%2Cb&cols=n`);
    expect(reportPdfUrl(by("hoja-entrega"), base, { deliveries: ["d1"] })).toBe(`${base}/reportes/hoja-entrega/pdf?entrega=d1`);
    expect(reportPdfUrl(by("facturas-pagos"), base, { payState: "pending" })).toBe(`${base}/reportes/facturas-pagos/pdf?estado=pending`);
  });
});
