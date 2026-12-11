import { describe, expect, it } from "vitest";
import { REPORTS, missingField } from "@/lib/reports";

const by = (id: string) => REPORTS.find((r) => r.id === id)!;
const base = "/acme/contratos/c1";

describe("reportes del proceso", () => {
  it("los ids no se repiten", () => {
    expect(new Set(REPORTS.map((r) => r.id)).size).toBe(REPORTS.length);
  });

  it("el cobro de todas las entregas lleva fechas, entregas y columnas solo si se eligieron", () => {
    const r = by("cobro-entregas");
    expect(r.url(base, {})).toBe(`${base}/revision/consolidado/excel`);
    expect(r.url(base, { from: "2026-01-01", to: "2026-02-01", deliveries: ["a", "b"], cols: ["n", "cost"] })).toBe(
      `${base}/revision/consolidado/excel?desde=2026-01-01&hasta=2026-02-01&entregas=a%2Cb&cols=n%2Ccost`,
    );
  });

  it("los reportes de una entrega apuntan a su ruta", () => {
    expect(by("cobro-entrega").url(base, { deliveries: ["d1"], cols: ["n"] })).toBe(`${base}/revision/entrega/d1/excel?cols=n`);
    expect(by("hoja-entrega").url(base, { deliveries: ["d1"] })).toBe(`${base}/entregas/d1/excel`);
    expect(by("items-entregados").url(base, {})).toBe(`${base}/revision/items/excel`);
    expect(by("facturas-pagos").url(base, {})).toBe(`${base}/compras/excel`);
    expect(by("facturas-pagos").url(base, { from: "2026-01-01", payState: "pending" })).toBe(`${base}/compras/excel?desde=2026-01-01&estado=pending`);
  });

  it("los reportes de tablas apuntan a la ruta del proceso", () => {
    for (const id of ["por-pagar", "utilidad", "costo-activo", "abastecimiento"]) expect(by(id).url(base, {})).toBe(`${base}/reportes/${id}/excel`);
    expect(by("compras-productos").url(base, { from: "2026-01-01", to: "2026-02-01" })).toBe(`${base}/reportes/compras-productos/excel?desde=2026-01-01&hasta=2026-02-01`);
  });

  it("avisa qué falta elegir", () => {
    expect(missingField(by("cobro-entrega"), {})).toBe("Elige la entrega.");
    expect(missingField(by("cobro-entrega"), { deliveries: ["d1"] })).toBeNull();
    expect(missingField(by("cobro-entregas"), { from: "2026-03-01", to: "2026-02-01" })).toMatch(/posterior/);
    expect(missingField(by("cobro-entregas"), { cols: [] })).toBe("Elige al menos una columna.");
    expect(missingField(by("items-entregados"), {})).toBeNull();
  });
});
