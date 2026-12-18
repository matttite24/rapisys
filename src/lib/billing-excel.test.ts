// El Excel de cobro sale del motor único: documento (report-docs) → libro (table-excel). Se prueba ese camino, el mismo de las rutas.
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { BillingExcelInput, BillingExcelLine, ConsolidatedInput } from "./billing-excel";
import { billingDoc, consolidatedDoc } from "./report-docs";
import { docWorkbook } from "./report-export";
import { buildTableWorkbook } from "./table-excel";

const line = (over: Partial<BillingExcelLine> = {}): BillingExcelLine => ({
  description: "Filtro", part_number: "F-1", quantity: 2, unit: "unit", referenceCents: 20000, costCents: 11500, sources: 1, unknown: 0, marginOverride: null, excluded: false, ...over,
});
const delivery = { code: "ENT-003", date: "09 nov 2026", dateIso: "2026-11-09", list: "Factura 001", receivedBy: null, voided: false };
const contract = { code: "C-1", name: "Contrato", client: "Cliente" };
const load = async (buf: Buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
};
const billing = async (input: Omit<BillingExcelInput, "contract" | "delivery">) => (await load(await buildTableWorkbook(docWorkbook(billingDoc({ contract, delivery, ...input }))))).getWorksheet("Reporte de entrega")!;
const consolidated = async (input: Omit<ConsolidatedInput, "contract">) => load(await buildTableWorkbook(docWorkbook(consolidatedDoc({ contract, ...input }))));
const formula = (v: ExcelJS.CellValue) => (v as { formula: string }).formula;

describe("reporte de cobro en Excel", () => {
  it("incluye solo las líneas que cuentan, con margen ajustado, y totales con fórmulas", async () => {
    const ws = await billing({ lines: [line({ marginOverride: 40, assets: ["Excavadora CAT (Caterpillar 320)", "Cargadora"], suppliers: "Ferretería Sur; Carga inicial" }), line({ description: "Omitida", excluded: true }), line({ description: "Sin compra", sources: 0, costCents: 0 })] });
    // Cada fila lleva la fecha de entrega, como fecha real de Excel.
    expect(ws.getCell("B9").value).toBe("Fecha de entrega");
    expect((ws.getCell("B10").value as Date).toISOString().slice(0, 10)).toBe("2026-11-09");
    expect(ws.getCell("B10").numFmt).toBe("dd/mm/yyyy");
    expect(ws.getCell("D10").value).toBe("Filtro");
    // Activos relacionados con el producto de la línea.
    expect(ws.getCell("E9").value).toBe("Activo");
    expect(ws.getCell("E10").value).toBe("Excavadora CAT (Caterpillar 320); Cargadora");
    // Proveedor de lo que cubrió la línea.
    expect(ws.getCell("F9").value).toBe("Proveedor");
    expect(ws.getCell("F10").value).toBe("Ferretería Sur; Carga inicial");
    expect(ws.getCell("I10").value).toBe(115);
    // Margen en porcentaje (0–100), con su formato.
    expect(ws.getCell("J10").value).toBeCloseTo(40);
    expect(ws.getCell("K10").value).toBeCloseTo(161);
    // Utilidad de la fila: fórmula valor final − costo, con su resultado.
    expect(formula(ws.getCell("L10").value)).toBe("K10-I10");
    expect(ws.getCell("D11").value).toContain("Total · 1 línea");
    expect(formula(ws.getCell("I11").value)).toBe("SUM(I10:I10)");
    expect(formula(ws.getCell("L11").value)).toBe("K11-I11");
    expect(formula(ws.getCell("J11").value)).toBe("IF(I11>0,L11/I11*100,0)");
  });

  it("exporta solo las columnas elegidas y mantiene los totales", async () => {
    const ws = await billing({ lines: [line(), line({ description: "Otro", costCents: 5000, referenceCents: 8000 })], columns: ["desc", "cost", "final", "profit"] });
    expect([1, 2, 3, 4].map((c) => ws.getCell(9, c).value)).toEqual(["Descripción", "Costo total (c/IVA)", "Valor final", "Utilidad generada"]);
    expect(ws.getCell("A10").value).toBe("Filtro");
    expect(formula(ws.getCell("D10").value)).toBe("C10-B10");
    expect(formula(ws.getCell("B12").value)).toBe("SUM(B10:B11)");
  });

  it("sin costo o sin valor final en la hoja, la utilidad queda como valor (no fórmula)", async () => {
    const ws = await billing({ lines: [line()], columns: ["desc", "profit"] });
    expect(ws.getCell("B10").value).toBe(85);
    expect(ws.getCell("B11").value).toBe(85);
  });

  it("con una sola columna no falla", async () => {
    const ws = await billing({ lines: [line()], columns: ["desc"] });
    expect(ws.getCell("A10").value).toBe("Filtro");
  });

  it("una entrega anulada lo avisa arriba", async () => {
    const wb = await load(await buildTableWorkbook(docWorkbook(billingDoc({ contract, delivery: { ...delivery, voided: true }, lines: [line()] }))));
    const ws = wb.worksheets[0];
    expect(ws.getCell("A2").value).toBe("Aviso");
    expect(String(ws.getCell("B2").value)).toContain("ANULADA");
  });
});

describe("consolidado de entregas en Excel", () => {
  const d = (code: string, dateIso: string, lines: BillingExcelLine[]) => ({ code, date: dateIso, dateIso, list: "Factura 001", receivedBy: null, lines });

  it("hoja Resumen (una fila por entrega, con total) y hoja Detalle (todas las líneas con su entrega)", async () => {
    const wb = await consolidated({
      deliveries: [
        d("ENT-001", "2026-11-05", [line({ marginOverride: 40 }), line({ description: "Omitida", excluded: true })]),
        d("ENT-002", "2026-11-09", [line({ description: "Otro", costCents: 5000, referenceCents: 8000 })]),
      ],
    });
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Resumen", "Detalle"]);
    const rs = wb.getWorksheet("Resumen")!;
    expect(rs.getCell("A7").value).toBe("ENT-001");
    expect((rs.getCell("B7").value as Date).toISOString().slice(0, 10)).toBe("2026-11-05");
    expect(rs.getCell("D7").value).toBe(1);
    expect(rs.getCell("E7").value).toBe(0);
    expect(rs.getCell("F7").value).toBe(1);
    expect(rs.getCell("G7").value).toBe(115);
    expect(rs.getCell("I7").value).toBeCloseTo(161);
    expect(rs.getCell("A8").value).toBe("ENT-002");
    expect(rs.getCell("A9").value).toContain("Total · 2 entregas");
    expect(formula(rs.getCell("G9").value)).toBe("SUM(G7:G8)");

    const det = wb.getWorksheet("Detalle")!;
    // Columnas por defecto: N.º, Entrega, Fecha de entrega, …
    expect(det.getCell("B6").value).toBe("Entrega");
    expect(det.getCell("B7").value).toBe("ENT-001");
    expect(det.getCell("B8").value).toBe("ENT-002");
    expect((det.getCell("C8").value as Date).toISOString().slice(0, 10)).toBe("2026-11-09");
    expect(det.autoFilter).toBeTruthy();
  });

  it("el resumen muestra el costo de las líneas sin precio referencial y el texto del detalle usa coma decimal", async () => {
    const wb = await consolidated({ deliveries: [d("ENT-001", "2026-11-05", [line({ referenceCents: null, costCents: 123456 })])] });
    const rs = wb.getWorksheet("Resumen")!;
    expect([rs.getCell("D7").value, rs.getCell("E7").value, rs.getCell("F7").value]).toEqual([0, 1, 0]);
    expect(rs.getCell("G7").value).toBeCloseTo(1234.56);
    expect(rs.getCell("I7").value).toBe(0);
    const det = wb.getWorksheet("Detalle")!;
    const texts: string[] = [];
    det.eachRow((row) => row.eachCell((c) => { if (typeof c.value === "string") texts.push(c.value); }));
    // El costo de la línea sin valor final es un número en gris y suma en el total de la hoja Detalle.
    const sums: number[] = [];
    det.eachRow((row) => row.eachCell((c) => { const v = c.value as { formula?: string; result?: number } | null; if (v && typeof v === "object" && v.formula?.startsWith("SUM(")) sums.push(Number(v.result)); }));
    expect(sums.some((n) => Math.abs(n - 1234.56) < 0.001)).toBe(true);
    expect(texts.some((t) => /\d\.\d\d$/.test(t))).toBe(false);
    // Con líneas sin valor final, la utilidad del total no es una fórmula (no sería «valor final − costo» de la hoja).
    const profitTotal = det.getRow(8).getCell(13).value;
    expect(typeof profitTotal).toBe("number");
  });

  it("sin entregas no falla", async () => {
    const wb = await consolidated({ deliveries: [] });
    expect(String(wb.getWorksheet("Resumen")!.getCell("A7").value)).toContain("No hay entregas vigentes");
  });
});

describe("líneas con costo pero sin precio referencial", () => {
  it("el detalle del consolidado no sale vacío: las lista en gris y suma su costo, no su valor", async () => {
    const wb = await consolidated({
      deliveries: [{ code: "ENT-001", date: "09 nov 2026", dateIso: "2026-11-09", list: "Lista", receivedBy: null, lines: [line({ description: "Sin precio", referenceCents: null }), line({ description: "Omitida", excluded: true }), line({ description: "Sin compra", sources: 0, costCents: 0 })] }],
    });
    const ws = wb.getWorksheet("Detalle")!;
    const all: string[] = [];
    ws.eachRow((row) => row.eachCell((c) => all.push(String(typeof c.value === "object" && c.value && "formula" in c.value ? "" : c.value ?? ""))));
    const joined = all.join("\n");
    // Se lista la línea con costo y sin precio, marcada como que no suma.
    expect(joined).toContain("Sin precio");
    expect(joined).not.toContain("Sin precio (sin precio referencial");
    // Sin columna de observación: la nota al pie explica las líneas en gris.
    expect(joined).not.toContain("Observación");
    expect(joined).toContain("sin valor final");
    // La omitida en Utilidad y la que no tiene nada asignado siguen fuera.
    expect(joined).not.toContain("Omitida");
    expect(joined).not.toContain("Sin compra");
    expect(joined).toContain("Total · 1 línea (1 sin valor final)");
    expect(joined).toContain("2 líneas no se incluyen en este reporte: 1 omitidas en Utilidad, 1 sin costo (nada asignado)");
    expect(joined).toContain("línea en gris tiene costo");
    // La fila en gris va en cursiva.
    expect(ws.getRow(7).font?.italic).toBe(true);
  });
});
