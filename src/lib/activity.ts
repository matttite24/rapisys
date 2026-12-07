import { after } from "next/server";
import { logDbError } from "@/lib/db-error";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type ActivityEntity = "item" | "process";
// Campos que cambiaron: nombre legible → [antes, después].
export type ActivityDetail = Record<string, [string, string]>;

export type ActivityEntry = {
  id: string;
  user: string;
  action: string;
  summary: string;
  detail: ActivityDetail | null;
  at: string;
};

export const ACTIVITY_PAGE_SIZE = 30;

// Compara dos versiones y devuelve solo lo que cambió, con los nombres legibles de `labels`.
export function diffFields(labels: Record<string, string>, before: Record<string, unknown>, after: Record<string, unknown>): ActivityDetail {
  const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "boolean" ? (v ? "Sí" : "No") : String(v));
  const out: ActivityDetail = {};
  for (const [key, label] of Object.entries(labels)) {
    const a = show(before[key]);
    const b = show(after[key]);
    if (a !== b) out[label] = [a.slice(0, 200), b.slice(0, 200)];
  }
  return out;
}

// Corre `work` cuando la respuesta ya salió (la persona no espera por el historial). Fuera de una petición lo corre al momento.
export async function defer(work: () => Promise<void>): Promise<void> {
  const safe = async () => {
    try {
      await work();
    } catch (e) {
      console.error("[historial]", e);
    }
  };
  try {
    after(safe);
  } catch {
    await safe();
  }
}

// Anota una acción en el historial. Nunca interrumpe la acción original: si no se puede anotar, solo se deja constancia en el log del servidor.
export async function logActivity(input: {
  orgId: string;
  entity: ActivityEntity;
  entityId: string;
  label?: string;
  action: string;
  summary: string;
  detail?: ActivityDetail;
}): Promise<void> {
  await defer(async () => {
    const supabase = await createClient();
    // getClaims verifica el token sin ir a la red (getUser sí iría).
    const { data: auth } = await supabase.auth.getClaims();
    const user = auth?.claims ? { id: auth.claims.sub, email: (auth.claims.email as string | undefined) ?? null } : null;
    if (!user) return;
    const hasDetail = input.detail && Object.keys(input.detail).length > 0;
    const { error } = await supabase.from("activity_log").insert({
      organization_id: input.orgId,
      user_id: user.id,
      user_label: user.email,
      entity: input.entity,
      entity_id: input.entityId,
      entity_label: input.label?.slice(0, 200) ?? null,
      action: input.action,
      summary: input.summary.slice(0, 300),
      detail: hasDetail ? input.detail : null,
    });
    if (error) logDbError("historial", error);
  });
}

// Atajo para el proceso: la organización se resuelve por su dirección (ya está en caché en la petición).
export async function logProcess(org: string, contractId: string, summary: string, action: string, detail?: ActivityDetail, label?: string): Promise<void> {
  await defer(async () => {
    const orgId = await getOrgId(org);
    if (!orgId) return;
    await logActivity({ orgId, entity: "process", entityId: contractId, label, action, summary, detail });
  });
}

// Una página del historial de un item o proceso, de lo más reciente a lo más antiguo.
export async function loadActivity(orgId: string, entity: ActivityEntity, entityId: string, page: number): Promise<{ rows: ActivityEntry[]; total: number; error?: boolean }> {
  const supabase = await createClient();
  const from = (page - 1) * ACTIVITY_PAGE_SIZE;
  const { data, count, error } = await supabase
    .from("activity_log")
    .select("id, user_label, action, summary, detail, created_at", { count: "exact" })
    .eq("organization_id", orgId)
    .eq("entity", entity)
    .eq("entity_id", entityId)
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + ACTIVITY_PAGE_SIZE - 1);
  if (error) {
    logDbError("historial: lectura", error);
    return { rows: [], total: 0, error: true };
  }
  const rows = ((data ?? []) as { id: string; user_label: string | null; action: string; summary: string; detail: ActivityDetail | null; created_at: string }[]).map((r) => ({
    id: r.id,
    user: r.user_label ?? "Alguien",
    action: r.action,
    summary: r.summary,
    detail: r.detail,
    at: r.created_at,
  }));
  return { rows, total: count ?? 0 };
}
