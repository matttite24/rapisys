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

// Prefijo de 3 letras de una palabra del nombre ("Filtro" → FIL).
const stem = (w: string) => w.slice(0, 3).toUpperCase();

// Palabras (solo letras) significativas del texto, sin acentos, en el orden en que aparecen.
const words = (text: string) => plain(text).split(/[^a-z]+/).filter((w) => w.length >= 3 && !STOP.has(w));

export function codePrefix(name: string): string {
  const w = words(name)[0];
  return w ? stem(w) : "ITM";
}

// Unidades que se reconocen en una descripción y cómo se escriben en el código.
const UNITS: Record<string, string> = {
  MM: "MM", MILIMETRO: "MM", MILIMETROS: "MM", CM: "CM", CENTIMETRO: "CM", CENTIMETROS: "CM", M: "M", MT: "M", MTS: "M", MTR: "M", MTRS: "M", METRO: "M", METROS: "M",
  PULG: "IN", PULGADA: "IN", PULGADAS: "IN", PLG: "IN", IN: "IN", FT: "FT", PIE: "FT", PIES: "FT",
  KG: "KG", KGS: "KG", KILO: "KG", KILOS: "KG", GR: "G", GRS: "G", G: "G", GRAMO: "G", GRAMOS: "G", LB: "LB", LBS: "LB", LIBRA: "LB", LIBRAS: "LB", TON: "TON",
  L: "L", LT: "LT", LTS: "LT", LITRO: "LT", LITROS: "LT", ML: "ML", CC: "CC", GAL: "GAL", GALON: "GAL", GALONES: "GAL", GLN: "GAL", OZ: "OZ",
  PSI: "PSI", BAR: "BAR", HP: "HP", KW: "KW", V: "V", VOLT: "V", VOLTIO: "V", VOLTIOS: "V", W: "W", VATIO: "W", VATIOS: "W", A: "A", AMP: "A", AMPERIO: "A", AMPERIOS: "A", RPM: "RPM",
};
const num = String.raw`\d+(?:[.,]\d+)?`;
const UNIT_RE = Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|");
// Medidas y tamaños de una descripción, en orden: 10X50MM, 205/55R16, M10X1.5, 1/2IN, 5L, 12V, TALLA 40, R15.
const MEASURE_PARTS = [
    String.raw`(?<![A-Z0-9])\d{3}/\d{2}\s?R\d{2}(?![A-Z0-9])`, // llanta 205/55R16
    String.raw`(?<![A-Z0-9])M\d{1,2}(?:\s?X\s?${num})*(?![A-Z0-9])`, // rosca M10, M10X1.5 o M16X1.50X35X45
    String.raw`(?<![A-Z0-9])${num}(?:\s?(?:${UNIT_RE}|"))?(?:\s?[X*×]\s?${num}(?:\s?(?:${UNIT_RE}|"))?)+(?![A-Z0-9])`, // 10X50MM o 10 mm x 50 mm
    String.raw`(?<![A-Z0-9])${num}(?:\s?(?:${UNIT_RE}))?\s?(?:-|\.\.|–|A|AL)\s?${num}\s?(?:${UNIT_RE})(?![A-Z0-9])`, // rango 198 a 210 mm
    String.raw`(?<![A-Z0-9])\d+/\d+\s?(?:${UNIT_RE}|")?(?![A-Z0-9])`, // 1/2 PULG
    String.raw`(?<![A-Z0-9])${num}\s?(?:${UNIT_RE})(?![A-Z0-9])`, // 10MM, 5 L
    String.raw`(?<![A-Z0-9])${num}"`, // 3/4"
    String.raw`(?<![A-Z0-9])TALLA\s?(?:\d{1,2}|XXL|XL|XS|S|M|L)(?![A-Z0-9])`,
    String.raw`(?<![A-Z0-9])R\d{2}(?![A-Z0-9])`, // aro R15
];
const MEASURE = new RegExp(MEASURE_PARTS.join("|"), "g");
// Cualquier otra palabra con números (2-H, 10W40, C3-198): se conserva en el código. Los números sueltos no.
const GENERIC = String.raw`(?<![A-Z0-9])[A-Z0-9]*\d[A-Z0-9]*(?:-[A-Z0-9]+)*(?![A-Z0-9])`;
const SIGNAL = new RegExp([...MEASURE_PARTS, GENERIC].join("|"), "g");

// Forma corta de una medida para el código: sin espacios, sin puntos (1.50 → 150; el ".." de un rango pasa a "-") y "/" como "-".
function shortMeasure(m: string): string {
  // Sin puntos ni símbolos: ".." de un rango y el decimal pasan a "-", "x" y "/" se normalizan.
  let t = m.replace(/\s+/g, "").replace(/^TALLA/, "T").replace(/\.\./g, "-").replace(/[–]/g, "-").replace(/[*×]/g, "X").replace(/\//g, "-").replace(/[.,]/g, "").replace(/(?<=[0-9A-Z])AL?(?=\d)/, "-");
  t = t.replace(/"/g, "IN");
  // "10MMX50MM" → "10X50MM", "198MM-210MM" → "198-210MM": la unidad va una sola vez, al final.
  if (new RegExp(`(?:${UNIT_RE})$`).test(t)) t = t.replace(new RegExp(`(?:${UNIT_RE})(?=[X-])`, "g"), "");
  t = t.replace(new RegExp(`(${UNIT_RE})$`), (u) => UNITS[u] ?? u);
  return t.replace(/-{2,}/g, "-").replace(/^-|-$/g, "");
}

// Partes del texto que van al código, en el orden en que aparecen: medidas y tamaños (10X50MM, M16X150X35X45, 205-55R16, 5LT) y
// otras palabras con números (2-H, 10W40). Hasta 4, sin repetir ni números sueltos.
export function codeTokens(text: string): string[] {
  const out: string[] = [];
  for (const m of text.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").matchAll(SIGNAL)) {
    if (/^\d+$/.test(m[0])) continue;
    const t = shortMeasure(m[0]).replace(/[^A-Z0-9-]/g, "");
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 4);
}
export const measuresIn = codeTokens;

// ¿La palabra es solo una medida ("10X50MM", "M10", "R15")? No sirve como número de parte.
const isMeasureToken = (t: string) => {
  const found = [...t.matchAll(MEASURE)];
  return found.length > 0 && found.some((m) => m[0].length === t.length);
};

// Un código no lleva puntos ni símbolos raros: ".." y "." pasan a "-", sin guiones repetidos ni sobrantes.
export const cleanCode = (code: string) => code.replace(/[^A-Za-z0-9-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "");

// Código nuevo armado con el texto. Con medidas o datos con números: las iniciales de las palabras completas seguidas de esos datos,
// sin puntos: "PERNO DIESEL M16X1.50X35X45 2-H" → PDM16X150X35X45-2-H. Sin ellos: tres letras de las dos primeras palabras
// ("Filtro de aceite" → FIL-ACE). Si ya existe en `taken`, se le agrega -2, -3…
export function suggestCode(text: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((c) => c.trim().toUpperCase()));
  const ws = words(text);
  const data = codeTokens(text);
  let base: string;
  if (data.length > 0) {
    const head = ws.length >= 2 ? ws.slice(0, 4).map((w) => w[0].toUpperCase()).join("") : ws[0] ? stem(ws[0]) : "";
    base = head + data.join("-");
  } else {
    base = [ws[0] ? stem(ws[0]) : "ITM", ...(ws[1] ? [stem(ws[1])] : [])].join("-");
  }
  base = cleanCode(base).slice(0, 52);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const code = `${base}-${n}`;
    if (!used.has(code)) return code;
  }
}

// Código para una línea a partir de todo su texto (nombre y descripción del XML): si ahí aparece algo con forma de número de parte
// ("CR: FS31180-FCI1273") se usa tal cual; si no, se arma uno con las primeras palabras y las medidas. Nunca repite uno de `taken`.
export function codeForText(text: string, taken: Set<string>): { code: string; from: "text" | "generated" } {
  for (const raw of codesInText(text)) {
    const c = cleanCode(raw);
    if (c && !taken.has(c) && !isMeasureToken(raw)) return { code: c, from: "text" };
  }
  return { code: suggestCode(text, taken), from: "generated" };
}
