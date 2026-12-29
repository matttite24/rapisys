// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PurchasesExport } from "./purchases-export";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() } }));
// El botón del encabezado se pinta en el lugar para poder pulsarlo.
vi.mock("@/components/header-action", () => ({ HeaderAction: ({ label, onClick }: { label: string; onClick?: () => void }) => <button onClick={onClick}>{label}</button> }));

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });
afterEach(cleanup);

describe("Exportar de Compras", () => {
  it("abre el panel de Facturas y pagos y lleva a revisar con el estado elegido", () => {
    render(<PurchasesExport base="/org/contratos/c1" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Facturas y pagos")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Estado de pago"), { target: { value: "pending" } });
    expect(screen.getByRole("link", { name: "Revisar" }).getAttribute("href")).toBe("/org/contratos/c1/reportes/facturas-pagos/ver?estado=pending");
  });
});
