// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));
// Las cifras van al pie del shell; aquí se pintan en el lugar para comprobarlas.
vi.mock("@/components/page-shortcuts", async (orig) => ({ ...(await orig<object>()), PageFigures: ({ figures }: { figures: { label: string; value: string }[] }) => <span>{figures.map((f) => `${f.label}: ${f.value}`).join(" | ")}</span> }));
import { DeliveryList, type DeliveryListRow } from "./delivery-list";

const rows: DeliveryListRow[] = [
  { id: "a", number: 1, delivered_on: "2026-11-08", received_by: "José Pérez", listName: "Excavadora", lines: 2, units: 4 },
  { id: "b", number: 2, delivered_on: "2026-10-01", received_by: "Ana", listName: "Camión", lines: 1, units: 2 },
];
afterEach(cleanup);
it("filtra al escribir por código, fecha, lista y persona, sin distinguir acentos", () => {
  render(<DeliveryList org="org" contractId="contract" rows={rows} />);
  const search = screen.getByRole("searchbox", { name: "Buscar entregas" });
  for (const text of ["ENT-001", "2026-11-08", "excavadora", "jose perez", "jose excavadora"]) {
    fireEvent.change(search, { target: { value: text } });
    expect(screen.getByRole("link", { name: "ENT-001" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "ENT-002" })).toBeNull();
    expect(screen.getByText(/^Entregas: 1 de 2/)).toBeTruthy();
  }
  fireEvent.change(search, { target: { value: "camion" } });
  expect(screen.getByRole("link", { name: "ENT-002" })).toBeTruthy();
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getByRole("link", { name: "ENT-001" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "ENT-002" })).toBeTruthy();
});
it("distingue búsqueda sin resultados de lista sin entregas", () => {
  render(<DeliveryList org="org" contractId="contract" rows={rows} />);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "inexistente" } });
  expect(screen.getByRole("status").textContent).toBe("Ninguna entrega coincide con la búsqueda.");
  expect(screen.queryByRole("link", { name: "Ir a Abastecimiento" })).toBeNull();
});
it("filtra por estado: todas, entregadas y anuladas, con su conteo", () => {
  const mixed: DeliveryListRow[] = [...rows, { id: "c", number: 3, delivered_on: "2026-09-01", received_by: null, listName: "Grúa", lines: 1, units: 1, voided: true }];
  render(<DeliveryList org="org" contractId="contract" rows={mixed} />);
  expect(screen.getByRole("button", { name: /Todas/ }).textContent).toContain("3");
  expect(screen.getByRole("button", { name: /Entregadas/ }).textContent).toContain("2");
  expect(screen.getByRole("button", { name: /Anuladas/ }).textContent).toContain("1");
  fireEvent.click(screen.getByRole("button", { name: /Anuladas/ }));
  expect(screen.getByRole("link", { name: "ENT-003" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "ENT-001" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Entregadas/ }));
  expect(screen.getByRole("link", { name: "ENT-001" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "ENT-003" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Todas/ }));
  expect(screen.getByRole("link", { name: "ENT-003" })).toBeTruthy();
});

it("suma el costo de las entregas vigentes que se ven en las cifras del pie", () => {
  const costed: DeliveryListRow[] = [
    { ...rows[0], costCents: 10050, costUnknown: 1 },
    { ...rows[1], costCents: 4000 },
    { id: "c", number: 3, delivered_on: "2026-09-01", received_by: null, listName: "Camión", lines: 1, units: 1, voided: true, costCents: null },
  ];
  render(<DeliveryList org="org" contractId="contract" rows={costed} />);
  expect(screen.getByText(/Costo total: \$140,50/)).toBeTruthy();
});
it("la lista sale sin esperar el costo: las celdas y el total se completan cuando llega", async () => {
  let resolve!: (v: Record<string, { cost_cents: number; unknown: number }>) => void;
  const costs = new Promise<Record<string, { cost_cents: number; unknown: number }>>((r) => { resolve = r; });
  await act(async () => { render(<DeliveryList org="org" contractId="contract" rows={rows} costs={costs} />); });
  expect(screen.getByRole("link", { name: "ENT-001" })).toBeTruthy();
  expect(screen.getByText(/Costo total: …/)).toBeTruthy();
  await act(async () => { resolve({ a: { cost_cents: 10050, unknown: 0 }, b: { cost_cents: 4000, unknown: 0 } }); });
  expect(await screen.findByText(/Costo total: \$140,50/)).toBeTruthy();
  expect(screen.getByText("$100,50")).toBeTruthy();
});
