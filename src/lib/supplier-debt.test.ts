import { describe, expect, it } from "vitest";
import { debtTotals, netDebt, type DebtSupplier } from "./supplier-debt";

const s = (owed_cents: number, overdue_cents: number, notes_cents: number): DebtSupplier => ({ supplier_id: "x", name: "P", owed_cents, overdue_cents, next_due: null, invoice_count: 1, notes_cents, invoices: [] });

describe("deuda con proveedores", () => {
  it("la nota de crédito reduce lo que se debe, sin pasar de cero", () => {
    expect(netDebt(10000, 2500)).toBe(7500);
    expect(netDebt(1000, 5000)).toBe(0);
    expect(netDebt(1000, -5)).toBe(1000);
  });
  it("suma por proveedor y no usa la nota de uno para pagar a otro", () => {
    expect(debtTotals({ suppliers: [s(10000, 4000, 2500), s(3000, 0, 9000)], notes_cents: 12000 })).toEqual({ owed: 13000, overdue: 4000, net: 7500, notes: 12000 });
  });
});
