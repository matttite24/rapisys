// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeliveryActions } from "./delivery-sheet";
import { createDelivery, getDeliverable, type Deliverable } from "@/lib/delivery-actions";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/delivery-actions", () => ({ createDelivery: vi.fn(), getDeliverable: vi.fn() }));
vi.mock("@/components/date-picker", () => ({
  toIsoDate: () => "2026-11-08",
  DatePicker: ({ value, onChange, ...props }: { value: string; onChange: (v: string) => void }) => <input {...props} value={value} onChange={(event) => onChange(event.target.value)} />,
}));
const rows: Deliverable[] = [{
  id: "line", n: 1, partNumber: "REQUEST-1", description: "Ítem solicitado", unit: "unit", quantity: 2, assets: ["Camión Hino"],
  products: [
    { id: "source-a", name: "Producto real A", sku: "SKU-A", partNumbers: ["PART-A"], description: "Original de fábrica", line: "CAT", supplier: "Proveedor A", quantity: 1 },
    { id: "source-b", name: "Producto real B", sku: "SKU-B", partNumbers: ["PART-B"], description: null, line: null, supplier: "Proveedor B", quantity: 1 },
  ],
}];
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });
function openDelivery() {
  render(<DeliveryActions org="org" contractId="contract" listId="list" listName="Excavadora" canAct ready={1} />);
  fireEvent.click(screen.getByRole("button", { name: /Generar entrega/ }));
}

describe("revisión de productos antes de generar entrega", () => {
  it("muestra productos reales y envía la línea completa al confirmar", async () => {
    vi.mocked(getDeliverable).mockResolvedValue(rows);
    vi.mocked(createDelivery).mockResolvedValue({ id: "delivery" });
    openDelivery();
    await screen.findByText("Producto real A");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Ítem solicitado")).toBeTruthy();
    expect(within(dialog).getByText("SKU-A")).toBeTruthy();
    expect(within(dialog).getByText("PART-A")).toBeTruthy();
    expect(within(dialog).getByText("Original de fábrica")).toBeTruthy();
    expect(within(dialog).getByText("Proveedor B")).toBeTruthy();
    expect(within(dialog).getByLabelText("Cantidad de Producto real A: 1")).toBeTruthy();
    // Nada viene marcado: sin elegir líneas no se puede revisar.
    expect((within(dialog).getByRole("checkbox", { name: "Entregar la línea 1" }) as HTMLInputElement).checked).toBe(false);
    expect((within(dialog).getByRole("button", { name: "Revisar entrega" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Entregar la línea 1" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Revisar entrega" }));
    expect(within(dialog).getByRole("table", { name: "Líneas que se entregan" })).toBeTruthy();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Generar entrega y reporte" }));
    await waitFor(() => expect(createDelivery).toHaveBeenCalledWith("org", "contract", "list", { date: "2026-11-08", receivedBy: "", notes: "", lineIds: ["line"] }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/org/contratos/contract/entregas/delivery"));
  });
  it("busca ítems por producto, n.º de parte o proveedor y entrega solo las elegidas", async () => {
    const two: Deliverable[] = [
      ...rows,
      { id: "line2", n: 2, partNumber: "REQUEST-2", description: "Filtro de aceite", unit: "unit", quantity: 1, assets: [],
        products: [{ id: "source-c", name: "Filtro Donaldson", sku: "SKU-C", partNumbers: ["PART-C"], description: null, line: null, supplier: "Distribuidora Sur", quantity: 1 }] },
    ];
    vi.mocked(getDeliverable).mockResolvedValue(two);
    vi.mocked(createDelivery).mockResolvedValue({ id: "delivery" });
    openDelivery();
    await screen.findByText("Producto real A");
    const search = screen.getByRole("searchbox", { name: "Buscar ítems de la entrega" });
    fireEvent.change(search, { target: { value: "donaldson" } });
    expect(screen.queryByText("Producto real A")).toBeNull();
    expect(screen.getByText("Filtro Donaldson")).toBeTruthy();
    fireEvent.change(search, { target: { value: "distribuidora sur" } });
    expect(screen.getByText("Filtro Donaldson")).toBeTruthy();
    fireEvent.change(search, { target: { value: "inexistente" } });
    expect(screen.getByText("Ninguna línea coincide con la búsqueda.")).toBeTruthy();
    // Se marca solo la del resultado de búsqueda; la otra no se cuela.
    fireEvent.change(search, { target: { value: "donaldson" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Entregar la línea 2" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revisar entrega" }));
    expect(screen.queryByText("Producto real A")).toBeNull();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Generar entrega y reporte" }));
    await waitFor(() => expect(createDelivery).toHaveBeenCalled());
    expect(vi.mocked(createDelivery).mock.calls[0]?.[3].lineIds).toEqual(["line2"]);
  });

  it("permite recuperar una carga fallida", async () => {
    vi.mocked(getDeliverable).mockRejectedValueOnce(new Error()).mockResolvedValueOnce(rows);
    openDelivery();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await screen.findByText("Producto real B");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("impide confirmar si faltan productos para revisar", async () => {
    vi.mocked(getDeliverable).mockResolvedValue([{ ...rows[0], products: [] }]);
    openDelivery();
    await screen.findByText("No se encontraron productos asignados. Actualiza antes de entregar.");
    fireEvent.click(screen.getByRole("checkbox", { name: "Entregar la línea 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Revisar entrega" }));
    expect((screen.getByRole("button", { name: "Generar entrega y reporte" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
