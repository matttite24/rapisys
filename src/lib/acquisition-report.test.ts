import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { acquisitionDoc, filterByPaymentDate, type AcqData } from "@/lib/acquisition-report";
import { buildTableWorkbook } from "@/lib/table-excel";

const names = new Map([["s1", "Ferretería Sur"], ["s2", "Aceros Norte"]]);
const banks = new Map([["b1", { bank: "Pichincha", number: "2200123" }]]);
const data: AcqData = {
  invoices: [
    {
      id: "p1", seq: 1, number: "001-001-0000123", supplier_id: "s1", purchased_on: "2026-11-05", charged_on: "2026-11-05", contract_code: "C-1", payable_cents: 100000,
      delivered_cents: 60000, delivered_services_cents: 5000, stock_cents: 30000, services_cents: 10000,
      payments: [
        { id: "y1", kind: "payment", amount_cents: 40000, method: "transfer", reference: "", bank_on: "2026-11-10", recorded_on: "2026-11-09", account_id: "b1" },
        { id: "y2", kind: "payment", amount_cents: 50000, method: "transfer", reference: "", bank_on: null, recorded_on: "2026-11-20", account_id: "b1" },
        { id: "y3", kind: "credit_note", amount_cents: 10000, method: null, reference: "NC-7", bank_on: null, recorded_on: "2026-11-22", account_id: null },
      ],
    },
    { id: "p2", seq: 2, number: null, supplier_id: "s2", purchased_on: "2026-11-06", charged_on: "2026-11-06", contract_code: "C-1", payable_cents: 20000, delivered_cents: 0, delivered_services_cents: 0, stock_cents: 20000, services_cents: 0, payments: [] },
  ],
  initial: [{ supplier_id: null, delivered_cents: 1500, delivered_services_cents: 0 }],
  suppliers: [{ supplier_id: "s1", stock_cents: 30000 }, { supplier_id: "s2", stock_cents: 20000 }, { supplier_id: null, stock_cents: 8000 }],
};

describe("reporte de adquisición y pagos", () => {
  it("una fila por pago, montos de la factura una sola vez y carga inicial al final", async () => {
    const doc = acquisitionDoc(data, names, banks, []);
    expect(doc.sheets).toHaveLength(1);
    const [inv] = doc.sheets;
    expect(inv.rows).toHaveLength(5);
    // Fecha del estado de cuenta cuando hay; si no, la del registro, y se dice cuál.
    expect(inv.rows[0].slice(0, 4)).toEqual(["2026-11-10", "Estado de cuenta", "Pichincha", "2200123"]);
    expect(inv.rows[1].slice(0, 2)).toEqual(["2026-11-20", "Registro del pago"]);
    // Montos de la factura solo en su primera fila.
    expect(inv.rows[0].slice(10)).toEqual([40000, 100000, 60000, 30000, 10000, 5000, 30000]);
    expect(inv.rows[1].slice(10)).toEqual([50000, null, null, null, null, null, null]);
    // Factura sin pagos: una fila que lo dice.
    expect(inv.rows[3][4]).toBe("Sin pago registrado");
    // Lo que no tiene factura.
    expect(inv.rows[4].slice(5, 7)).toEqual(["—", "Carga inicial"]);
    expect(inv.rows[0][4]).toBe("Transferencia");
    // Nota de crédito aplicada: una fila más, sin banco.
    expect(inv.rows[2].slice(1, 5)).toEqual(["Aplicación de la nota", "Sin banco", "—", "Nota de crédito N.º NC-7"]);
    expect(inv.rows[2][10]).toBe(10000);
    expect(inv.rows[4][12]).toBe(1500);
    // Remanente del proveedor: una vez por proveedor; el total cuadra con la bodega (30000 + 20000 + 8000).
    expect(inv.rows[3][16]).toBe(20000);
    expect(inv.rows[4][16]).toBe(8000);
    const col = inv.rows.reduce((t, r) => t + Number(r[16] ?? 0), 0);
    expect(col).toBe(58000);
  });

  it("trae la fecha de compra y el corte por movimiento bancario deja solo los pagos del período", () => {
    const [inv] = acquisitionDoc(data, names, banks, []).sheets;
    expect(inv.cols[7].title).toBe("Fecha de compra");
    expect(inv.rows[0][7]).toBe("2026-11-05");
    // Corte por banco: del 15 al 30 de nov. quedan el pago del 20 y la nota del 22; el del 10 y la factura sin pagos salen.
    const cut = filterByPaymentDate(data.invoices, { from: "2026-11-15", to: "2026-11-30" });
    expect(cut).toHaveLength(1);
    expect(cut[0].payments.map((p) => p.id)).toEqual(["y2", "y3"]);
  });

  it("añade las facturas compradas en el período y su remanente de stock", () => {
    const remnants = [
      { purchase_id: "p2", item: "Varilla", sku: null, quantity: 4, value_cents: 20000 },
      { purchase_id: "p1", item: "Cemento", sku: "CEM", quantity: 3, value_cents: 30000 },
      { purchase_id: "otra", item: "Fuera del período", sku: null, quantity: 1, value_cents: 999 },
    ];
    const [, bought, stock] = acquisitionDoc(data, names, banks, [], { invoices: data.invoices, remnants }).sheets;
    // Todas las del período, con o sin pagos: pagado y saldo.
    expect(bought.rows).toHaveLength(2);
    expect(bought.rows[0].slice(4, 7)).toEqual([100000, 100000, 0]);
    expect(bought.rows[1].slice(4, 7)).toEqual([20000, 0, 20000]);
    // Solo lotes de esas facturas, en orden de compra.
    expect(stock.rows.map((r) => [r[3], r[4], r[6], r[7]])).toEqual([["Ferretería Sur", "Cemento", 3, 30000], ["Aceros Norte", "Varilla", 4, 20000]]);
  });

  it("detalla la carga inicial por item", () => {
    const initial = [{ supplier_id: "s1", item: "Clavos", sku: null, is_service: false, delivered_qty: 2, delivered_cents: 1500, stock_qty: 5, stock_cents: 3750 }];
    const sheet = acquisitionDoc(data, names, banks, [], { invoices: [], remnants: [], initial }).sheets[3];
    expect(sheet.rows).toEqual([["Ferretería Sur", "Clavos", "Producto", "", 2, 1500, 5, 3750]]);
  });

  it("sale como Excel con totales", async () => {
    const doc = acquisitionDoc(data, names, banks, ["Desde 01/11/2026"], { invoices: data.invoices, remnants: [] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildTableWorkbook({ info: doc.info, sheets: doc.sheets })) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Adquisición y pagos", "Facturas compradas", "Remanentes de stock", "Carga inicial"]);
  });
});
