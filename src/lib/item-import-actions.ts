"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { MAX_IMPORT_ROWS, type Existing, type ImportPayload } from "@/lib/item-import";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

const CHUNK = 500;

// Claves de una fila para buscarla en la bodega.
export type MatchKey = { i: number; sku: string; internal_code: string; barcode: string; parts: string[]; name: string };

// Qué filas del archivo ya están en la bodega (por SKU, código interno, código de barras, n.º de parte o nombre). Solo lee.
export async function matchItems(org: string, keys: MatchKey[]): Promise<{ matches?: Record<number, Existing>; error?: string }> {
  await requireUser();
  if (!Array.isArray(keys) || keys.length > MAX_IMPORT_ROWS) return { error: `Máximo ${MAX_IMPORT_ROWS} filas por importación.` };
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const matches: Record<number, Existing> = {};
  for (let k = 0; k < keys.length; k += CHUNK) {
    const { data, error } = await supabase.rpc("items_import_match", { p_org: orgId, p_rows: keys.slice(k, k + CHUNK) });
    if (error) {
      logDbError("matchItems", error);
      return { error: isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo revisar qué items ya existen. Inténtalo de nuevo." };
    }
    for (const m of (data ?? []) as (Existing & { i: number; has_stock?: boolean })[]) matches[m.i] = { id: m.id, name: m.name, sku: m.sku, by: m.by, hasStock: m.has_stock };
  }
  return { matches };
}

export type ImportOutcome = { i: number; status: "created" | "updated" | "error"; id?: string; error?: string; warning?: string };

// Guarda las filas elegidas en tandas de 500. Cada fila va por su cuenta: una con problema no frena a las demás, y vuelve con su
// motivo. Si una tanda entera falla (sin conexión, sin permiso), se detiene y se informa lo que alcanzó a guardarse.
export async function importItems(org: string, rows: ImportPayload[]): Promise<{ outcomes: ImportOutcome[]; error?: string }> {
  await requireUser();
  if (!Array.isArray(rows) || rows.length === 0) return { outcomes: [], error: "No hay items para importar." };
  if (rows.length > MAX_IMPORT_ROWS) return { outcomes: [], error: `Máximo ${MAX_IMPORT_ROWS} items por importación.` };
  const orgId = await getOrgId(org);
  if (!orgId) return { outcomes: [], error: "No encontramos la organización." };
  const supabase = await createClient();
  const outcomes: ImportOutcome[] = [];
  let error: string | undefined;
  for (let k = 0; k < rows.length; k += CHUNK) {
    const { data, error: e } = await supabase.rpc("import_items", { p_org: orgId, p_rows: rows.slice(k, k + CHUNK) });
    if (e) {
      logDbError("importItems", e);
      error = e.code === "42501" ? "No tienes permiso para importar items." : isSchemaError(e) ? SCHEMA_MESSAGE : `Se cortó la importación (${[e.code, e.message].filter(Boolean).join(": ").slice(0, 200)}). Lo guardado hasta aquí quedó en la bodega; vuelve a importar el resto.`;
      break;
    }
    outcomes.push(...((data ?? []) as ImportOutcome[]));
  }
  if (outcomes.some((o) => o.status !== "error")) revalidatePath(`/${org}/bodega`);
  return { outcomes, error };
}
