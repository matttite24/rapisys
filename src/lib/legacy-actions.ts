"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, type DbError } from "@/lib/db-error";
import { legacyNames, type LegacyProcess } from "@/lib/legacy";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type LegacyResult = { error?: string; ok?: boolean; added?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NEW = 1000;

function friendly(error: DbError): string {
  if (error.code === "42501" || error.message === "forbidden") return "No tienes permiso para hacer este cambio.";
  if (error.code === "23503") return "No se puede eliminar: tiene movimientos del banco. Quítalos primero de ese proceso.";
  if (error.code === "23505") return "Ya hay un proceso anterior con ese nombre.";
  if (error.message === "has_contract") return "El movimiento está asignado a un proceso actual. Quítalo de ese proceso primero.";
  if (error.message === "over_entry") return "El movimiento ya está enlazado por completo a facturas o pagos.";
  if (error.message === "bad_target") return "Ese proceso anterior ya no existe.";
  logDbError("procesos anteriores", error);
  return isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo guardar. Inténtalo de nuevo.";
}

export async function getLegacyProcesses(org: string): Promise<{ rows?: LegacyProcess[]; error?: string }> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("legacy_processes").select("id, name").eq("organization_id", orgId).order("name").limit(2000);
  if (error) return { error: friendly(error) };
  return { rows: (data ?? []) as LegacyProcess[] };
}

export async function addLegacyProcesses(org: string, text: string): Promise<LegacyResult> {
  const current = await getLegacyProcesses(org);
  if (!current.rows) return { error: current.error };
  const names = legacyNames(text, current.rows.map((r) => r.name));
  if (names.length === 0) return { error: "No hay nombres nuevos para agregar." };
  if (names.length > MAX_NEW) return { error: `Son más de ${MAX_NEW} nombres: súbelos por partes.` };
  const orgId = await getOrgId(org);
  const supabase = await createClient();
  const { error } = await supabase.from("legacy_processes").insert(names.map((name) => ({ organization_id: orgId, name })));
  if (error) return { error: friendly(error) };
  revalidatePath(`/${org}/ajustes/procesos-anteriores`);
  return { ok: true, added: names.length };
}

export async function deleteLegacyProcess(org: string, id: string): Promise<LegacyResult> {
  await requireUser();
  if (!UUID.test(id)) return { error: "No se pudo eliminar." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("legacy_processes").delete().eq("id", id).select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso o ya no existe." };
  revalidatePath(`/${org}/ajustes/procesos-anteriores`);
  return { ok: true };
}

// Pone (o quita, con processId vacío) el proceso anterior de un movimiento del banco. No cambia saldos.
export async function setEntryLegacy(org: string, entryId: string, processId: string): Promise<LegacyResult> {
  await requireUser();
  if (!UUID.test(entryId) || (processId && !UUID.test(processId))) return { error: "Movimiento no válido." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("bank_entry_set_legacy", { p_entry: entryId, p_process: processId || null });
  if (error) return { error: friendly(error) };
  revalidatePath(`/${org}`, "layout");
  return { ok: true };
}
