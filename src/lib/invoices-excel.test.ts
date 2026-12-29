// El Excel «Facturas y pagos» sale del motor único: documento (report-docs) → libro (table-excel).
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { InvoiceExcelRow, PaymentExcelRow } from "@/lib/invoices-excel";
import { invoicesDocOf } from "@/lib/report-docs";
import { docWorkbook } from "@/lib/report-export";
import { buildTableWorkbook } from "@/lib/table-excel";

const contract = { code: "P-1", name: "Proceso", client: "Cliente" };
const inv = (o: Partial<InvoiceExcelRow>): InvoiceExcelRow => ({
  code: "FC-0001", number: "001-001-000000123", date: "05 nov 2026", period: "2026-11", supplier: "Proveedor A", ruc: "0990000000001", totalCents: 11500, paidCents: 5000,
  discountCents: 0, creditCents: 0, owedCents: 6500, state: "Pago parcial", dueOn: "", ...o,
});
const pay = (o: Partial<PaymentExcelRow>): PaymentExcelRow => ({
  date: "06 nov 2026", code: "FC-0001", number: "001-001-000000123", supplier: "Proveedor A", type: "Pago", method: "Transferencia",
  account: "Banco Pichincha · 2200123", reference: "TR-55", dueOn: "", amountCents: 5000, notes: "", ...o,
});

async function read(rows: { invoices: InvoiceExcelRow[]; payments: PaymentExcelRow[] }) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildTableWorkbook(docWorkbook(invoicesDocOf({ contract, filters: [], ...rows })))) as unknown as ArrayBuffer);
  const cells = (name: string) => {
    const out: string[] = [];
    wb.getWorksheet(name)!.eachRow((r) => r.eachCell((c) => out.push(String(c.value && typeof c.value === "object" && "result" in c.value ? c.value.result : c.value))));
    return out.join("|");
  };
  return { wb, cells };
}

describe("Excel de facturas y pagos", () => {
  it("lista las facturas con su estado, saldo y los pagos con la cuenta bancaria", async () => {
    const { wb, cells } = await read({ invoices: [inv({}), inv({ code: "FC-0002", totalCents: 2000, paidCents: 2000, owedCents: 0, state: "Pagada" })], payments: [pay({})] });
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Facturas", "Pagos"]);
    const f = cells("Facturas");
    expect(f).toContain("Pago parcial");
    expect(f).toContain("Pagada");
    expect(f).toContain("Total · 2 facturas");
    // Suma de totales: 115 + 20, pagado 50 + 20, saldo 65.
    expect(f).toContain("135");
    expect(f).toContain("70");
    expect(f).toContain("65");
    const p = cells("Pagos");
    expect(p).toContain("Banco Pichincha · 2200123");
    expect(p).toContain("TR-55");
  });

  it("sin pagos lo dice en la hoja Pagos y las facturas siguen en su hoja", async () => {
    const { cells } = await read({ invoices: [inv({ paidCents: 0, owedCents: 11500, state: "Sin pagos" })], payments: [] });
    expect(cells("Pagos")).toContain("no tienen pagos registrados");
    expect(cells("Facturas")).toContain("Sin pagos");
  });

  it("usa Arial y deja el número de factura como texto", async () => {
    const { wb } = await read({ invoices: [inv({})], payments: [] });
    const ws = wb.getWorksheet("Facturas")!;
    expect(ws.getCell("A1").font?.name).toBe("Arial");
    const row = ws.getRow(7);
    expect(row.getCell(2).numFmt).toBe("@");
  });
});
