// El reporte de una cuenta sale del motor único: documento (bankDoc) → Excel (table-excel) o PDF (report-pdf).
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { bankDoc, movementTypeLabel, type BankExcelInput, type BankExcelRow } from "@/lib/bank-excel";
import { docWorkbook } from "@/lib/report-export";
import { reportDefinition } from "@/lib/report-pdf";
import { buildTableWorkbook } from "@/lib/table-excel";

const row = (over: Partial<BankExcelRow>): BankExcelRow => ({
  date: "2026-10-12", kind: "entry", entryType: "fee", reference: "133194121", concept: "Tarifa POS", who: "", contract: "", method: "",
  deltaCents: -20, balanceCents: 26930, reconciledOn: null, notes: "", ...over,
});

async function read(input: BankExcelInput) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildTableWorkbook(docWorkbook(bankDoc(input)))) as unknown as ArrayBuffer);
  return wb.worksheets[0];
}
const value = (v: ExcelJS.CellValue) => (v && typeof v === "object" && "result" in v ? v.result : v);

describe("reporte de cuenta", () => {
  it("escribe débito, crédito, saldo y totales", async () => {
    const ws = await read({
      account: { bank: "Banco Pichincha", type: "Ahorros", number: "2206748226" },
      filters: [],
      openingCents: 67944,
      closingCents: 107560,
      rows: [row({}), row({ entryType: "deposit", concept: "Depósito", deltaCents: 16000, balanceCents: 18094, reconciledOn: "05 nov 2026" })],
    });
    expect(ws.name).toBe("Movimientos");
    expect(ws.getCell("B2").value).toContain("2206748226");
    expect(ws.getCell("B3").value).toBe("Todo (sin filtros)");
    expect(ws.getCell("B4").value).toBe("$679,44");
    expect(ws.getCell("B5").value).toBe("$1.075,60");
    expect(ws.getRow(7).getCell(8).value).toBe("Débito");
    const a = ws.getRow(8);
    expect((a.getCell(1).value as Date).toISOString().slice(0, 10)).toBe("2026-10-12");
    expect(a.getCell(2).value).toBe("Comisión o tarifa");
    expect(a.getCell(3).numFmt).toBe("@");
    expect(a.getCell(8).value).toBe(0.2);
    expect(a.getCell(9).value).toBeNull();
    expect(a.getCell(11).value).toBe("No");
    const b = ws.getRow(9);
    expect(b.getCell(8).value).toBeNull();
    expect(b.getCell(9).value).toBe(160);
    expect(b.getCell(11).value).toBe("Sí · 05 nov 2026");
    const t = ws.getRow(10);
    expect(t.getCell(1).value).toBe("Totales");
    expect(value(t.getCell(8).value)).toBe(0.2);
    expect(value(t.getCell(9).value)).toBe(160);
    expect((t.getCell(9).value as { formula: string }).formula).toBe("SUM(I8:I9)");
  });

  it("lista los filtros y avisa si se cortó", async () => {
    const ws = await read({ account: { bank: "B", type: "Corriente", number: "1" }, filters: ["01 oct 2026 – 31 oct 2026", "Sin conciliar"], openingCents: 0, closingCents: 0, rows: [], truncated: true });
    expect(ws.getCell("A2").value).toBe("Aviso");
    expect(String(ws.getCell("B2").value)).toMatch(/se cortó/);
    expect(ws.getCell("B4").value).toBe("01 oct 2026 – 31 oct 2026 · Sin conciliar");
  });

  it("el PDF sale del mismo documento", () => {
    const def = reportDefinition(bankDoc({ account: { bank: "B", type: "Corriente", number: "1" }, filters: [], openingCents: 0, closingCents: 0, rows: [row({})] }), "Org", "11 dic 2026");
    expect(JSON.stringify(def.content)).toContain("Tarifa POS");
    expect(JSON.stringify(def.content)).toContain("12 oct 2026");
  });

  it("nombra los tipos", () => {
    expect(movementTypeLabel("payment", null)).toBe("Pago de factura");
    expect(movementTypeLabel("entry", "tax")).toBe("Impuesto (IVA, ISD)");
    expect(movementTypeLabel("entry", null)).toBe("Movimiento");
  });
});
