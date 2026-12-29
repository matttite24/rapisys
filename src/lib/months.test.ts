import { describe, expect, it } from "vitest";
import { monthLabel, monthOption, periodOptions, recentMonths, suggestsPrevious } from "@/lib/months";

it("da el rango completo del mes, también en año bisiesto", () => {
  expect(monthOption(2026, 11)).toMatchObject({ label: "Diciembre 2026", from: "2026-12-01", to: "2026-12-31" });
  expect(monthOption(2028, 1).to).toBe("2028-02-29");
});

it("lista los últimos meses hacia atrás, cruzando de año", () => {
  const m = recentMonths("2026-02-10", 3);
  expect(m.map((x) => x.value)).toEqual(["2026-02", "2026-01", "2025-12"]);
});

describe("período de una factura", () => {
  it("ofrece el mes siguiente, el de la fecha y los anteriores, cruzando el año", () => {
    expect(periodOptions("2027-01-04").slice(0, 3)).toEqual(["2027-02", "2027-01", "2026-12"]);
    expect(periodOptions("2027-01-04", "2025-03").at(-1)).toBe("2025-03");
  });
  it("sugiere el mes anterior solo al empezar el mes", () => {
    expect(suggestsPrevious("2026-12-04")).toBe(true);
    expect(suggestsPrevious("2026-12-06")).toBe(false);
    expect(monthLabel("2026-11")).toBe("Noviembre 2026");
  });
});
