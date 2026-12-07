import { describe, expect, it } from "vitest";
import { invoiceBalance, paymentState } from "./payments";

const m = (kind: "payment" | "credit" | "advance" | "credit_note" | "discount", amount_cents: number, due_on: string | null = null) => ({ kind, amount_cents, due_on });

describe("paymentState", () => {
  it("sin movimientos: sin pagos", () => {
    expect(paymentState(10000, [], "2026-11-09")).toMatchObject({ label: "Sin pagos", owedCents: 10000 });
  });
  it("pagos y anticipos suman; el total pagado es Pagada", () => {
    expect(paymentState(10000, [m("payment", 4000)], "2026-11-09")).toMatchObject({ label: "Pago parcial", owedCents: 6000 });
    expect(paymentState(10000, [m("payment", 4000), m("advance", 6000)], "2026-11-09")).toMatchObject({ label: "Pagada", owedCents: 0 });
  });
  it("el crédito es deuda con vencimiento y vence si pasó la fecha", () => {
    expect(paymentState(10000, [m("credit", 10000, "2026-12-01")], "2026-11-09")).toMatchObject({ label: "A crédito", dueOn: "2026-12-01", owedCents: 10000 });
    expect(paymentState(10000, [m("credit", 10000, "2026-11-01")], "2026-11-09").label).toBe("Crédito vencido");
  });
  it("una nota de crédito aplicada cuenta como pagado", () => {
    expect(paymentState(10000, [m("credit_note", 2500)], "2026-11-09")).toMatchObject({ label: "Pago parcial", owedCents: 7500 });
    expect(paymentState(10000, [m("credit_note", 2500), m("payment", 7500)], "2026-11-09").label).toBe("Pagada");
  });
  it("un crédito ya pagado por completo es Pagada", () => {
    expect(paymentState(10000, [m("credit", 10000, "2026-11-01"), m("payment", 10000)], "2026-11-09").label).toBe("Pagada");
  });
});

describe("invoiceBalance", () => {
  it("pagos, anticipos y notas de crédito reducen lo que falta; el crédito va aparte", () => {
    expect(invoiceBalance(10000, [m("payment", 2000), m("advance", 1000), m("credit_note", 500), m("credit", 3000)])).toEqual({ total: 10000, paid: 3500, discount: 0, credit: 3000, pending: 3500 });
  });
  it("el descuento al pagar cuadra la factura: 1000 con 10% = pago 900 + descuento 100", () => {
    expect(invoiceBalance(100000, [m("discount", 10000), m("payment", 90000)])).toEqual({ total: 100000, paid: 90000, discount: 10000, credit: 0, pending: 0 });
  });
});
