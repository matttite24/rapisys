// Errores de la base: se registran con sus campos reales (el objeto de error no se
// imprime bien con console.error) y un esquema desactualizado se reconoce como tal.
export type DbError = { code?: string; message?: string; details?: string; hint?: string };

// Columna, tabla o función que no existen: casi siempre falta aplicar una migración.
const SCHEMA_CODES = new Set(["42703", "42P01", "42883", "PGRST202", "PGRST204", "PGRST205"]);

export const isSchemaError = (e: DbError) => !!e.code && SCHEMA_CODES.has(e.code);

export const SCHEMA_MESSAGE =
  "La base de datos no está al día: falta aplicar una migración. Avisa a quien administra el sistema.";

export function logDbError(scope: string, e: DbError) {
  console.error(`${scope}: ${JSON.stringify({ code: e.code, message: e.message, details: e.details, hint: e.hint })}`);
}

// Lectura que alimenta una pantalla: si la base falla se registra y se lanza el error, para que la pantalla muestre el aviso con
// «Reintentar» en vez de quedar vacía como si no hubiera datos.
export function ok<T extends { error: DbError | null }>(scope: string, res: T): T {
  if (res.error) {
    logDbError(scope, res.error);
    throw new Error(isSchemaError(res.error) ? SCHEMA_MESSAGE : `No se pudo cargar: ${scope}`);
  }
  return res;
}

// Lee todas las filas de una consulta: la base devuelve como máximo 1.000 por petición y lo demás se perdería sin avisar.
// `build` arma la consulta para el rango pedido (con `.range(from, to)`); un fallo se lanza como en `ok`.
export async function fetchAll<T>(
  scope: string,
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError | null }>,
  pageSize = 1000,
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data } = ok(scope, await build(from, from + pageSize - 1));
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < pageSize) return all;
  }
}

// Consulta con `.in(columna, ids)` repartida en grupos: con cientos de ids la dirección de la petición se pasa del largo permitido y la
// lectura falla o llega vacía. Devuelve `{ data }` como una consulta normal.
export async function fetchIn<T>(
  scope: string,
  ids: readonly string[],
  build: (group: string[]) => PromiseLike<{ data: T[] | null; error: DbError | null }>,
  size = 100,
): Promise<{ data: T[] }> {
  const groups: string[][] = [];
  for (let i = 0; i < ids.length; i += size) groups.push(ids.slice(i, i + size) as string[]);
  const parts = await Promise.all(groups.map(async (g) => ok(scope, await build(g)).data ?? []));
  return { data: parts.flat() };
}

// Como `fetchAll`, pero con la forma `{ data, error }` de una consulta normal, para reemplazar un `.limit(n)` sin tocar quien la usa.
export async function fetchAllRes<T>(
  scope: string,
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError | null }>,
): Promise<{ data: T[]; error: null }> {
  return { data: await fetchAll(scope, build), error: null };
}
