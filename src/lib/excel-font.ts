import type ExcelJS from "exceljs";

// Fuente de los reportes de Excel: Arial viene en Windows y en Mac, así que se ve igual en ambos (Calibri/Aptos dependen de Office).
export const EXCEL_FONT = "Arial";

// Pone la fuente a todas las celdas con valor o formato, conservando negrita, cursiva, tamaño y color. Se llama justo antes de guardar.
export function applyExcelFont(wb: ExcelJS.Workbook, name = EXCEL_FONT) {
  wb.eachSheet((ws) => {
    ws.eachRow({ includeEmpty: true }, (row) => {
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.font = { size: 10, ...cell.font, name };
      });
    });
  });
}
