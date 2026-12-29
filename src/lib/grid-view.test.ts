import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { applyView, describeView, EMPTY_VIEW, filterValue, gridOf, moveCol, readView, viewSheet } from "@/lib/grid-view";
import { formatIso } from "@/lib/dates";
import { buildTableWorkbook } from "@/lib/table-excel";
import type { TableSheet } from "@/lib/table-excel";

const sheet: TableSheet = {
  name: "H", title: "H",
  cols: [{ title: "Fecha", width: 10 }, { title: "Proveedor", width: 10 }, { title: "Monto", width: 10, fmt: "usd", total: true }],
  rows: [[formatIso("2026-11-09"), "Ferretería Sur", 10000], [formatIso("2026-02-10"), "Aceros", 2500], ["", "Aceros", null]],
};
const { cols, rows } = gridOf(sheet);
const run = (v: Partial<typeof EMPTY_VIEW>) => applyView(cols, rows, { ...EMPTY_VIEW, ...v });

describe("vista en pantalla de un reporte", () => {
  it("reconoce fechas escritas y las ordena como fechas, con los vacíos al final", () => {
    expect(cols[0].fmt).toBe("date");
    expect(run({ sort: { col: "Fecha", dir: "asc" } }).rows.map((r) => r.cells[0])).toEqual(["2026-02-10", "2026-11-09", ""]);
    expect(run({ sort: { col: "Fecha", dir: "desc" } }).rows.map((r) => r.cells[0])).toEqual(["2026-11-09", "2026-02-10", ""]);
  });
  it("filtra por texto sin acentos, por monto en dólares y por fecha; el total sigue al filtro", () => {
    expect(run({ filters: [{ col: "Proveedor", op: "contains", value: "ferreteria" }] }).totals.get("Monto")).toBe(10000);
    expect(run({ filters: [{ col: "Monto", op: "lte", value: "25,00" }] }).rows).toHaveLength(1);
    expect(run({ filters: [{ col: "Fecha", op: "gte", value: "2026-11-01" }] }).rows).toHaveLength(1);
    expect(run({ filters: [{ col: "Monto", op: "empty", value: "" }] }).rows).toHaveLength(1);
    // A medio escribir o ilegible no esconde filas.
    expect(filterValue(cols[2], "abc")).toBeNull();
    expect(run({ filters: [{ col: "Monto", op: "gte", value: "abc" }] }).rows).toHaveLength(3);
  });
  it("busca solo en lo visible", () => {
    expect(run({ search: "aceros" }).rows).toHaveLength(2);
    expect(run({ search: "aceros", hidden: ["Proveedor"] }).rows).toHaveLength(0);
  });
  it("agrupa con subtotales", () => {
    expect(run({ group: "Proveedor" }).groups!.map((g) => [g.label, g.rows.length, g.totals.get("Monto")])).toEqual([["Aceros", 2, 2500], ["Ferretería Sur", 1, 10000]]);
  });
  it("reordena columnas y tolera una vista guardada dañada", () => {
    const v = moveCol(cols, EMPTY_VIEW, "Monto", -1);
    expect(applyView(cols, rows, v).cols.map((c) => c.id)).toEqual(["Fecha", "Monto", "Proveedor"]);
    expect(readView({ filters: [null, { col: "x", op: "otro", value: "" }], hidden: 3 })).toEqual(EMPTY_VIEW);
  });
});

describe("exportar la vista", () => {
  const excel = async (s: TableSheet) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildTableWorkbook({ info: [], sheets: [s] })) as unknown as ArrayBuffer);
    return wb.worksheets[0];
  };
  it("lleva solo las columnas y filas de la vista, y el total suma lo filtrado", async () => {
    const view = { ...EMPTY_VIEW, hidden: ["Fecha"], filters: [{ col: "Proveedor", op: "contains" as const, value: "aceros" }] };
    const s = viewSheet(sheet, view);
    expect(s.cols.map((c) => c.title)).toEqual(["Proveedor", "Monto"]);
    expect(s.rows).toEqual([["Aceros", 2500], ["Aceros", null]]);
    expect(s.totals).toEqual(["Total", 2500]);
    expect(describeView(sheet, view)).toEqual([["Filtros de la vista", "Proveedor contiene aceros"]]);
    const cell = (await excel(s)).getCell("B6").value as { formula: string; result: number };
    expect(cell).toMatchObject({ formula: "SUM(B4:B5)", result: 25 });
  });
  it("con grupos pone subtotales y el total no los cuenta dos veces", async () => {
    const s = viewSheet(sheet, { ...EMPTY_VIEW, group: "Proveedor", hidden: ["Fecha", "Proveedor"] });
    expect(s.rows).toEqual([["Aceros (2)", 2500], [null, 2500], [null, null], ["Ferretería Sur (1)", 10000], [null, 10000]]);
    expect(s.strong).toEqual([0, 3]);
    expect((await excel(s)).getCell("B9").value).toBe(125);
  });
});
