// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { downloadFile } from "@/lib/download-file";
import { ReportGrid } from "./report-grid";

vi.mock("@/lib/download-file", () => ({ downloadFile: vi.fn(async () => undefined) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const doc = {
  title: "Prueba", info: [],
  sheets: [{ name: "H", title: "Hoja", cols: [{ title: "Proveedor", width: 10 }, { title: "Monto", width: 10, fmt: "usd" as const, total: true }], rows: [["Sur", 10000], ["Norte", 2500]] }],
};
beforeEach(() => localStorage.clear());
afterEach(cleanup);
const show = () => render(<ReportGrid doc={doc} report="r" scope="c1" exportBase="/o/reportes/r" query="desde=2026-11-01" />);

it("filtra, recalcula el total y recuerda la vista al volver", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: /Agregar filtro/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Valor" }), { target: { value: "sur" } });
  expect(screen.getByText("1 de 2 filas")).toBeTruthy();
  expect(within(screen.getByRole("table")).queryByText("Norte")).toBeNull();
  cleanup();
  show();
  expect(screen.getByText("1 de 2 filas")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Restablecer" }));
  expect(screen.getByText("2 filas")).toBeTruthy();
});

it("oculta una columna y guarda la vista con nombre", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: /Columnas/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Monto" }));
  expect(screen.queryByRole("columnheader", { name: "Monto", hidden: true })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Mis vistas/, hidden: true }));
  fireEvent.change(screen.getByRole("textbox", { name: "Nombre de la vista" }), { target: { value: "Corta" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  fireEvent.click(screen.getByRole("button", { name: "Restablecer", hidden: true }));
  expect(screen.getByRole("columnheader", { name: "Monto", hidden: true })).toBeTruthy();
  if (!screen.queryByRole("button", { name: "Corta" })) fireEvent.click(screen.getByRole("button", { name: /Mis vistas/, hidden: true }));
  fireEvent.click(screen.getByRole("button", { name: "Corta" }));
  expect(screen.queryByRole("columnheader", { name: "Monto", hidden: true })).toBeNull();
});

it("exporta lo que se ve, con el período del reporte", async () => {
  show();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "sur" } });
  fireEvent.click(screen.getByRole("button", { name: "Excel" }));
  const url = new URL(vi.mocked(downloadFile).mock.calls[0][0], "http://x");
  expect(url.pathname).toBe("/o/reportes/r/excel");
  expect([url.searchParams.get("desde"), url.searchParams.get("hoja"), JSON.parse(url.searchParams.get("vista")!).search]).toEqual(["2026-11-01", "H", "sur"]);
  await screen.findByRole("button", { name: "Excel" });
});
