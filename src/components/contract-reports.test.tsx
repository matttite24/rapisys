// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractReports } from "./contract-reports";
import { downloadFile } from "@/lib/download-file";

vi.mock("@/lib/download-file", () => ({ downloadFile: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() } }));

const deliveries = [{ id: "d2", number: 2, date: "2026-11-09" }, { id: "d1", number: 1, date: "2026-11-08" }];
const base = "/org/contratos/c1";
beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });
afterEach(() => { cleanup(); });

const openReport = (title: RegExp) => {
  render(<ContractReports base={base} deliveries={deliveries} />);
  fireEvent.click(screen.getByRole("button", { name: title }));
  return screen.getByRole("dialog");
};

describe("reportes del proceso", () => {
  it("lista cada reporte con su explicación", () => {
    render(<ContractReports base={base} deliveries={deliveries} />);
    for (const t of ["Reporte de todas las entregas", "Reporte de una entrega", "Hoja de una entrega", "Facturas y pagos", "Cuentas por pagar", "Compras por producto", "Gastos y anticipos", "Utilidad del proceso", "Costo por activo", "Estado de abastecimiento", "Ítems entregados"]) {
      expect(screen.getByRole("button", { name: new RegExp(t) })).toBeTruthy();
    }
  });

  it("el reporte de una entrega pide elegirla antes de generar", async () => {
    const dialog = openReport(/Reporte de una entrega/);
    const generate = within(dialog).getByRole("button", { name: "Excel" }) as HTMLButtonElement;
    expect(generate.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "d1" } });
    expect(generate.disabled).toBe(false);
    fireEvent.click(generate);
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(`${base}/revision/entrega/d1/excel`, "reporte-de-entrega.xlsx"));
  });

  it("el consolidado manda solo las entregas y columnas elegidas", async () => {
    const dialog = openReport(/Reporte de todas las entregas/);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /ENT-001/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Ninguna" }));
    expect((within(dialog).getByRole("button", { name: "Excel" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Descripción" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Excel" }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(`${base}/revision/consolidado/excel?entregas=d1&cols=desc`, "reporte-de-entregas.xlsx"));
  });

  it("facturas y pagos filtra por estado de pago", async () => {
    const dialog = openReport(/Facturas y pagos/);
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Estado de pago" }), { target: { value: "pending" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Excel" }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(`${base}/compras/excel?estado=pending`, "facturas-y-pagos.xlsx"));
  });

  const pickDay5 = (dialog: HTMLElement) => {
    fireEvent.click(within(dialog).getByLabelText("Desde (opcional)"));
    const day = screen.getAllByRole("gridcell").find((c) => c.textContent === "5" && !c.hasAttribute("data-outside"))!;
    fireEvent.click(within(day).getByRole("button"));
  };

  it("gastos y anticipos manda el rango de fechas (selector del sistema) a su ruta", async () => {
    const dialog = openReport(/Gastos y anticipos/);
    // Las fechas usan el selector del sistema (calendario), no el campo de fecha del navegador.
    expect(dialog.querySelector('input[type="date"]')).toBeNull();
    pickDay5(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Excel" }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${base}/reportes/gastos-anticipos/excel\\?desde=\\d{4}-\\d{2}-05$`)), "gastos-y-anticipos.xlsx"));
  });

  it("la fecha elegida se puede quitar", async () => {
    const dialog = openReport(/Gastos y anticipos/);
    pickDay5(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Quitar la fecha inicial" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Excel" }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(`${base}/reportes/gastos-anticipos/excel`, "gastos-y-anticipos.xlsx"));
  });

  it("PDF descarga el archivo con lo elegido en el panel", async () => {
    const dialog = openReport(/Reporte de una entrega/);
    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "d1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ninguna" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Descripción" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(`${base}/reportes/cobro-entrega/pdf?entrega=d1&cols=desc`, "reporte-de-entrega.pdf"));
  });

  it("un reporte sin parámetros se genera directo", async () => {
    const dialog = openReport(/Ítems entregados/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Excel" }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(`${base}/revision/items/excel`, "items-entregados.xlsx"));
  });
});
