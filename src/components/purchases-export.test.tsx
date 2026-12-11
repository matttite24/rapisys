// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PurchasesExport } from "./purchases-export";
import { downloadFile } from "@/lib/download-file";

vi.mock("@/lib/download-file", () => ({ downloadFile: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() } }));
// El botón del encabezado se pinta en el lugar para poder pulsarlo.
vi.mock("@/components/header-action", () => ({ HeaderAction: ({ label, onClick }: { label: string; onClick?: () => void }) => <button onClick={onClick}>{label}</button> }));

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });
afterEach(cleanup);

describe("Exportar de Compras", () => {
  it("abre el panel de Facturas y pagos y descarga el Excel con el estado elegido", async () => {
    render(<PurchasesExport base="/org/contratos/c1" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Facturas y pagos")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Estado de pago"), { target: { value: "pending" } });
    fireEvent.click(screen.getByRole("button", { name: "Excel" }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith("/org/contratos/c1/compras/excel?estado=pending", "facturas-y-pagos.xlsx"));
  });
});
