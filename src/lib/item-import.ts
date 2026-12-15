// Importación de items a la bodega: lógica pura (sin red ni pantalla). El archivo llega como una cuadrícula de texto (CSV o Excel);
// aquí se elige la fila de encabezados, se concilia cada columna del archivo con un campo del item (u «omitir»), se arma y valida
// cada fila, y se detectan los repetidos dentro del mismo archivo. Lo que ya existe en la bodega lo decide el servidor
// (items_import_match) y lo que se guarda, import_items.

import { PART_LABELS } from "@/lib/items";
import { upperText } from "@/lib/upper";

export type Grid = string[][];

export type Target =
  | "name" | "tdrName" | "sku" | "internalCode" | "part1" | "part2" | "part3" | "barcode"
  | "description" | "unit" | "retail" | "line" | "category" | "margin" | "quantity" | "cost";

type Kind = "text" | "code" | "money" | "percent" | "quantity";

// Campos de un item que se pueden cargar, en el orden en que se ofrecen.
export const TARGETS: { key: Target; label: string; kind: Kind; max?: number; required?: boolean; hint?: string; aliases: string[] }[] = [
  { key: "name", label: "Nombre", kind: "text", max: 300, required: true, aliases: ["nombre", "producto", "item", "articulo", "nombre del producto", "nombre producto"] },
  { key: "tdrName", label: "Nombre TDR", kind: "text", max: 300, aliases: ["nombre tdr", "tdr", "nombre segun tdr"] },
  { key: "sku", label: "SKU", kind: "code", max: 60, hint: "Único en la bodega", aliases: ["sku"] },
  { key: "internalCode", label: "Código interno", kind: "code", max: 60, aliases: ["codigo interno", "codigo", "cod interno", "cod"] },
  { key: "part1", label: PART_LABELS[0], kind: "code", max: 60, aliases: ["numero de parte", "no de parte", "n de parte", "part number", "parte", "numero de parte 1", "n de parte 1", "original", "parte original", "referencia del fabricante", "referencia", "ref", "oem"] },
  { key: "part2", label: PART_LABELS[1], kind: "code", max: 60, aliases: ["numero de parte 2", "n de parte 2", "referencia 2", "alterno", "parte alterna"] },
  { key: "part3", label: PART_LABELS[2], kind: "code", max: 60, aliases: ["numero de parte 3", "n de parte 3", "referencia 3", "adicional", "parte adicional"] },
  { key: "barcode", label: "Código de barras", kind: "code", max: 60, aliases: ["codigo de barras", "barras", "ean", "upc"] },
  { key: "description", label: "Descripción", kind: "text", max: 2000, aliases: ["descripcion", "detalle", "especificaciones"] },
  { key: "unit", label: "Unidad", kind: "text", max: 30, aliases: ["unidad de medida", "unidad", "um", "u m", "medida"] },
  { key: "retail", label: "Precio al por menor", kind: "money", hint: "Dólares", aliases: ["precio al por menor", "pvp", "precio de venta", "precio venta", "precio"] },
  { key: "line", label: "Línea", kind: "text", max: 100, aliases: ["linea", "linea de producto", "marca"] },
  { key: "category", label: "Categoría", kind: "text", max: 100, hint: "Se crea si no existe", aliases: ["categoria", "grupo", "familia"] },
  { key: "margin", label: "Margen %", kind: "percent", hint: "0 a 1000", aliases: ["margen", "margen %", "margen de utilidad", "utilidad %"] },
  { key: "quantity", label: "Cantidad", kind: "quantity", hint: "Inventario inicial", aliases: ["cantidad", "existencia", "existencias", "stock", "stock inicial", "inventario", "inventario inicial"] },
  { key: "cost", label: "Costo de compra", kind: "money", hint: "Dólares, por unidad, sin IVA", aliases: ["costo de compra", "precio de compra", "costo", "costo unitario", "precio compra", "costo compra", "p compra"] },
];
export const TARGET_BY_KEY = Object.fromEntries(TARGETS.map((t) => [t.key, t])) as Record<Target, (typeof TARGETS)[number]>;

export const MAX_IMPORT_ROWS = 2000;

// Columna del archivo → campo (null = omitir).
export type Mapping = (Target | null)[];

const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[º°.#:]/g, " ").replace(/\s+/g, " ").trim();

const ALIAS = new Map<string, Target>(TARGETS.flatMap((t) => [t.label, ...t.aliases].map((a) => [norm(a), t.key] as const)));
export const targetFor = (header: string): Target | null => ALIAS.get(norm(header)) ?? null;

// Letra de la columna como en Excel (A, B, …, Z, AA).
export function columnLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// Cuadrícula pareja: todas las filas con el mismo número de celdas, sin filas vacías ni columnas vacías al final.
export function normalizeGrid(grid: Grid): Grid {
  const rows = grid.map((r) => r.map((c) => String(c ?? "").replace(/\s+/g, " ").trim())).filter((r) => r.some(Boolean));
  let width = 0;
  for (const r of rows) for (let i = r.length - 1; i >= 0; i--) if (r[i]) { width = Math.max(width, i + 1); break; }
  return rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
}

// Fila de encabezados más probable: la primera (de las 15 primeras) con al menos dos nombres de campo conocidos; si no, la primera.
export function guessHeaderRow(grid: Grid): number {
  for (let i = 0; i < Math.min(grid.length, 15); i++) {
    if (grid[i].filter((c) => targetFor(c)).length >= 2) return i;
  }
  return 0;
}

// Conciliación automática: cada encabezado conocido va a su campo; un campo no se repite (gana la primera columna).
export function guessMapping(header: string[]): Mapping {
  const used = new Set<Target>();
  return header.map((h) => {
    const t = targetFor(h);
    if (!t || used.has(t)) return null;
    used.add(t);
    return t;
  });
}

// Encabezados de la tabla: los del archivo o, sin fila de encabezados, «Columna A», «Columna B»…
export function headersOf(grid: Grid, headerRow: number | null): string[] {
  const width = grid[0]?.length ?? 0;
  return Array.from({ length: width }, (_, i) => (headerRow !== null && grid[headerRow]?.[i]) || `Columna ${columnLetter(i)}`);
}

// Dinero en centavos: acepta «1.234,56», «1,234.56», «$ 12», «12,5». null = vacío; NaN = no es un monto.
export function parseMoney(text: string): number | null {
  let s = text.replace(/[$\s]|USD/gi, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    // El separador que va al final es el decimal; el otro, de miles.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma > -1) {
    // Solo comas: decimal si lleva 1 o 2 cifras después de la última; si no, de miles.
    s = /,\d{1,2}$/.test(s) && s.split(",").length === 2 ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (lastDot > -1 && s.split(".").length > 2) {
    s = s.replace(/\./g, "");
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
  const v = Math.round(Number(s) * 100);
  return v < 0 ? NaN : v;
}

// Porcentaje: «40», «40%», «40,5 %», y también «0,4» o «0.4» como 40 %. null = vacío; NaN = no es un porcentaje válido.
export function parsePercent(text: string): number | null {
  const s = text.replace(/[%\s]/g, "").replace(",", ".");
  if (!s) return null;
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  const n = Number(s);
  const v = n > 0 && n < 1 && text.indexOf("%") === -1 ? n * 100 : n;
  return v > 1000 ? NaN : Math.round(v * 100) / 100;
}

// Cantidad: «12», «12,5», «1.250,5». null = vacío o cero (no hay nada que cargar); NaN = no es una cantidad válida.
export function parseQuantity(text: string): number | null {
  let s = text.replace(/\s/g, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (lastComma > -1) s = /,\d{1,2}$/.test(s) && s.split(",").length === 2 ? s.replace(",", ".") : s.replace(/,/g, "");
  else if (s.split(".").length > 2) s = s.replace(/\./g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
  const v = Math.round(Number(s) * 100) / 100;
  if (v < 0 || v >= 1e10) return NaN;
  return v === 0 ? null : v;
}

// Fila lista para revisar y enviar. `line` = número de fila en el archivo (1 = la primera), para que el usuario la encuentre.
export type ItemRow = {
  line: number;
  name: string; tdrName: string; sku: string; internalCode: string; parts: string[]; barcode: string;
  description: string; unit: string; line_: string; category: string;
  retailCents: number | null; margin: number | null;
  // Inventario inicial: unidades y costo por unidad (centavos). Solo se cargan si hay cantidad.
  quantity: number | null; costCents: number | null;
  // Campos que trae la fila (no vacíos): al actualizar un item que ya existe, solo estos se tocan.
  filled: Target[];
  error?: string;
};

const MONEY_MAX = 10_000_000_000;

// Arma y valida las filas: todo en mayúsculas (como el resto de la bodega), los números de parte sin repetir, los montos en centavos.
export function buildRows(grid: Grid, headerRow: number | null, mapping: Mapping): ItemRow[] {
  const start = headerRow === null ? 0 : headerRow + 1;
  const col = new Map<Target, number>();
  mapping.forEach((t, i) => { if (t && !col.has(t)) col.set(t, i); });
  const rows: ItemRow[] = [];
  for (let r = start; r < grid.length; r++) {
    const cells = grid[r];
    const raw = (t: Target) => (col.has(t) ? (cells[col.get(t)!] ?? "").trim() : "");
    const txt = (t: Target) => upperText(raw(t));
    const parts = [...new Set([txt("part1"), txt("part2"), txt("part3")].filter(Boolean))];
    const retail = parseMoney(raw("retail"));
    const margin = parsePercent(raw("margin"));
    const quantity = parseQuantity(raw("quantity"));
    const cost = parseMoney(raw("cost"));
    const row: ItemRow = {
      line: r + 1,
      name: txt("name"), tdrName: txt("tdrName"), sku: txt("sku"), internalCode: txt("internalCode"), parts, barcode: txt("barcode"),
      description: txt("description"), unit: txt("unit"), line_: txt("line"), category: txt("category"),
      retailCents: Number.isNaN(retail) ? null : retail, margin: Number.isNaN(margin) ? null : margin,
      quantity: quantity === null || Number.isNaN(quantity) ? null : quantity, costCents: cost === null || Number.isNaN(cost) ? null : cost,
      filled: TARGETS.filter((t) => col.has(t.key) && raw(t.key) !== "").map((t) => t.key),
    };
    const tooLong = TARGETS.find((t) => t.max && raw(t.key).length > t.max);
    if (!row.name) row.error = "Falta el nombre.";
    else if (tooLong) row.error = `«${tooLong.label}» pasa de ${tooLong.max} caracteres.`;
    else if (Number.isNaN(retail) || (retail !== null && retail > MONEY_MAX)) row.error = `El precio «${raw("retail")}» no es un monto válido.`;
    else if (Number.isNaN(quantity)) row.error = `La cantidad «${raw("quantity")}» no es válida.`;
    else if (Number.isNaN(cost) || (cost !== null && cost > MONEY_MAX)) row.error = `El costo «${raw("cost")}» no es un monto válido.`;
    else if (cost !== null && cost > 0 && quantity === null) row.error = "Trae costo pero no cantidad: sin cantidad no hay inventario al que ponerle costo.";
    else if (Number.isNaN(margin)) row.error = `El margen «${raw("margin")}» no es válido (0 a 1000 %).`;
    rows.push(row);
  }
  return rows;
}

// Clave de un item para hallar repetidos: el SKU; si no hay, el código interno; luego el código de barras; si no, el nombre.
const keyNorm = (s: string) => s.toUpperCase().replace(/[\s\-_.\/]+/g, "");
export function rowKey(r: Pick<ItemRow, "sku" | "internalCode" | "barcode" | "name">): string {
  if (r.sku) return `S:${keyNorm(r.sku)}`;
  if (r.internalCode) return `I:${keyNorm(r.internalCode)}`;
  if (r.barcode) return `B:${keyNorm(r.barcode)}`;
  return `N:${keyNorm(r.name)}`;
}

// Repetidos dentro del archivo: por cada fila, el índice de la primera con la misma clave (o null si es la primera / única).
// Además, dos filas con el mismo SKU chocarían en la bodega aunque su clave principal fuera otra.
export function findRepeats(rows: ItemRow[]): (number | null)[] {
  const first = new Map<string, number>();
  const bySku = new Map<string, number>();
  return rows.map((r, i) => {
    // Una fila con problema no se importa: no puede ser «la primera» de la que otras sean repetidas.
    if (!r.name || r.error) return null;
    const k = rowKey(r);
    const prev = first.get(k) ?? (r.sku ? bySku.get(keyNorm(r.sku)) : undefined);
    if (!first.has(k)) first.set(k, i);
    if (r.sku && !bySku.has(keyNorm(r.sku))) bySku.set(keyNorm(r.sku), i);
    return prev ?? null;
  });
}

// Qué hacer con una fila. create = item nuevo; stock = solo agregar un lote al item que ya existe; fill = además completar sus datos
// vacíos; replace = reemplazar sus
// datos con los del archivo (las celdas vacías no borran nada); skip = no importar.
export type RowAction = "create" | "stock" | "fill" | "replace" | "skip";
export type Existing = { id: string; name: string; sku: string | null; hasStock?: boolean; by: "sku" | "internal_code" | "barcode" | "part" | "name" };
export const MATCH_LABEL: Record<Existing["by"], string> = {
  sku: "mismo SKU", internal_code: "mismo código interno", barcode: "mismo código de barras", part: "mismo n.º de parte", name: "mismo nombre",
};

// Lo que va al servidor por cada fila (solo los campos que trae la fila; null = no tocar).
export type ImportPayload = {
  i: number; mode: "create" | "stock" | "fill" | "replace"; id: string | null;
  name: string; tdr_name: string | null; sku: string | null; internal_code: string | null; barcode: string | null;
  part_numbers: string[] | null; description: string | null; unit: string | null; line: string | null; category: string | null;
  retail_price_cents: number | null; margin_percent: number | null;
  stock_qty: number | null; stock_cost_cents: number | null;
  // Opción de toda la importación: sumar la cantidad como lote nuevo aunque el item ya tenga inventario; la nota identifica el archivo.
  stock_add_existing?: boolean; stock_note?: string;
};

export function payloadOf(i: number, r: ItemRow, action: Exclude<RowAction, "skip">, existingId: string | null): ImportPayload {
  const has = (t: Target) => r.filled.includes(t);
  const or = (t: Target, v: string) => (has(t) && v ? v : null);
  return {
    i, mode: action, id: action === "create" ? null : existingId,
    name: r.name,
    tdr_name: or("tdrName", r.tdrName), sku: or("sku", r.sku), internal_code: or("internalCode", r.internalCode), barcode: or("barcode", r.barcode),
    part_numbers: r.parts.length ? r.parts.slice(0, 3) : null,
    description: or("description", r.description), unit: or("unit", r.unit), line: or("line", r.line_), category: or("category", r.category),
    retail_price_cents: has("retail") ? r.retailCents : null, margin_percent: has("margin") ? r.margin : null,
    stock_qty: r.quantity, stock_cost_cents: r.quantity !== null ? r.costCents : null,
  };
}

// Reporte del resultado en CSV (separado por punto y coma, para Excel en español).
export function resultCsv(rows: { line: number; name: string; sku: string; result: string; detail: string }[]): string {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return ["Fila;Nombre;SKU;Resultado;Detalle", ...rows.map((r) => [r.line, r.name, r.sku, r.result, r.detail].map(esc).join(";"))].join("\n") + "\n";
}

// Plantilla con los encabezados que la importación reconoce sola.
export const TEMPLATE = TARGETS.map((t) => t.label).join(";") + "\n";
