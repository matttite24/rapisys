// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExportBarButton } from "./export-bar-button";
import { downloadFile } from "@/lib/download-file";

vi.mock("@/lib/download-file", () => ({ downloadFile: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() } }));
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

it("sin columnas descarga directo", async () => {
  vi.mocked(downloadFile).mockResolvedValue(undefined);
  render(<ExportBarButton href="/o/contratos/c/revision/items/excel" filename="items.xlsx" title="Exportar" />);
  fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
  await waitFor(() => expect(downloadFile).toHaveBeenCalledWith("/o/contratos/c/revision/items/excel", "items.xlsx"));
});

it("con columnas abre el modal para elegirlas en vez de descargar", () => {
  render(<ExportBarButton columns="consolidated" href="/o/contratos/c/revision/consolidado/excel" filename="cobro.xlsx" title="Exportar" />);
  fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(downloadFile).not.toHaveBeenCalled();
});

it("con PDF ofrece PDF y Excel por separado, y PDF descarga el archivo", async () => {
  vi.mocked(downloadFile).mockResolvedValue(undefined);
  render(<ExportBarButton href="/x/excel" pdfHref="/x/pdf" filename="x.xlsx" title="Exportar a Excel" />);
  expect(screen.getByRole("button", { name: "Excel" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "PDF" }));
  await waitFor(() => expect(downloadFile).toHaveBeenCalledWith("/x/pdf", "x.pdf"));
});

it("con columnas el modal ofrece PDF con las columnas elegidas", async () => {
  vi.mocked(downloadFile).mockResolvedValue(undefined);
  localStorage.clear();
  render(<ExportBarButton columns="delivery" href="/x/excel" pdfHref="/x/pdf?entrega=d1" filename="x.xlsx" title="Exportar" />);
  fireEvent.click(screen.getByRole("button", { name: "Exportar" }));
  fireEvent.click(screen.getByRole("button", { name: "Ninguna" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Descripción" }));
  fireEvent.click(screen.getByRole("button", { name: "PDF" }));
  await waitFor(() => expect(downloadFile).toHaveBeenCalledWith("/x/pdf?entrega=d1&cols=desc", "reporte.pdf"));
});
