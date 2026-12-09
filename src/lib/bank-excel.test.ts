import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildBankWorkbook, movementTypeLabel, type BankExcelRow } from "@/lib/bank-excel";

const row = (over: Partial<BankExcelRow>): BankExcelRow => ({
  date: "12 oct 2026", kind: "entry", entryType: "fee", reference: "133194121", concept: "Tarifa POS", who: "", contract: "", method: "",
  deltaCents: -20, balanceCents: 26930, reconciledOn: null, notes: "", ...over,
});

async function read(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb.worksheets[0];
}

describe("buildBankWorkbook", () => {
  it("escribe débito, crédito, saldo y totales", async () => {
    const ws = await read(
      await buildBankWorkbook({
        account: { bank: "Banco Pichincha", type: "Ahorros", number: "2206748226" },
        filters: [],
        openingCents: 67944,
        closingCents: 107560,
        rows: [row({}), row({ entryType: "deposit", concept: "Depósito", deltaCents: 16000, balanceCents: 18094, reconciledOn: "05 nov 2026" })],
      }),
    );
    expect(ws.getCell("B2").value).toContain("2206748226");
    expect(ws.getCell("B3").value).toBe("Todo (sin filtros)");
    expect(ws.getCell("B4").value).toBe(679.44);
    expect(ws.getCell("B5").value).toBe(1075.6);
    expect(ws.getRow(8).getCell(8).value).toBe("Débito");
    const a = ws.getRow(9);
    expect(a.getCell(2).value).toBe("Comisión o tarifa");
    expect(a.getCell(8).value).toBe(0.2);
    expect(a.getCell(9).value).toBeNull();
    expect(a.getCell(11).value).toBe("No");
    const b = ws.getRow(10);
    expect(b.getCell(8).value).toBeNull();
    expect(b.getCell(9).value).toBe(160);
    expect(b.getCell(11).value).toBe("Sí · 05 nov 2026");
    const t = ws.getRow(11);
    expect(t.getCell(1).value).toBe("Totales");
    expect(t.getCell(8).value).toBe(0.2);
    expect(t.getCell(9).value).toBe(160);
  });
  it("lista los filtros y avisa si se cortó", async () => {
    const ws = await read(
      await buildBankWorkbook({
        account: { bank: "B", type: "Corriente", number: "1" },
        filters: ["01 oct 2026 – 31 oct 2026", "Sin conciliar"],
        openingCents: 0, closingCents: 0, rows: [], truncated: true,
      }),
    );
    expect(ws.getCell("B3").value).toBe("01 oct 2026 – 31 oct 2026 · Sin conciliar");
    expect(String(ws.getCell("A6").value)).toMatch(/se cortó/);
  });
  it("nombra los tipos", () => {
    expect(movementTypeLabel("payment", null)).toBe("Pago de factura");
    expect(movementTypeLabel("entry", "tax")).toBe("Impuesto (IVA, ISD)");
    expect(movementTypeLabel("entry", null)).toBe("Movimiento");
  });
});
