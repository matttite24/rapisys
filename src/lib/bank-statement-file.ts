// Archivo del estado de cuenta → tabla de celdas. El banco exporta una tabla HTML con extensión .xls: Excel la abre, pero no es un
// libro de Excel de verdad. Se reconoce por su contenido, no por la extensión: HTML, .xlsx (lo lee el servidor) o CSV.
import { readSheet } from "@/lib/sheet-actions";
import { splitCsv } from "@/lib/item-csv";

const MAX_BYTES = 4 * 1024 * 1024;

// Celdas de todas las tablas del HTML, fila por fila (una fila de la tabla = una fila del resultado).
export function gridFromHtml(html: string): string[][] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return Array.from(doc.querySelectorAll("tr")).map((tr) => Array.from(tr.querySelectorAll("td, th")).map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim()));
}

export async function readStatementFile(file: File): Promise<string[][]> {
  if (file.size > MAX_BYTES) throw new Error("El archivo pasa de 4 MB.");
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  // .xlsx es un zip («PK»).
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const fd = new FormData();
    fd.set("file", file);
    const res = await readSheet(fd);
    if (!res.rows) throw new Error(res.error ?? "No se pudo leer el archivo.");
    return res.rows;
  }
  // .xls binario antiguo (OLE2): no se puede leer aquí.
  if (head[0] === 0xd0 && head[1] === 0xcf) {
    throw new Error("Este .xls es el formato antiguo de Excel. Ábrelo y guárdalo como .xlsx, o descarga el estado de cuenta otra vez del banco.");
  }
  const text = await file.text();
  if (/<t[dr][\s>]/i.test(text)) return gridFromHtml(text);
  return splitCsv(text);
}
