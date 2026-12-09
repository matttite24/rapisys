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

// Activos de cada línea del proceso: los que se le asignaron en Abastecimiento y, si no tiene, los relacionados con los
// productos asignados a ella (sin repetir). Devuelve línea → lista de nombres.
export async function assetsForLines(supabase: Supabase, lineIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!lineIds.length) return out;

  const own = await ownAssetsForLines(supabase, lineIds);
  const rest = lineIds.filter((id) => !own.has(id));

  const sources: { contract_item_id: string; item_id: string }[] = [];
  for (const ids of chunks(rest)) {
    const { data } = await supabase.from("supply_sources").select("contract_item_id, item_id").in("contract_item_id", ids);
    sources.push(...((data ?? []) as { contract_item_id: string; item_id: string }[]));
  }
  const itemIds = [...new Set(sources.map((s) => s.item_id))];
  const links: { item_id: string; asset_id: string }[] = [];
  for (const ids of chunks(itemIds)) {
    const { data } = await supabase.from("item_assets").select("item_id, asset_id").in("item_id", ids);
    links.push(...((data ?? []) as { item_id: string; asset_id: string }[]));
  }
  const names = new Map<string, string>();
  for (const ids of chunks([...new Set(links.map((l) => l.asset_id))])) {
    const { data } = await supabase.from("assets").select("id, name, brand, model").in("id", ids);
    for (const a of (data ?? []) as { id: string; name: string; brand: string | null; model: string | null }[]) names.set(a.id, label(a));
  }
  for (const [lineId, list] of own) out.set(lineId, list.map((a) => a.name));
  const byItem = new Map<string, string[]>();
  for (const l of links) byItem.set(l.item_id, [...(byItem.get(l.item_id) ?? []), names.get(l.asset_id) ?? ""].filter(Boolean));
  for (const s of sources) {
    const cur = out.get(s.contract_item_id) ?? [];
    for (const a of byItem.get(s.item_id) ?? []) if (!cur.includes(a)) cur.push(a);
    out.set(s.contract_item_id, cur);
  }
  return out;
}
