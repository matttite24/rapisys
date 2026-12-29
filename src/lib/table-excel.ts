// Motor ÚNICO de Excel de los reportes: cada hoja lleva título, datos del proceso, encabezado fijo, filas, una fila de totales con
// fórmulas (en las columnas que se piden) y notas. Los reportes solo arman columnas y filas (un ReportDoc, ver report-docs): de ese
// mismo documento salen también el PDF (report-pdf) y la página de impresión (report-document), así los tres dicen lo mismo.
import ExcelJS from "exceljs";
import { applyExcelFont } from "@/lib/excel-font";
import { ISO_DATE, isNumericCol } from "@/lib/report-cells";

export type Cell = string | number | null;
export type TableCol = {
  title: string;
  width: number;
  // usd = centavos (se muestran en dólares); int = entero; qty = hasta 2 decimales; pct = porcentaje (0–100); text = texto tal cual;
  // date = fecha ISO (aaaa-mm-dd): en Excel es una fecha de verdad, en el PDF y la impresión se lee «09 nov 2026».
  fmt?: "usd" | "int" | "qty" | "pct" | "text" | "date";
  // Suma de la columna en una fila de totales.
  total?: boolean;
  // Nombre de la columna para las fórmulas («{cost}» en una plantilla apunta a la celda de esta columna).
  key?: string;
  // Fórmula de cada fila con las claves de otras columnas, p. ej. "{final}-{cost}". Solo en Excel y solo en las filas que traen un
  // número en esta columna (un «—» se queda como texto); si falta alguna columna de la plantilla, queda el valor. El valor que trae la
  // fila es el resultado que Excel muestra antes de recalcular (y lo que imprimen el PDF y la página).
  formula?: string;
};
export type TableSheet = {
  name: string;
  title: string;
  cols: TableCol[];
  rows: Cell[][];
  totalLabel?: string;
  // Texto de la hoja cuando no hay filas.
  empty?: string;
  notes?: string[];
  filter?: boolean;
  // Filas en gris y cursiva (índices de `rows`): se listan pero no suman (por ejemplo, líneas sin valor final).
  muted?: number[];
  // Filas en negrita (índices de `rows`): los subtotales de cada grupo.
  strong?: number[];
  // Fila de totales con valores ya calculados (en lugar de sumar las columnas con `total`): para totales que no son una suma.
  totals?: Cell[];
  // Con `totals`: fórmula de Excel de algunas celdas de esa fila, por clave de columna. "SUM" suma la columna; si no, una plantilla con
  // claves de la misma fila de totales ("{final}-{cost}"). Se escribe solo si el total de esa columna es un número.
  totalFormulas?: Record<string, string>;
};
export type TableWorkbook = { info: [string, string][]; sheets: TableSheet[] };

const NUM_FMT = { usd: '"$"#,##0.00', int: "#,##0", qty: "#,##0.##", pct: '0.0"%"', text: "@", date: "dd/mm/yyyy" } as const;
const isRight = isNumericCol;

// Valor de una celda tal como va a Excel: los centavos en dólares y las fechas ISO como fecha (medianoche UTC: no se corre de día).
function excelValue(c: TableCol, v: Cell): ExcelJS.CellValue {
  if (c.fmt === "usd" && typeof v === "number") return v / 100;
  if (c.fmt === "date" && typeof v === "string" && ISO_DATE.test(v)) return new Date(`${v}T00:00:00Z`);
  return v;
}

// Plantilla con {clave} → referencias de celda de la fila `row` (null si alguna clave no es una columna de la hoja).
function resolveFormula(template: string, letters: Map<string, string>, row: number): string | null {
  let missing = false;
  const out = template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const letter = letters.get(key);
    if (!letter) missing = true;
    return `${letter}${row}`;
  });
  return missing ? null : out;
}

export async function buildTableWorkbook({ info, sheets }: TableWorkbook): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Rapisys";
  wb.created = new Date();
  for (const s of sheets) {
    const headRow = 2 + info.length + 1;
    const ws = wb.addWorksheet(s.name, { views: [{ state: "frozen", ySplit: headRow }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.columns = s.cols.map((c) => ({ width: c.width }));
    const n = s.cols.length;
    const lastLetter = ws.getColumn(n).letter;
    if (n > 1) ws.mergeCells(`A1:${lastLetter}1`);
    ws.getCell("A1").value = s.title;
    ws.getCell("A1").font = { bold: true, size: 14 };
    info.forEach(([label, value], i) => {
      const row = ws.getRow(2 + i);
      row.getCell(1).value = label;
      row.getCell(1).font = { bold: true };
      if (n >= 4) ws.mergeCells(`B${2 + i}:${ws.getColumn(Math.min(n, 5)).letter}${2 + i}`);
      row.getCell(2).value = value;
      row.getCell(2).alignment = { horizontal: "left" };
    });
    const head = ws.getRow(headRow);
    s.cols.forEach((c, i) => {
      const cell = head.getCell(i + 1);
      cell.value = c.title;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };
      cell.alignment = { horizontal: isRight(c) ? "right" : "left", vertical: "middle", wrapText: true };
      cell.border = { bottom: { style: "thin" } };
    });

    const first = headRow + 1;
    const muted = new Set(s.muted ?? []);
    const strong = new Set(s.strong ?? []);
    const letters = new Map(s.cols.flatMap((c, i) => (c.key ? [[c.key, ws.getColumn(i + 1).letter] as const] : [])));
    s.rows.forEach((values, r) => {
      const rowNo = first + r;
      const row = ws.getRow(rowNo);
      if (muted.has(r)) row.font = { italic: true, color: { argb: "FF888888" } };
      else if (strong.has(r)) row.font = { bold: true };
      s.cols.forEach((c, i) => {
        const v = values[i] ?? null;
        const cell = row.getCell(i + 1);
        const value = excelValue(c, v);
        const formula = c.formula && typeof v === "number" ? resolveFormula(c.formula, letters, rowNo) : null;
        cell.value = formula ? { formula, result: value as number } : value;
        if (c.fmt) cell.numFmt = NUM_FMT[c.fmt];
        if (!c.fmt || c.fmt === "text" || c.fmt === "date") cell.alignment = { wrapText: true, vertical: "top", horizontal: "left" };
      });
    });

    let next = first + s.rows.length;
    if (s.rows.length === 0 && s.empty) {
      if (n > 1) ws.mergeCells(`A${first}:${lastLetter}${first}`);
      ws.getCell(`A${first}`).value = s.empty;
      ws.getCell(`A${first}`).font = { italic: true, color: { argb: "FF666666" } };
      next = first + 1;
    } else if (s.rows.length > 0) {
      const last = first + s.rows.length - 1;
      if (s.totals) {
        const t = ws.getRow(last + 1);
        s.cols.forEach((c, i) => {
          const v = s.totals![i] ?? null;
          const template = c.key && typeof v === "number" ? s.totalFormulas?.[c.key] : undefined;
          const letter = ws.getColumn(i + 1).letter;
          const formula = template === "SUM" ? `SUM(${letter}${first}:${letter}${last})` : template ? resolveFormula(template, letters, last + 1) : null;
          const value = excelValue(c, v);
          t.getCell(i + 1).value = formula ? { formula, result: value as number } : value;
          if (c.fmt && typeof v === "number") t.getCell(i + 1).numFmt = NUM_FMT[c.fmt];
          t.getCell(i + 1).font = { bold: true };
          t.getCell(i + 1).border = { top: { style: "medium" } };
        });
        next = last + 2;
      } else if (s.cols.some((c) => c.total)) {
        const t = ws.getRow(last + 1);
        t.getCell(1).value = s.totalLabel ?? "Total";
        s.cols.forEach((c, i) => {
          if (!c.total) return;
          const letter = ws.getColumn(i + 1).letter;
          const sum = s.rows.reduce((acc, row) => acc + (typeof row[i] === "number" ? (row[i] as number) : 0), 0);
          t.getCell(i + 1).value = { formula: `SUM(${letter}${first}:${letter}${last})`, result: c.fmt === "usd" ? sum / 100 : sum };
          t.getCell(i + 1).numFmt = NUM_FMT[c.fmt ?? "int"];
        });
        for (let c = 1; c <= n; c++) {
          t.getCell(c).font = { bold: true };
          t.getCell(c).border = { top: { style: "medium" } };
        }
        next = last + 2;
      } else next = last + 1;
      if (s.filter !== false && s.rows.length > 1) ws.autoFilter = { from: { row: headRow, column: 1 }, to: { row: last, column: n } };
    }
    (s.notes ?? []).forEach((text, i) => {
      const r = next + 1 + i;
      if (n > 1) ws.mergeCells(`A${r}:${lastLetter}${r}`);
      const c = ws.getCell(`A${r}`);
      c.value = text;
      c.font = { italic: true, color: { argb: "FF666666" } };
      c.alignment = { wrapText: true, vertical: "top" };
      ws.getRow(r).height = Math.max(16, Math.ceil(text.length / (s.cols.reduce((a, x) => a + x.width, 0) * 1.1)) * 15);
    });
  }
  applyExcelFont(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
