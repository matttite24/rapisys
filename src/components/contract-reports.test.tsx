// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractReports, ReportSheet } from "./contract-reports";
import { downloadFile } from "@/lib/download-file";
import { REPORTS } from "@/lib/reports";

vi.mock("@/lib/download-file", () => ({ downloadFile: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() } }));

const deliveries = [{ id: "d2", number: 2, date: "2026-11-09" }, { id: "d1", number: 1, date: "2026-11-08" }];
const base = "/org/contratos/c1";
beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });
afterEach(() => { cleanup(); });

// El panel de cualquier reporte, también el de los que ya no salen como tarjeta (lo abren los botones «Exportar» de otras pantallas).
const openReport = (title: RegExp) => {
  render(<ReportSheet def={REPORTS.find((r) => title.test(r.title))!} base={base} deliveries={deliveries} onClose={() => {}} />);
  return screen.getByRole("dialog");
};

describe("reportes del proceso", () => {
  it("ofrece las plantillas de la tabla y las tarjetas de lo que la tabla no cubre", () => {
    render(<ContractReports base={base} deliveries={deliveries} />);
    for (const t of ["Ítems comprados", "Facturas", "Pagos y gastos", "Entregas", "Líneas del proceso"]) {
      expect(screen.getByRole("link", { name: new RegExp(`^${t}`) })).toBeTruthy();
    }
    for (const t of ["Reporte de todas las entregas", "Reporte de una entrega", "Hoja de una entrega", "Adquisición y pagos", "Compras por producto", "Utilidad del proceso"]) {
      expect(screen.getByRole("button", { name: new RegExp(t) })).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: /Cuentas por pagar/ })).toBeNull();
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

  const review = (dialog: HTMLElement) => within(dialog).getByRole("link", { name: "Revisar" }).getAttribute("href");

  it("facturas y pagos lleva a revisar con el estado de pago elegido", () => {
    const dialog = openReport(/Facturas y pagos/);
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Estado de pago" }), { target: { value: "pending" } });
    expect(review(dialog)).toBe(`${base}/reportes/facturas-pagos/ver?estado=pending`);
    // La descarga se hace desde la revisión, con los ajustes que haga la persona.
    expect(within(dialog).queryByRole("button", { name: "Excel" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "PDF" })).toBeNull();
  });

  const pickDay5 = (dialog: HTMLElement) => {
    fireEvent.click(within(dialog).getByLabelText("Desde (opcional)"));
    const day = screen.getAllByRole("gridcell").find((c) => c.textContent === "5" && !c.hasAttribute("data-outside"))!;
    fireEvent.click(within(day).getByRole("button"));
  };

  it("gastos y anticipos lleva el rango de fechas (selector del sistema) a la revisión", () => {
    const dialog = openReport(/Gastos y anticipos/);
    // Las fechas usan el selector del sistema (calendario), no el campo de fecha del navegador.
    expect(dialog.querySelector('input[type="date"]')).toBeNull();
    pickDay5(dialog);
    expect(review(dialog)).toMatch(new RegExp(`^${base}/reportes/gastos-anticipos/ver\\?desde=\\d{4}-\\d{2}-05$`));
  });

  it("la fecha elegida se puede quitar", () => {
    const dialog = openReport(/Gastos y anticipos/);
    pickDay5(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Quitar la fecha inicial" }));
    expect(review(dialog)).toBe(`${base}/reportes/gastos-anticipos/ver`);
  });

  it("PDF descarga el archivo con lo elegido en el panel", async () => {
    const dialog = openReport(/Reporte de una entrega/);
    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "d1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ninguna" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Descripción" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith(`${base}/reportes/cobro-entrega/pdf?entrega=d1&cols=desc`, "reporte-de-entrega.pdf"));
  });

  it("un reporte sin parámetros pasa directo a revisar", () => {
    expect(review(openReport(/Ítems entregados/))).toBe(`${base}/reportes/items-entregados/ver`);
  });
});
