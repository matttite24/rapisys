import { describe, expect, it } from "vitest";
import { movementDateMessage } from "@/lib/movement-date";

describe("fecha de un movimiento de factura", () => {
  it("no puede ser anterior a la emisión", () => {
    expect(movementDateMessage("2026-12-09", "2026-12-10")).toBe("La fecha no puede ser anterior a la emisión de la factura (10/12/2026).");
  });
  it("el mismo día o después sirve, y sin fecha de factura no se valida", () => {
    expect(movementDateMessage("2026-12-10", "2026-12-10")).toBeNull();
    expect(movementDateMessage("2026-12-21", "2026-12-10")).toBeNull();
    expect(movementDateMessage("2026-12-01", null)).toBeNull();
  });
});
