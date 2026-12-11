import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;
const chunks = <T,>(xs: T[], n = 150) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));

const label = (a: { name: string; brand: string | null; model: string | null }) => {
  const detail = [a.brand, a.model].filter(Boolean).join(" ");
  return detail && !a.name.toLowerCase().includes(detail.toLowerCase()) ? `${a.name} (${detail})` : a.name;
};

// Activos que se le asignaron a cada línea en Abastecimiento (uno por unidad, como máximo), en orden. Solo las que tienen.
export async function ownAssetsForLines(supabase: Supabase, lineIds: string[]): Promise<Map<string, { id: string; name: string }[]>> {
  const rows: { contract_item_id: string; asset_id: string; position: number }[] = [];
  for (const ids of chunks(lineIds)) {
    const { data } = await supabase.from("contract_item_assets").select("contract_item_id, asset_id, position").in("contract_item_id", ids).order("position");
    rows.push(...((data ?? []) as typeof rows));
  }
  const names = new Map<string, string>();
  for (const ids of chunks([...new Set(rows.map((r) => r.asset_id))])) {
    const { data } = await supabase.from("assets").select("id, name, brand, model").in("id", ids);
    for (const a of (data ?? []) as { id: string; name: string; brand: string | null; model: string | null }[]) names.set(a.id, label(a));
  }
  const out = new Map<string, { id: string; name: string }[]>();
  for (const r of rows.sort((x, y) => x.position - y.position)) {
    const name = names.get(r.asset_id);
    if (name) out.set(r.contract_item_id, [...(out.get(r.contract_item_id) ?? []), { id: r.asset_id, name }]);
  }
  return out;
}

// Activos de cada línea del proceso, para los reportes (entregas, revisión, consolidado): los que se le asignaron a la línea en
// Abastecimiento y, si no tiene ninguno, el de su lista. Devuelve línea → lista de nombres; sin ninguno, la línea no aparece.
//
// Ya NO se completa con los activos relacionados con los productos asignados (la tabla de compatibilidad item_assets): esa tabla
// se llena sola cada vez que un producto se usa en una línea con activo y acumula los de TODOS los procesos anteriores, así que los
// reportes mostraban activos viejos que nada tenían que ver con esta línea.
export async function assetsForLines(supabase: Supabase, lineIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!lineIds.length) return out;

  const own = await ownAssetsForLines(supabase, lineIds);
  for (const [lineId, list] of own) out.set(lineId, list.map((a) => a.name));
  const rest = lineIds.filter((id) => !own.has(id));
  if (!rest.length) return out;

  // Sin activos propios: el de la lista a la que pertenece la línea.
  const lineList = new Map<string, string>();
  for (const ids of chunks(rest)) {
    const { data } = await supabase.from("contract_items").select("id, list_id").in("id", ids);
    for (const r of (data ?? []) as { id: string; list_id: string | null }[]) if (r.list_id) lineList.set(r.id, r.list_id);
  }
  const listIds = [...new Set(lineList.values())];
  const listAsset = new Map<string, string>();
  for (const ids of chunks(listIds)) {
    const { data } = await supabase.from("contract_lists").select("id, asset_id").in("id", ids);
    for (const r of (data ?? []) as { id: string; asset_id: string | null }[]) if (r.asset_id) listAsset.set(r.id, r.asset_id);
  }
  const names = new Map<string, string>();
  for (const ids of chunks([...new Set(listAsset.values())])) {
    const { data } = await supabase.from("assets").select("id, name, brand, model").in("id", ids);
    for (const a of (data ?? []) as { id: string; name: string; brand: string | null; model: string | null }[]) names.set(a.id, label(a));
  }
  for (const [lineId, listId] of lineList) {
    const name = names.get(listAsset.get(listId) ?? "");
    if (name) out.set(lineId, [name]);
  }
  return out;
}
