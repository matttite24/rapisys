import { describe, expect, it } from "vitest";
import { movementDateMessage, movementMinDate } from "@/lib/movement-date";

describe("fecha de un movimiento de factura", () => {
  it("un pago puede ser hasta 60 días anterior a la emisión", () => {
    expect(movementMinDate("2026-12-10", "payment")).toBe("2026-10-11");
    expect(movementDateMessage("2026-10-11", "2026-12-10", "payment")).toBeNull();
    expect(movementDateMessage("2026-10-10", "2026-12-10", "payment")).toBe("La fecha de pago no puede ser de más de 60 días antes de la emisión de la factura (10/12/2026).");
  });
  it("el margen cruza de año", () => {
    expect(movementMinDate("2027-01-15", "payment")).toBe("2026-11-16");
  });
  it("los demás movimientos no pueden ser anteriores a la emisión", () => {
    for (const kind of ["credit", "discount", "advance", "credit_note"]) {
      expect(movementDateMessage("2026-12-09", "2026-12-10", kind)).toBe("La fecha no puede ser anterior a la emisión de la factura (10/12/2026).");
    }
  });
  it("el mismo día o después sirve, y sin fecha de factura no se valida", () => {
    expect(movementDateMessage("2026-12-10", "2026-12-10", "credit")).toBeNull();
    expect(movementDateMessage("2026-12-21", "2026-12-10", "payment")).toBeNull();
    expect(movementDateMessage("2026-12-01", null, "payment")).toBeNull();
  });
});
