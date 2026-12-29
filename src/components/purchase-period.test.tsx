// @vitest-environment jsdom
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PeriodCell, PeriodField } from "./purchase-period";
import { setPurchasePeriod } from "@/lib/purchase-actions";

vi.mock("@/lib/purchase-actions", () => ({ setPurchasePeriod: vi.fn(async () => ({ id: "p1" })) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(cleanup);

function Form({ date }: { date: string }) {
  const [v, setV] = useState("");
  return <PeriodField date={date} value={v} onChange={setV} />;
}

it("una factura del día 4 ofrece cargarla al mes anterior", () => {
  render(<Form date="2026-12-04" />);
  const select = screen.getByRole("combobox") as HTMLSelectElement;
  expect(select.selectedOptions[0].textContent).toBe("Diciembre 2026");
  fireEvent.click(screen.getByRole("button", { name: "Cargar a noviembre 2026" }));
  expect(select.value).toBe("2026-11");
  expect(screen.queryByRole("button")).toBeNull();
});

it("en la lista se cambia y se guarda solo", async () => {
  render(<PeriodCell org="o" contractId="c" purchaseId="p1" number="001" date="2026-12-04" period="" canEdit />);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "2026-11" } });
  await waitFor(() => expect(setPurchasePeriod).toHaveBeenCalledWith("o", "c", "p1", "2026-11"));
});
