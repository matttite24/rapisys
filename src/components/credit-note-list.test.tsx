// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/credit-note-actions", () => ({
  deleteCreditNote: vi.fn().mockResolvedValue({ ok: true }),
  getCreditNoteDetail: vi.fn().mockResolvedValue({
    origin: { id: "p1", number: "001-001-000043529", contractId: "c1" },
    applications: [{ id: "a1", amountCents: 10000, movedOn: "2026-09-20", purchaseId: "p2", purchaseNumber: "F-77", contractId: "c1" }],
    xml: { reason: "POR DEVOLUCION DE REPUESTOS", authorization: "1409202604" },
  }),
}));
import { CreditNoteList } from "./credit-note-list";

const notes = [
  { id: "n1", supplierId: "s1", supplierName: "MEGAPARTS SA", number: "001-002-000001089", issuedOn: "2026-09-14", amountCents: 23600, usedCents: 10000, purchaseNumber: "001-001-000043529", notes: "" },
];
afterEach(cleanup);

it("tocar la fila abre el panel con los datos al instante y luego dónde se usó y los datos del SRI", async () => {
  render(<CreditNoteList org="o" notes={notes} canManage />);
  fireEvent.click(screen.getByRole("button", { name: "Ver la nota de crédito 001-002-000001089" }));
  expect(await screen.findByText("Dónde se usó")).toBeTruthy();
  expect(screen.getAllByText(/136[.,]00/).length).toBeGreaterThan(0);
  await waitFor(() => expect(screen.getByText("F-77")).toBeTruthy());
  expect(screen.getByText("POR DEVOLUCION DE REPUESTOS")).toBeTruthy();
  // Usada en parte: no se puede quitar.
  expect(screen.queryByText("Quitar la nota de crédito")).toBeNull();
});

it("el nombre del proveedor sigue llevando a su ficha", () => {
  render(<CreditNoteList org="o" notes={notes} canManage={false} />);
  expect(screen.getByRole("link", { name: "MEGAPARTS SA" }).getAttribute("href")).toBe("/o/proveedores/s1");
});
