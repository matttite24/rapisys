"use server";

import { requireUser } from "@/lib/auth";
import { isSchemaError, logDbError, SCHEMA_MESSAGE } from "@/lib/db-error";
import { getOrgId } from "@/lib/orgs";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

export type SearchKind = "process" | "item" | "asset" | "supplier" | "client" | "manager";
export type SearchHit = { kind: SearchKind; id: string; title: string; subtitle: string; href: string };

const PER_KIND = 5;
// Con un filtro de un solo tipo caben más resultados.
const PER_KIND_FILTERED = 20;

// Búsqueda global (Ctrl/⌘ + K): procesos, items, activos, proveedores, clientes y responsables de la organización, a la vez o solo
// de un tipo (`kind`). RLS limita todo a lo que la persona puede ver. Una fuente que falla no tumba a las demás; si fallan todas,
// se avisa.
export async function globalSearch(org: string, q: string, kind?: SearchKind): Promise<SearchHit[]> {
  await requireUser();
  const term = cleanSearch(q).slice(0, 100);
  if (term.length < 2) return [];
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const supabase = await createClient();
  const like = `%${term}%`;
  const n = kind ? PER_KIND_FILTERED : PER_KIND;
  const base = `/${org}`;
  const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

  type Source = { kind: SearchKind; run: () => PromiseLike<{ data: unknown; error: { code?: string; message?: string; details?: string; hint?: string } | null }>; map: (rows: never[]) => SearchHit[] };
  const sources: Source[] = [
    {
      kind: "process",
      run: () => supabase.from("contracts").select("id, code, name, clients(name)").eq("organization_id", orgId).or(`code.ilike.${like},name.ilike.${like}`).order("created_at", { ascending: false }).limit(n),
      map: (rows: { id: string; code: string; name: string; clients: { name: string } | { name: string }[] | null }[]) =>
        rows.map((r) => {
          const client = Array.isArray(r.clients) ? r.clients[0]?.name : r.clients?.name;
          return { kind: "process" as const, id: r.id, title: `${r.code} · ${r.name}`, subtitle: client ?? "", href: `${base}/contratos/${r.id}` };
        }),
    },
    {
      kind: "item",
      run: () => supabase.from("items").select("id, name, sku").eq("organization_id", orgId).or(`name.ilike.${like},sku.ilike.${like}`).order("name").limit(n),
      map: (rows: { id: string; name: string; sku: string | null }[]) =>
        rows.map((r) => ({ kind: "item" as const, id: r.id, title: r.name, subtitle: r.sku ?? "", href: `${base}/bodega/${r.id}` })),
    },
    {
      kind: "asset",
      run: () => supabase.from("assets").select("id, name, brand, model, serial, unit_number").eq("organization_id", orgId).or(`name.ilike.${like},brand.ilike.${like},model.ilike.${like},serial.ilike.${like},unit_number.ilike.${like}`).order("name").limit(n),
      map: (rows: { id: string; name: string; brand: string | null; model: string | null; serial: string | null; unit_number: string | null }[]) =>
        rows.map((r) => ({ kind: "asset" as const, id: r.id, title: r.name, subtitle: join(r.unit_number, r.brand, r.model, r.serial), href: `${base}/bodega/activos/${r.id}` })),
    },
    {
      kind: "supplier",
      run: () => supabase.from("suppliers").select("id, name, ruc").eq("organization_id", orgId).or(`name.ilike.${like},ruc.ilike.${like}`).order("name").limit(n),
      map: (rows: { id: string; name: string; ruc: string | null }[]) =>
        rows.map((r) => ({ kind: "supplier" as const, id: r.id, title: r.name, subtitle: r.ruc ?? "", href: `${base}/bodega/proveedores/${r.id}` })),
    },
    {
      kind: "client",
      run: () => supabase.from("clients").select("id, name, ruc").eq("organization_id", orgId).or(`name.ilike.${like},ruc.ilike.${like}`).order("name").limit(n),
      map: (rows: { id: string; name: string; ruc: string | null }[]) =>
        rows.map((r) => ({ kind: "client" as const, id: r.id, title: r.name, subtitle: r.ruc ?? "", href: `${base}/directorio/clientes/${r.id}` })),
    },
    {
      kind: "manager",
      run: () => supabase.from("contract_managers").select("id, name, ruc").eq("organization_id", orgId).or(`name.ilike.${like},ruc.ilike.${like}`).order("name").limit(n),
      map: (rows: { id: string; name: string; ruc: string | null }[]) =>
        rows.map((r) => ({ kind: "manager" as const, id: r.id, title: r.name, subtitle: r.ruc ?? "", href: `${base}/directorio/responsables/${r.id}` })),
    },
  ];

  const active = kind ? sources.filter((s) => s.kind === kind) : sources;
  const results = await Promise.all(active.map((s) => s.run()));
  const failed = results.flatMap((r, i) => (r.error ? [{ kind: active[i].kind, error: r.error }] : []));
  for (const f of failed) logDbError(`búsqueda global: ${f.kind}`, f.error);
  if (failed.length === active.length) {
    throw new Error(isSchemaError(failed[0].error) ? SCHEMA_MESSAGE : "No se pudo completar la búsqueda.");
  }
  return active.flatMap((s, i) => (results[i].error ? [] : s.map((results[i].data ?? []) as never[])));
}
