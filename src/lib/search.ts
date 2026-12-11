// Búsqueda única del sistema. Todos los buscadores (listas del servidor, selectores, paneles y listas que se filtran en pantalla)
// usan estas funciones, así que se comportan igual:
//  · funciona desde la primera letra (no hay mínimo de dos o tres caracteres);
//  · varias palabras = todas deben aparecer, en cualquier orden y en cualquier columna ("filtro aceite" encuentra "ACEITE, FILTRO DE");
//  · no distingue mayúsculas ni tildes (en pantalla; en el servidor, una tilde escrita vale por cualquier letra);
//  · lo que se escribe nunca rompe el filtro (comas, paréntesis, comodines).

// Mínimo de caracteres para buscar. Con 1 ya se busca; el servidor siempre limita el número de resultados.
export const MIN_SEARCH_CHARS = 1;
// Palabras que se consideran de un texto buscado (el resto se ignora) y largo máximo de cada una.
export const MAX_SEARCH_WORDS = 6;
const MAX_WORD = 100;

// Quita lo que rompería un filtro `.or()` de PostgREST (comas, paréntesis, comodines, comillas).
export const cleanSearch = (q: string) => q.replace(/[,()%*{}"\\]/g, " ").trim();

// Minúsculas y sin tildes: "Camión" y "camion" son lo mismo.
export const foldText = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Las palabras de un texto buscado, ya limpias.
export function searchWords(q: string): string[] {
  return cleanSearch(q ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_SEARCH_WORDS)
    .map((w) => w.slice(0, MAX_WORD));
}

// ¿Hay algo que buscar? (con comodines o signos sueltos no).
export const isSearchable = (q: string) => cleanSearch(q ?? "").length >= MIN_SEARCH_CHARS;

// Sin espacios ni signos: «1R-0716» y «1r 0716» quedan iguales.
const compact = (s: string) => foldText(s).replace(/[^a-z0-9]+/g, "");

// Un texto cualquiera contiene todas las palabras buscadas (sin tildes ni mayúsculas; los signos de un código no importan).
// Para listas que se filtran en pantalla.
export function matchesSearch(haystack: string | readonly (string | number | null | undefined)[], q: string): boolean {
  const words = foldText(q ?? "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const joined = typeof haystack === "string" ? haystack : haystack.filter((v) => v !== null && v !== undefined).join(" ");
  const text = foldText(joined);
  const tight = compact(joined);
  return words.every((w) => text.includes(w) || (compact(w).length > 0 && tight.includes(compact(w))));
}

// Patrón de `ilike` de una palabra. Escapa los comodines del texto escrito; una letra con tilde vale por cualquier carácter (así
// «camión» encuentra «CAMION» y «camión»), y en palabras solo de letras las vocales y la n también, para que «camion» o «ano»
// encuentren «CAMIÓN» y «AÑO». Los códigos y números de parte (con dígitos) se buscan tal cual.
export function likePattern(word: string): string {
  const escaped = word.replace(/[\\%_]/g, "\\$&");
  const lettersOnly = /^[a-záéíóúüñ]+$/i.test(word) && word.length >= 3;
  return escaped.replace(lettersOnly ? /[aeiouáéíóúüñn]/gi : /[áéíóúüñ]/gi, "_");
}

// Aplica la búsqueda a una consulta de Supabase: cada palabra debe aparecer en alguna de las columnas. `extra` agrega condiciones
// propias de la palabra (por ejemplo, un número de parte exacto dentro de un arreglo).
export function applySearch<Q extends { or(filters: string): Q }>(
  query: Q,
  columns: readonly string[],
  q: string,
  extra?: (word: string) => string[],
): Q {
  let out = query;
  for (const w of searchWords(q)) {
    const p = likePattern(w);
    const parts = columns.map((c) => `${c}.ilike.%${p}%`);
    if (extra) parts.push(...extra(w));
    out = out.or(parts.join(","));
  }
  return out;
}

// Búsqueda por una sola columna (por ejemplo, una columna de una tabla relacionada): una condición por palabra.
export function applySearchColumn<Q extends { ilike(column: string, pattern: string): Q }>(query: Q, column: string, q: string): Q {
  let out = query;
  for (const w of searchWords(q)) out = out.ilike(column, `%${likePattern(w)}%`);
  return out;
}
