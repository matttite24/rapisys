import { describe, expect, it } from "vitest";
import { withVat } from "./vat-cost";

describe("withVat", () => {
  it("costo base 86,96 con IVA 15 % = 100,00; con 10 % de descuento queda 90,00", () => {
    expect(Math.round(withVat(8696, 15))).toBe(10000);
    // Costo final sin IVA con decimales: 100,00 × 0,9 / 1,15 = 78,2609
    expect(Math.round(withVat(7826.087, 15))).toBe(9000);
  });
  it("sin redondear por unidad, las filas suman lo pagado", () => {
    // 3 líneas de 7 unidades con descuento del 10 %: el total exacto cuadra al centavo.
    const unit = (100_00 * 0.9) / 1.15;
    const total = Math.round(3 * 7 * withVat(unit, 15));
    expect(total).toBe(Math.round(3 * 7 * 90_00));
  });
  it("sin IVA conocido usa 15 %", () => {
    expect(withVat(1000, null)).toBeCloseTo(1150);
  });
});
