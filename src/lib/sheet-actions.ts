"use server";

import type ExcelJS from "exceljs";
import { requireUser } from "@/lib/auth";
import { loadXlsx } from "@/lib/xlsx-load";

const MAX_BYTES = 4 * 1024 * 1024;
// Filas que se leen como máximo (incluye títulos y encabezados). Si el archivo trae más, se rechaza en vez de cortarlo sin avisar.
const MAX_ROWS = 2100;

// Texto de una celda de Excel: valor, resultado de fórmula, texto con formato o fecha.
function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return String(v.text);
    return "";
  }
  // Sin el ruido binario de los decimales (1006.0899999999999 → 1006.09): leído como monto daría una cifra enorme.
  if (typeof v === "number") return String(Number(v.toPrecision(15)));
  return String(v);
}

// Lee la primera hoja de un .xlsx y la devuelve como filas de texto. Solo lee: no guarda nada.
export async function readSheet(formData: FormData): Promise<{ rows?: string[][]; error?: string }> {
  await requireUser();
  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "No se recibió el archivo." };
  if (file.size > MAX_BYTES) return { error: "El archivo pasa de 4 MB." };
  try {
    const wb = await loadXlsx(await file.arrayBuffer());
    const ws = wb.worksheets[0];
    if (!ws) return { error: "El archivo no tiene hojas." };
    const rows: string[][] = [];
    let tooMany = false;
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= MAX_ROWS) { tooMany = true; return; }
      const cells: string[] = [];
      for (let c = 1; c <= row.cellCount; c++) cells.push(cellText(row.getCell(c).value));
      rows.push(cells);
    });
    if (tooMany) return { error: `El archivo tiene más de ${MAX_ROWS.toLocaleString("es-EC")} filas: divídelo en partes.` };
    return { rows };
  } catch (e) {
    console.error("Leer .xlsx", e);
    return { error: "No se pudo leer el archivo. Verifica que sea un Excel (.xlsx)." };
  }
}
