// Sugerencias para las líneas de una factura que no traen código o no encontraron producto: items parecidos de la bodega
// (por el texto de la descripción) y un código nuevo para crear el producto. Todo es texto; nada se guarda aquí.

import { codesInText } from "@/lib/sri-xml";

export type CatalogItem = { id: string; sku: string | null; name: string; part_numbers: string[]; is_active?: boolean };
export type ItemSuggestion = { id: string; name: string; sku: string | null; partNumbers: string[]; score: number };

// Palabras que no distinguen un producto de otro.
const STOP = new Set([
  "de", "del", "la", "las", "el", "los", "para", "con", "sin", "por", "en", "y", "o", "a", "un", "una", "al", "x", "tipo",
  "marca", "modelo", "color", "unidad", "unidades", "uni", "und", "pza", "pieza", "piezas", "set", "kit", "juego", "otro", "otros",
]);

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Palabras significativas: sin acentos, de 3+ letras (o con números) y sin las comunes.
export function tokens(text: string): string[] {
  const out = new Set<string>();
  for (const w of plain(text).split(/[^a-z0-9]+/)) {
    if (!w || STOP.has(w)) continue;
    if (w.length >= 3 || /\d/.test(w)) out.add(w);
  }
  return [...out];
}

// Items de la bodega parecidos a una descripción, del más al menos parecido. Pide que coincidan al menos dos palabras
// (una si el item solo tiene una) y que el parecido pase de 0,45 (promedio de cuánto del item y cuánto de la línea coinciden).
export function suggestItems(description: string, catalog: CatalogItem[], max = 3): ItemSuggestion[] {
  const want = tokens(description);
  if (want.length === 0) return [];
  const wantSet = new Set(want);
  const hits: ItemSuggestion[] = [];
  for (const it of catalog) {
    if (it.is_active === false) continue;
    const have = tokens([it.name, it.sku ?? "", ...it.part_numbers].join(" "));
    if (have.length === 0) continue;
    const common = have.filter((t) => wantSet.has(t)).length;
    if (common === 0 || (common < 2 && have.length > 1)) continue;
    const score = (common / have.length + common / want.length) / 2;
    if (score >= 0.45) hits.push({ id: it.id, name: it.name, sku: it.sku, partNumbers: it.part_numbers, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, max);
}

// Prefijo de 3 letras con la primera palabra significativa del nombre ("Filtro de aceite" → FIL).
export function codePrefix(name: string): string {
  const word = plain(name).split(/[^a-z]+/).find((w) => w.length >= 3 && !STOP.has(w));
  return (word ?? "itm").slice(0, 3).toUpperCase();
}

// Código nuevo, PREFIJO-0001, siguiente al mayor ya usado con ese prefijo (en SKU, números de parte o `taken`).
export function suggestCode(name: string, taken: Iterable<string>): string {
  const prefix = codePrefix(name);
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let max = 0;
  for (const code of taken) {
    const m = re.exec(code.trim().toUpperCase());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(4, "0")}`;
}

// Código para una línea a partir de todo su texto (nombre y descripción del XML): si ahí aparece algo con forma de número de parte
// ("CR: FS31180-FCI1273") se usa tal cual; si no, se genera uno nuevo. Nunca repite uno de `taken`.
export function codeForText(text: string, taken: Set<string>): { code: string; from: "text" | "generated" } {
  for (const c of codesInText(text)) if (!taken.has(c)) return { code: c, from: "text" };
  return { code: suggestCode(text, taken), from: "generated" };
}
