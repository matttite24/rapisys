"use server";

import { requireUser } from "@/lib/auth";
import { isSchemaError, logDbError, SCHEMA_MESSAGE } from "@/lib/db-error";
import { getOrgId } from "@/lib/orgs";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

export type SearchKind = "process" | "item" | "asset" | "supplier" | "client" | "manager";
export type SearchHit = { kind: SearchKind; id: string; title: string; subtitle: string; href: string };

const PER_KIND = 5;

// Búsqueda global (Ctrl/⌘ + K): procesos, items, activos, proveedores, clientes y responsables de la organización, a la vez.
// RLS limita todo a lo que la persona puede ver. Una fuente que falla no tumba a las demás; si fallan todas, se avisa.
export async function globalSearch(org: string, q: string): Promise<SearchHit[]> {
  await requireUser();
  const term = cleanSearch(q).slice(0, 100);
  if (term.length < 2) return [];
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const supabase = await createClient();
  const like = `%${term}%`;

  const [processes, items, assets, suppliers, clients, managers] = await Promise.all([
    supabase.from("contracts").select("id, code, name, clients(name)").eq("organization_id", orgId).or(`code.ilike.${like},name.ilike.${like}`).order("created_at", { ascending: false }).limit(PER_KIND),
    supabase.from("items").select("id, name, sku").eq("organization_id", orgId).or(`name.ilike.${like},sku.ilike.${like}`).order("name").limit(PER_KIND),
    supabase.from("assets").select("id, name, brand, model, serial, unit_number").eq("organization_id", orgId).or(`name.ilike.${like},brand.ilike.${like},model.ilike.${like},serial.ilike.${like},unit_number.ilike.${like}`).order("name").limit(PER_KIND),
    supabase.from("suppliers").select("id, name, ruc").eq("organization_id", orgId).or(`name.ilike.${like},ruc.ilike.${like}`).order("name").limit(PER_KIND),
    supabase.from("clients").select("id, name, ruc").eq("organization_id", orgId).or(`name.ilike.${like},ruc.ilike.${like}`).order("name").limit(PER_KIND),
    supabase.from("contract_managers").select("id, name, ruc").eq("organization_id", orgId).or(`name.ilike.${like},ruc.ilike.${like}`).order("name").limit(PER_KIND),
  ]);

  const sources = { processes, items, assets, suppliers, clients, managers };
  const failed = Object.entries(sources).filter(([, r]) => r.error);
  for (const [name, r] of failed) logDbError(`búsqueda global: ${name}`, r.error!);
  if (failed.length === Object.keys(sources).length) {
    throw new Error(isSchemaError(failed[0][1].error!) ? SCHEMA_MESSAGE : "No se pudo completar la búsqueda.");
  }

  const base = `/${org}`;
  const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");
  const hits: SearchHit[] = [];
  for (const r of (processes.data ?? []) as unknown as { id: string; code: string; name: string; clients: { name: string } | { name: string }[] | null }[]) {
    const client = Array.isArray(r.clients) ? r.clients[0]?.name : r.clients?.name;
    hits.push({ kind: "process", id: r.id, title: `${r.code} · ${r.name}`, subtitle: client ?? "", href: `${base}/contratos/${r.id}` });
  }
  for (const r of (items.data ?? []) as { id: string; name: string; sku: string | null }[]) {
    hits.push({ kind: "item", id: r.id, title: r.name, subtitle: r.sku ?? "", href: `${base}/bodega/${r.id}` });
  }
  for (const r of (assets.data ?? []) as { id: string; name: string; brand: string | null; model: string | null; serial: string | null; unit_number: string | null }[]) {
    hits.push({ kind: "asset", id: r.id, title: r.name, subtitle: join(r.unit_number, r.brand, r.model, r.serial), href: `${base}/bodega/activos/${r.id}` });
  }
  for (const r of (suppliers.data ?? []) as { id: string; name: string; ruc: string | null }[]) {
    hits.push({ kind: "supplier", id: r.id, title: r.name, subtitle: r.ruc ?? "", href: `${base}/bodega/proveedores/${r.id}` });
  }
  for (const r of (clients.data ?? []) as { id: string; name: string; ruc: string | null }[]) {
    hits.push({ kind: "client", id: r.id, title: r.name, subtitle: r.ruc ?? "", href: `${base}/directorio/clientes/${r.id}` });
  }
  for (const r of (managers.data ?? []) as { id: string; name: string; ruc: string | null }[]) {
    hits.push({ kind: "manager", id: r.id, title: r.name, subtitle: r.ruc ?? "", href: `${base}/directorio/responsables/${r.id}` });
  }
  return hits;
}
