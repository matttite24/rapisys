// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ReportDocument, showCell } from "./report-document";
import type { ReportDoc } from "@/lib/report-docs";

afterEach(() => { cleanup(); });

const doc: ReportDoc = {
  title: "Facturas y pagos",
  info: [["Proceso", "P-1 · Demo"], ["Cliente", "Cliente"]],
  sheets: [
    {
      name: "Facturas", title: "Facturas de compra", totalLabel: "Total",
      cols: [{ title: "Proveedor", width: 30 }, { title: "N.º", width: 12, fmt: "text" }, { title: "Saldo", width: 12, fmt: "usd", total: true }, { title: "Margen", width: 8, fmt: "pct" }],
      rows: [["Prov A", "001-002", 12550, 30], ["Prov B", "003", 1000, null]],
      muted: [1],
      notes: ["Saldo = lo que falta pagar."],
    },
    { name: "Pagos", title: "Pagos", cols: [{ title: "Monto", width: 10, fmt: "usd" }], rows: [], empty: "Sin pagos registrados." },
  ],
};

it("muestra título, datos del proceso, filas formateadas, totales y notas", () => {
  render(<ReportDocument doc={doc} orgName="Mi empresa" generatedOn="10 dic 2026" />);
  expect(screen.getByRole("heading", { level: 1, name: "Facturas y pagos" })).toBeTruthy();
  expect(screen.getByText("P-1 · Demo")).toBeTruthy();
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Proveedor", "N.º", "Saldo", "Margen"]);
  const rows = within(table).getAllByRole("row");
  // Encabezado, 2 filas y totales.
  expect(rows).toHaveLength(4);
  expect(rows[2].className).toContain("italic");
  expect(rows[3].textContent).toContain("Total");
  expect(rows[3].textContent).toContain(showCell(13550, "usd"));
  expect(screen.getByText("Saldo = lo que falta pagar.")).toBeTruthy();
  // Una hoja sin filas dice por qué.
  expect(screen.getByText("Sin pagos registrados.")).toBeTruthy();
});

it("elige la orientación de la hoja según el número de columnas", () => {
  const { container, unmount } = render(<ReportDocument doc={doc} orgName="" generatedOn="" />);
  expect(container.querySelector("style")!.textContent).toContain("portrait");
  unmount();
  const wide: ReportDoc = { ...doc, sheets: [{ ...doc.sheets[0], cols: Array.from({ length: 8 }, (_, i) => ({ title: `C${i}`, width: 10 })), rows: [] }] };
  const again = render(<ReportDocument doc={wide} orgName="" generatedOn="" />);
  expect(again.container.querySelector("style")!.textContent).toContain("landscape");
});

it("formatea dinero, porcentajes y cantidades", () => {
  expect(showCell(12550, "usd")).toMatch(/125,50|125\.50/);
  expect(showCell(30, "pct")).toBe("30 %");
  expect(showCell(2.5, "qty")).toMatch(/2,5|2\.5/);
  expect(showCell(null, "usd")).toBe("");
  expect(showCell("—", "usd")).toBe("—");
});
