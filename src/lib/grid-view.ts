// Cuentas de la vista en pantalla de un reporte (report-grid): columnas visibles y su orden, filtros, búsqueda, orden, grupos y
// totales, sobre las mismas hojas que van al Excel. Sin React ni navegador: se prueba solo.
import { ISO_DATE, isNumericCol, showCell } from "@/lib/report-cells";
import { parseCents, parseDecimal } from "@/lib/money";
import type { Cell, TableCol, TableSheet } from "@/lib/table-excel";

export type FilterOp = "contains" | "not_contains" | "eq" | "gte" | "lte" | "empty" | "not_empty";
export type GridFilter = { col: string; op: FilterOp; value: string };
export type GridView = {
  // Columnas ocultas y orden elegido, por clave: una columna nueva del reporte aparece sola, al final.
  hidden: string[];
  order: string[];
  filters: GridFilter[];
  sort: { col: string; dir: "asc" | "desc" } | null;
  group: string;
  search: string;
};
export type GridCol = TableCol & { id: string; index: number; sum: boolean };
export type GridRow = { cells: Cell[]; muted: boolean; index: number };
export type GridGroup = { label: string; rows: GridRow[]; totals: Map<string, number> };

export const EMPTY_VIEW: GridView = { hidden: [], order: [], filters: [], sort: null, group: "", search: "" };

export const OP_LABEL: Record<FilterOp, string> = {
  contains: "contiene", not_contains: "no contiene", eq: "es igual a", gte: "desde", lte: "hasta", empty: "está vacío", not_empty: "no está vacío",
};
export const needsValue = (op: FilterOp) => op !== "empty" && op !== "not_empty";
export const opsFor = (c: TableCol): FilterOp[] =>
  isNumericCol(c) || c.fmt === "date" ? ["gte", "lte", "eq", "empty", "not_empty"] : ["contains", "not_contains", "eq", "empty", "not_empty"];

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const isBlank = (v: Cell | undefined) => v === null || v === undefined || v === "" || v === "—";
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

// «09 nov 2026» → 2026-11-09: algunos reportes traen la fecha ya escrita, y así no se puede ordenar ni comparar.
export function shownDateToIso(v: string): string | null {
  const m = /^(\d{2}) (\p{L}{3})\p{L}*\.? (\d{4})$/u.exec(v);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  return m && month >= 0 ? `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[1]}` : null;
}

// Columnas con su clave (el título; si se repite, con número) y filas con las fechas escritas pasadas a fechas de verdad.
export function gridOf(sheet: TableSheet): { cols: GridCol[]; rows: GridRow[] } {
  const seen = new Map<string, number>();
  const muted = new Set(sheet.muted ?? []);
  const dateText = sheet.cols.map((c, i) => {
    if (c.fmt) return false;
    const filled = sheet.rows.map((r) => r[i]).filter((v) => !isBlank(v));
    return filled.length > 0 && filled.every((v) => typeof v === "string" && shownDateToIso(v) !== null);
  });
  const cols = sheet.cols.map((c, index): GridCol => {
    const times = (seen.get(c.title) ?? 0) + 1;
    seen.set(c.title, times);
    const sum = isNumericCol(c) && c.fmt !== "pct" && Boolean(c.total || (c.key && sheet.totalFormulas?.[c.key]));
    return { ...c, fmt: dateText[index] ? "date" : c.fmt, id: times > 1 ? `${c.title} (${times})` : c.title, index, sum };
  });
  const rows = sheet.rows.map((r, index): GridRow => ({
    index, muted: muted.has(index),
    cells: sheet.cols.map((_, i) => (dateText[i] && typeof r[i] === "string" ? (shownDateToIso(r[i] as string) ?? r[i]) : (r[i] ?? null))),
  }));
  return { cols, rows };
}

// Todas las columnas en el orden elegido (las que no están en él, al final y en su orden de siempre).
export function orderedCols(cols: GridCol[], view: GridView): GridCol[] {
  const at = new Map(view.order.map((id, i) => [id, i]));
  return [...cols].sort((a, b) => (at.get(a.id) ?? cols.length + a.index) - (at.get(b.id) ?? cols.length + b.index));
}

// Lo escrito en un filtro, en la unidad de la columna (dinero en centavos); null si no se entiende o está vacío.
export function filterValue(c: TableCol, raw: string): string | number | null {
  const s = raw.trim();
  if (!s) return null;
  if (c.fmt === "date") return ISO_DATE.test(s) ? s : null;
  if (!isNumericCol(c)) return fold(s) || null;
  const sign = s.startsWith("-") ? -1 : 1;
  const abs = s.replace(/^-/, "");
  if (c.fmt === "usd") {
    const r = parseCents(abs);
    return r.ok ? sign * r.cents : null;
  }
  const v = parseDecimal(abs);
  return v === null ? null : sign * v;
}

function passes(cell: Cell, c: GridCol, op: FilterOp, want: string | number | null): boolean {
  if (op === "empty") return isBlank(cell);
  if (op === "not_empty") return !isBlank(cell);
  // Un filtro a medio escribir no esconde nada.
  if (want === null) return true;
  if (typeof want === "number" || c.fmt === "date") {
    if (isBlank(cell) || typeof cell !== typeof want) return false;
    return op === "eq" ? cell === want : op === "gte" ? cell! >= want : cell! <= want;
  }
  const text = fold(showCell(cell, c.fmt));
  return op === "contains" ? text.includes(want) : op === "not_contains" ? !text.includes(want) : text === want;
}

const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
// Los vacíos van siempre al final, en los dos sentidos.
function compare(a: Cell, b: Cell, dir: 1 | -1): number {
  if (isBlank(a) || isBlank(b)) return Number(isBlank(a)) - Number(isBlank(b));
  return dir * (typeof a === "number" && typeof b === "number" ? a - b : collator.compare(String(a), String(b)));
}

export const totalsFor = (cols: GridCol[], rows: GridRow[]) =>
  new Map(cols.filter((c) => c.sum).map((c) => [c.id, rows.reduce((t, r) => t + (typeof r.cells[c.index] === "number" ? (r.cells[c.index] as number) : 0), 0)]));

// Filtra, ordena y agrupa. La búsqueda mira solo las columnas visibles; los filtros, también las ocultas.
export function applyView(cols: GridCol[], rows: GridRow[], view: GridView): { cols: GridCol[]; rows: GridRow[]; totals: Map<string, number>; groups: GridGroup[] | null } {
  const byId = new Map(cols.map((c) => [c.id, c]));
  const visible = orderedCols(cols, view).filter((c) => !view.hidden.includes(c.id));
  const filters = view.filters.flatMap((f) => {
    const c = byId.get(f.col);
    return c ? [{ c, op: f.op, want: filterValue(c, f.value) }] : [];
  });
  const q = fold(view.search);
  const out = rows.filter((r) =>
    filters.every((f) => passes(r.cells[f.c.index], f.c, f.op, f.want)) &&
    (!q || visible.some((c) => fold(showCell(r.cells[c.index], c.fmt)).includes(q))));
  const sortCol = view.sort ? byId.get(view.sort.col) : undefined;
  if (sortCol) {
    const dir = view.sort!.dir === "asc" ? 1 : -1;
    out.sort((a, b) => compare(a.cells[sortCol.index], b.cells[sortCol.index], dir));
  }
  const groupCol = byId.get(view.group);
  let groups: GridGroup[] | null = null;
  if (groupCol) {
    const map = new Map<string, GridRow[]>();
    for (const r of out) {
      const v = r.cells[groupCol.index];
      const label = isBlank(v) ? "(vacío)" : showCell(v, groupCol.fmt);
      map.set(label, [...(map.get(label) ?? []), r]);
    }
    groups = [...map].map(([label, list]) => ({ label, rows: list, totals: totalsFor(cols, list) }));
    // Ordenando por la columna del grupo manda ese orden; si no, los grupos van por su valor.
    if (sortCol !== groupCol) groups.sort((a, b) => compare(a.rows[0].cells[groupCol.index], b.rows[0].cells[groupCol.index], 1));
  }
  return { cols: visible, rows: out, totals: totalsFor(cols, out), groups };
}

// Mueve una columna un puesto entre todas las del panel.
export function moveCol(cols: GridCol[], view: GridView, id: string, by: 1 | -1): GridView {
  const ids = orderedCols(cols, view).map((c) => c.id);
  const from = ids.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= ids.length) return view;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return { ...view, order: ids };
}

// Lee una vista guardada en el navegador; lo que falte o no tenga la forma esperada vuelve a su valor inicial.
export function readView(x: unknown): GridView {
  const v = (x && typeof x === "object" ? x : {}) as Partial<GridView>;
  const strings = (a: unknown) => (Array.isArray(a) ? a.filter((s): s is string => typeof s === "string") : []);
  return {
    hidden: strings(v.hidden),
    order: strings(v.order),
    filters: Array.isArray(v.filters) ? v.filters.filter((f) => f && typeof f.col === "string" && typeof f.value === "string" && Object.hasOwn(OP_LABEL, f.op)) : [],
    sort: v.sort && typeof v.sort.col === "string" ? { col: v.sort.col, dir: v.sort.dir === "desc" ? "desc" : "asc" } : null,
    group: typeof v.group === "string" ? v.group : "",
    search: typeof v.search === "string" ? v.search : "",
  };
}

// La vista como hoja de un reporte, para exportarla con el mismo motor de Excel y PDF: solo sus columnas y filas, en su orden, con una
// fila de subtotales al empezar cada grupo.
export function viewSheet(sheet: TableSheet, view: GridView): TableSheet {
  const { cols, rows } = gridOf(sheet);
  const result = applyView(cols, rows, view);
  const groupCol = result.groups ? cols.find((c) => c.id === view.group) : undefined;
  // El nombre del grupo y «Total» van en la primera columna que no suma; si todas suman, se agrega una para ellos.
  const lead = result.cols.findIndex((c) => !c.sum);
  const extra = lead < 0;
  const labelAt = extra ? 0 : lead;
  const line = (label: string, totals: Map<string, number>): Cell[] => {
    const cells: Cell[] = result.cols.map((c) => (c.sum ? (totals.get(c.id) ?? 0) : null));
    if (extra) cells.unshift(label);
    else cells[labelAt] = label;
    return cells;
  };
  const out: Cell[][] = [];
  const strong: number[] = [];
  const muted: number[] = [];
  const pushRow = (r: GridRow) => {
    if (r.muted) muted.push(out.length);
    const cells = result.cols.map((c) => r.cells[c.index]);
    out.push(extra ? [null, ...cells] : cells);
  };
  if (result.groups) {
    for (const g of result.groups) {
      strong.push(out.length);
      out.push(line(`${g.label} (${g.rows.length})`, g.totals));
      g.rows.forEach(pushRow);
    }
  } else result.rows.forEach(pushRow);
  const outCols: TableCol[] = result.cols.map((c, i) => ({ title: c.id, width: c.width, fmt: c.fmt, key: `c${i}` }));
  if (extra) outCols.unshift({ title: groupCol?.id ?? "", width: 24 });
  return {
    name: sheet.name, title: sheet.title, cols: outCols, rows: out, strong, muted,
    empty: rows.length === 0 ? sheet.empty : "Ninguna fila cumple los filtros.",
    notes: sheet.notes,
    // Con grupos, sumar la columna contaría dos veces los subtotales (y filtrar los mezclaría): el total va ya calculado.
    filter: result.groups ? false : sheet.filter,
    ...(result.cols.some((c) => c.sum) ? {
      totals: line("Total", result.totals),
      totalFormulas: result.groups ? {} : Object.fromEntries(result.cols.flatMap((c, i) => (c.sum ? [[`c${i}`, "SUM"]] : []))),
    } : {}),
  };
}

// Lo que filtra la vista, en palabras, para el encabezado del archivo.
export function describeView(sheet: TableSheet, view: GridView): [string, string][] {
  const { cols } = gridOf(sheet);
  const filters = view.filters.flatMap((f) => {
    const c = cols.find((x) => x.id === f.col);
    if (!c || (needsValue(f.op) && filterValue(c, f.value) === null)) return [];
    const value = c.fmt === "date" ? showCell(f.value, "date") : c.fmt === "usd" ? showCell(filterValue(c, f.value), "usd") : f.value.trim();
    return [`${c.id} ${OP_LABEL[f.op]}${needsValue(f.op) ? ` ${value}` : ""}`];
  });
  if (view.search.trim()) filters.push(`Búsqueda: ${view.search.trim()}`);
  return [
    ...(filters.length ? [["Filtros de la vista", filters.join(" · ")] as [string, string]] : []),
    ...(cols.some((c) => c.id === view.group) ? [["Agrupado por", view.group] as [string, string]] : []),
  ];
}
