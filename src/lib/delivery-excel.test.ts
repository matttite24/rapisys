import { describe, expect, it } from "vitest";
import { splitLineByAssets, type DeliveryExcelLine } from "@/lib/delivery-excel";

const line = (quantity: number, costCents: number | null = 1000): DeliveryExcelLine => ({
  n: 1, date: "01/01/2026", partNumber: "P", description: "Filtro", asset: "", quantity, unit: "u", products: "", suppliers: "", costCents,
});

describe("splitLineByAssets", () => {
  it("con un activo o ninguno deja la línea entera", () => {
    expect(splitLineByAssets(line(5), [])).toHaveLength(1);
    expect(splitLineByAssets(line(5), ["A"])).toHaveLength(1);
  });
  it("5 unidades y 2 activos: dos filas con activo y una de 3 sin activo", () => {
    const rows = splitLineByAssets(line(5), ["A", "B"]);
    expect(rows.map((r) => [r.asset, r.quantity])).toEqual([["A", 1], ["B", 1], ["", 3]]);
    expect(rows.reduce((s, r) => s + (r.costCents ?? 0), 0)).toBe(1000);
  });
  it("tantos activos como unidades: sin fila sobrante", () => {
    expect(splitLineByAssets(line(2), ["A", "B"]).map((r) => r.asset)).toEqual(["A", "B"]);
  });
  it("sin costo conocido no lo inventa", () => {
    expect(splitLineByAssets(line(3, null), ["A", "B"]).every((r) => r.costCents === null)).toBe(true);
  });
  it("si se entregó menos que los activos, solo los que caben", () => {
    expect(splitLineByAssets(line(2), ["A", "B", "C"]).map((r) => r.asset)).toEqual(["A", "B"]);
  });
});
