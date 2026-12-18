import { expect, it } from "vitest";
import { monthOption, recentMonths } from "@/lib/months";

it("da el rango completo del mes, también en año bisiesto", () => {
  expect(monthOption(2026, 11)).toMatchObject({ label: "Diciembre 2026", from: "2026-12-01", to: "2026-12-31" });
  expect(monthOption(2028, 1).to).toBe("2028-02-29");
});

it("lista los últimos meses hacia atrás, cruzando de año", () => {
  const m = recentMonths("2026-02-10", 3);
  expect(m.map((x) => x.value)).toEqual(["2026-02", "2026-01", "2025-12"]);
});
