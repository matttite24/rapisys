import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;
const chunks = <T,>(xs: T[], n = 150) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));

const label = (a: { name: string; brand: string | null; model: string | null }) => {
  const detail = [a.brand, a.model].filter(Boolean).join(" ");
  return detail && !a.name.toLowerCase().includes(detail.toLowerCase()) ? `${a.name} (${detail})` : a.name;
};

// Activos de cada línea del proceso: el que se le asignó en Abastecimiento y, si no tiene, los relacionados con los
// productos asignados a ella (sin repetir). Devuelve línea → lista de nombres.
export async function assetsForLines(supabase: Supabase, lineIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!lineIds.length) return out;

  const own = new Map<string, string>();
  for (const ids of chunks(lineIds)) {
    const { data } = await supabase.from("contract_items").select("id, asset_id").in("id", ids).not("asset_id", "is", null);
    for (const r of (data ?? []) as { id: string; asset_id: string }[]) own.set(r.id, r.asset_id);
  }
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
  const assetIds = [...new Set([...own.values(), ...links.map((l) => l.asset_id)])];
  const names = new Map<string, string>();
  for (const ids of chunks(assetIds)) {
    const { data } = await supabase.from("assets").select("id, name, brand, model").in("id", ids);
    for (const a of (data ?? []) as { id: string; name: string; brand: string | null; model: string | null }[]) names.set(a.id, label(a));
  }
  for (const [lineId, assetId] of own) out.set(lineId, [names.get(assetId) ?? ""].filter(Boolean));
  const byItem = new Map<string, string[]>();
  for (const l of links) byItem.set(l.item_id, [...(byItem.get(l.item_id) ?? []), names.get(l.asset_id) ?? ""].filter(Boolean));
  for (const s of sources) {
    const cur = out.get(s.contract_item_id) ?? [];
    for (const a of byItem.get(s.item_id) ?? []) if (!cur.includes(a)) cur.push(a);
    out.set(s.contract_item_id, cur);
  }
  return out;
}
