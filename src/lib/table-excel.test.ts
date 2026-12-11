import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildTableWorkbook, type TableSheet } from "@/lib/table-excel";

async function load(sheets: TableSheet[]) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildTableWorkbook({ info: [["Proceso", "P-1 · Demo"]], sheets })) as unknown as ArrayBuffer);
  return wb;
}
const sheet = (o: Partial<TableSheet>): TableSheet => ({
  name: "Hoja", title: "Título",
  cols: [{ title: "Nombre", width: 20 }, { title: "Monto", width: 14, fmt: "usd", total: true }, { title: "Cant.", width: 8, fmt: "qty", total: true }],
  rows: [["A", 1250, 2], ["B", 750, 3]], ...o,
});

describe("Excel de tablas", () => {
  it("convierte centavos a dólares y suma con fórmulas", async () => {
    const ws = (await load([sheet({})])).getWorksheet("Hoja")!;
    // info en la fila 2; encabezado en la 4; datos desde la 5.
    expect(ws.getCell("B5").value).toBe(12.5);
    expect(ws.getCell("B5").numFmt).toBe('"$"#,##0.00');
    const total = ws.getCell("B7").value as { formula: string; result: number };
    expect(total.formula).toBe("SUM(B5:B6)");
    expect(total.result).toBe(20);
    expect((ws.getCell("C7").value as { result: number }).result).toBe(5);
    expect(ws.getCell("A7").value).toBe("Total");
  });

  it("sin filas muestra el mensaje y no deja la hoja vacía", async () => {
    const ws = (await load([sheet({ rows: [], empty: "Nada que mostrar." })])).getWorksheet("Hoja")!;
    expect(ws.getCell("A5").value).toBe("Nada que mostrar.");
  });

  it("usa Arial en todas las hojas y deja los textos como texto", async () => {
    const wb = await load([sheet({ name: "Uno" }), sheet({ name: "Dos", cols: [{ title: "N.º", width: 12, fmt: "text" }], rows: [["001-001-0007"]] })]);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Uno", "Dos"]);
    expect(wb.getWorksheet("Dos")!.getCell("A1").font?.name).toBe("Arial");
    expect(wb.getWorksheet("Dos")!.getCell("A5").numFmt).toBe("@");
  });
});
