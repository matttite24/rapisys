// Qué movimientos de una lista pertenecen a un proceso anterior. Va aparte de las funciones de la cuenta: sin la migración, no hay
// etiquetas y la pantalla sigue igual.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LegacyProcess } from "@/lib/legacy";

export async function legacyByEntry(supabase: SupabaseClient, entryIds: string[]): Promise<Map<string, LegacyProcess>> {
  const out = new Map<string, LegacyProcess>();
  for (let i = 0; i < entryIds.length; i += 200) {
    const { data, error } = await supabase.from("bank_entries").select("id, legacy_processes!inner(id, name)").in("id", entryIds.slice(i, i + 200));
    if (error) break;
    for (const r of (data ?? []) as unknown as { id: string; legacy_processes: LegacyProcess }[]) out.set(r.id, r.legacy_processes);
  }
  return out;
}
