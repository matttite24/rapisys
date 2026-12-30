import { describe, expect, it } from "vitest";
import { monthRange, resolveRange } from "@/lib/bank-range";

const base = { desde: "", hasta: "", rango: "", state: "" as const, today: "2026-12-09" };

describe("monthRange", () => {
  it("da el mes completo", () => {
    expect(monthRange("2026-12-09")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2026-03-31", 1)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });
  it("cruza de año", () => {
    expect(monthRange("2027-01-15", 1)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2026-02-10", 2)).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });
  it("respeta los años bisiestos", () => {
    expect(monthRange("2028-03-10", 1).to).toBe("2028-02-29");
  });
});

describe("resolveRange", () => {
  it("sin nada, abre el mes en curso", () => {
    expect(resolveRange(base)).toEqual({ from: "2026-12-01", to: "2026-12-31", defaulted: true });
  });
  it("respeta las fechas elegidas", () => {
    expect(resolveRange({ ...base, desde: "2026-10-01" })).toEqual({ from: "2026-10-01", to: "", defaulted: false });
    expect(resolveRange({ ...base, hasta: "2026-10-31" })).toEqual({ from: "", to: "2026-10-31", defaulted: false });
  });
  it("«todo» quita el límite", () => {
    expect(resolveRange({ ...base, rango: "todo" })).toEqual({ from: "", to: "", defaulted: false });
  });
  it("«Sin conciliar» no tiene límite por defecto, pero sí respeta fechas elegidas", () => {
    expect(resolveRange({ ...base, state: "pending" })).toEqual({ from: "", to: "", defaulted: false });
    expect(resolveRange({ ...base, state: "cheques" })).toEqual({ from: "", to: "", defaulted: false });
    expect(resolveRange({ ...base, state: "unlinked" })).toEqual({ from: "", to: "", defaulted: false });
    expect(resolveRange({ ...base, state: "pending", desde: "2026-11-01" }).from).toBe("2026-11-01");
  });
  it("«Conciliados» sí abre el mes en curso", () => {
    expect(resolveRange({ ...base, state: "done" }).defaulted).toBe(true);
  });
});
