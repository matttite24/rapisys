import { describe, expect, it } from "vitest";
import { coveredCents, isLinkKind } from "./bank-links";

describe("bank-links", () => {
  it("reconoce los destinos de un enlace", () => {
    for (const k of ["payment", "advance", "expense", "purchase"]) expect(isLinkKind(k)).toBe(true);
    expect(isLinkKind("collection")).toBe(false);
    expect(isLinkKind("")).toBe(false);
  });

  it("suma lo libre de varios movimientos", () => {
    expect(coveredCents([{ free_cents: 40000 }, { free_cents: 10000 }])).toBe(50000);
    expect(coveredCents([])).toBe(0);
  });

  it("no pasa del tope que se da", () => {
    expect(coveredCents([{ free_cents: 40000 }, { free_cents: 30000 }], 50000)).toBe(50000);
    expect(coveredCents([{ free_cents: 10000 }], 50000)).toBe(10000);
    expect(coveredCents([{ free_cents: 10000 }], -5)).toBe(0);
  });
});
