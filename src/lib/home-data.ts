import { getSessionUser } from "@/lib/auth";
import { logDbError } from "@/lib/db-error";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

const RECENT = 6;

export type RecentProcess = {
  id: string;
  code: string;
  name: string;
  kind?: string;
  status: string;
  client: string | null;
  // Última vez que alguien hizo algo en el proceso (o cuándo se creó, si aún no tiene movimiento) y qué fue.
  at: string;
  last: string | null;
};

// Nombre para el saludo: el que dio la persona al registrarse; si no, lo anterior a la @ del correo. Solo el primer nombre.
export async function getGreetingName(): Promise<string> {
  const user = await getSessionUser();
  const meta = (user?.user_metadata ?? {}) as { full_name?: string; name?: string };
  const raw = (meta.full_name || meta.name || user?.email?.split("@")[0] || "").trim();
  const first = raw.split(/[\s._-]+/)[0] ?? "";
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : "";
}

// Procesos con movimiento más reciente en el historial; si hay pocos, se completan con los últimos creados.
export async function loadRecentProcesses(org: string): Promise<RecentProcess[]> {
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const supabase = await createClient();

  const columns = "id, code, name, kind, status, created_at, clients(name)";
  type Row = { id: string; code: string; name: string; kind?: string; status: string; created_at: string; clients: { name: string } | { name: string }[] | null };

  // El movimiento del historial y los últimos creados se piden a la vez (el segundo solo completa si el primero trae pocos):
  // así la pantalla gasta dos viajes a la base y no tres seguidos.
  const [logResult, newestResult] = await Promise.all([
    supabase.from("activity_log").select("entity_id, summary, created_at").eq("organization_id", orgId).eq("entity", "process").order("created_at", { ascending: false }).limit(80),
    supabase.from("contracts").select(columns).eq("organization_id", orgId).order("created_at", { ascending: false }).limit(RECENT),
  ]);
  if (logResult.error) logDbError("inicio: movimiento reciente", logResult.error);
  if (newestResult.error) logDbError("inicio: últimos procesos", newestResult.error);
  const newest = (newestResult.data ?? []) as unknown as Row[];

  const latest = new Map<string, { at: string; last: string | null }>();
  for (const r of (logResult.data ?? []) as { entity_id: string; summary: string | null; created_at: string }[]) {
    if (!latest.has(r.entity_id)) latest.set(r.entity_id, { at: r.created_at, last: r.summary });
    if (latest.size === RECENT) break;
  }

  // Los procesos del historial que no vinieron entre los últimos creados se piden aparte.
  const byId = new Map(newest.map((r) => [r.id, r]));
  const missing = [...latest.keys()].filter((id) => !byId.has(id));
  if (missing.length) {
    const { data, error } = await supabase.from("contracts").select(columns).eq("organization_id", orgId).in("id", missing);
    if (error) logDbError("inicio: procesos recientes", error);
    for (const r of (data ?? []) as unknown as Row[]) byId.set(r.id, r);
  }
  // Un proceso borrado puede seguir en el historial: se descarta.
  const out: RecentProcess[] = [...latest.entries()].flatMap(([id, m]) => {
    const r = byId.get(id);
    return r ? [{ id, code: r.code, name: r.name, kind: r.kind, status: r.status, client: clientName(r.clients), at: m.at, last: m.last }] : [];
  });

  const have = new Set(out.map((p) => p.id));
  for (const r of newest) {
    if (out.length >= RECENT) break;
    if (!have.has(r.id)) out.push({ id: r.id, code: r.code, name: r.name, kind: r.kind, status: r.status, client: clientName(r.clients), at: r.created_at, last: null });
  }
  return out;
}

const clientName = (c: { name: string } | { name: string }[] | null) => (Array.isArray(c) ? c[0]?.name : c?.name) ?? null;
