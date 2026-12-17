// Datos de los reportes de cobro y de entrega de un proceso, listos para cualquier salida: el Excel (billing-excel, delivery-excel) y
// el documento para imprimir o guardar como PDF (report-docs). Antes vivían dentro de cada ruta de Excel; aquí se leen una sola vez.
import type { SupabaseClient } from "@supabase/supabase-js";
import { lineCostCents } from "@/components/delivery-lines";
import { parseBillingColumns } from "@/lib/billing-columns";
import type { BillingExcelInput, BillingExcelLine, ConsolidatedDelivery, ConsolidatedInput, ItemsExcelRow } from "@/lib/billing-excel";
import { queryDate } from "@/lib/date-params";
import { formatIso } from "@/lib/dates";
import { parseDeliveryColumns, parseRowNumbers } from "@/lib/delivery-columns";
import { splitLineByAssets, type DeliveryExcelInput, type DeliveryExcelLine } from "@/lib/delivery-excel";
import { assetsForLines, ownAssetsForLines } from "@/lib/line-assets";
import { loadLineProducts } from "@/lib/line-products";
import { logDbError } from "@/lib/db-error";
import { unitLabel } from "@/lib/units";

// Proceso ya validado (getContract): su código, nombre y cliente.
export type ContractRef = { id: string; code: string; name: string; clientId: string };
export type ContractInfo = { code: string; name: string; client: string };
// `null` = falló la base; "not-found" = la entrega no existe en este proceso.
export type Loaded<T> = T | null | "not-found";

const PAGE = 200;

type Raw = {
  id: string; description: string; part_number: string | null; quantity: number; unit: string; reference_cents: number | null;
  cost_cents: number; sources: number; unknown: number; margin_override: number | null; excluded: boolean;
};

const toLine = (r: Raw): BillingExcelLine => ({
  description: r.description, part_number: r.part_number, quantity: Number(r.quantity), unit: r.unit,
  referenceCents: r.reference_cents === null ? null : Number(r.reference_cents),
  costCents: Number(r.cost_cents), sources: Number(r.sources), unknown: Number(r.unknown),
  marginOverride: r.margin_override === null ? null : Number(r.margin_override), excluded: r.excluded,
});

export const deliveryCode = (n: number) => `ENT-${String(Number(n)).padStart(3, "0")}`;

export async function contractInfo(supabase: SupabaseClient, c: ContractRef): Promise<ContractInfo> {
  const { data } = await supabase.from("clients").select("name").eq("id", c.clientId).maybeSingle();
  return { code: c.code, name: c.name, client: (data?.name as string | undefined) ?? "—" };
}

// Todas las líneas de cobro de una entrega, de a 200 (el máximo que devuelve la función).
async function billingLinesOf(supabase: SupabaseClient, deliveryId: string): Promise<Raw[] | null> {
  const all: Raw[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.rpc("contract_billing_lines", { p_delivery_id: deliveryId, p_offset: offset, p_limit: PAGE });
    if (error || !data) {
      if (error) logDbError("reporte · líneas de cobro", error);
      return null;
    }
    const page = (data as { lines: Raw[] }).lines;
    all.push(...page);
    if (page.length < PAGE) return all;
  }
}

// Proveedor de cada línea de cobro: el de los productos de la bodega que la cubrieron. Un producto sin proveedor viene de la carga inicial.
async function suppliersForLines(supabase: SupabaseClient, lineIds: string[]): Promise<Map<string, string> | null> {
  try {
    const products = await loadLineProducts(supabase, lineIds, (e) => new Error(e.message));
    return new Map([...products].map(([id, ps]) => [id, [...new Set(ps.map((p) => p.supplier || "Carga inicial"))].join("; ")]));
  } catch {
    return null;
  }
}

// Cobro consolidado: entregas vigentes (o las de ?entregas=, o las del rango ?desde=&hasta=) con todas sus líneas y activos.
export async function loadConsolidated(supabase: SupabaseClient, c: ContractRef, params: URLSearchParams): Promise<ConsolidatedInput | null> {
  const from = queryDate(params.get("desde") ?? undefined);
  const to = queryDate(params.get("hasta") ?? undefined);
  let q = supabase.from("deliveries").select("id, number, delivered_on, received_by, list_id").eq("contract_id", c.id).is("voided_at", null);
  if (from) q = q.gte("delivered_on", from);
  if (to) q = q.lte("delivered_on", to);
  const picked = (params.get("entregas") ?? "").split(",").filter((v) => /^[0-9a-f-]{36}$/i.test(v)).slice(0, 200);
  if (picked.length) q = q.in("id", picked);
  const [{ data: ds, error }, contract, lists] = await Promise.all([
    q.order("number").limit(500),
    contractInfo(supabase, c),
    supabase.from("contract_lists").select("id, name").eq("contract_id", c.id),
  ]);
  if (error) {
    logDbError("reporte · entregas", error);
    return null;
  }
  const listName = new Map(((lists.data ?? []) as { id: string; name: string }[]).map((l) => [l.id, l.name]));
  const rows = (ds ?? []) as { id: string; number: number; delivered_on: string; received_by: string | null; list_id: string }[];

  // Las líneas de cada entrega se piden a la vez, de a 8 entregas: una tras otra, el archivo tardaba tanto como entregas hubiera.
  const fetched: (Raw[] | null)[] = [];
  for (let i = 0; i < rows.length; i += 8) fetched.push(...(await Promise.all(rows.slice(i, i + 8).map((d) => billingLinesOf(supabase, d.id)))));
  if (fetched.some((x) => x === null)) return null;

  const deliveries: ConsolidatedDelivery[] = [];
  const refs: { lineId: string; line: BillingExcelLine }[] = [];
  rows.forEach((d, k) => {
    const lines = (fetched[k] as Raw[]).map((r) => {
      const line = toLine(r);
      refs.push({ lineId: r.id, line });
      return line;
    });
    deliveries.push({
      code: deliveryCode(d.number), date: formatIso(d.delivered_on), dateIso: d.delivered_on,
      list: (listName.get(d.list_id) ?? "—").split(" · ")[0], receivedBy: d.received_by, lines,
    });
  });
  const [assets, suppliers] = await Promise.all([assetsForLines(supabase, refs.map((r) => r.lineId)), suppliersForLines(supabase, refs.map((r) => r.lineId))]);
  if (!suppliers) return null;
  for (const { lineId, line } of refs) {
    line.assets = assets.get(lineId) ?? [];
    line.suppliers = suppliers.get(lineId) ?? "";
  }
  return { contract, deliveries, columns: parseBillingColumns(params.get("cols"), true) };
}

// Cobro de UNA entrega ya revisada: todas sus líneas con los ajustes de margen y sus activos.
export async function loadDeliveryBilling(supabase: SupabaseClient, c: ContractRef, deliveryId: string, params: URLSearchParams): Promise<Loaded<BillingExcelInput>> {
  if (!/^[0-9a-f-]{36}$/i.test(deliveryId)) return "not-found";
  const { data: d } = await supabase.from("deliveries").select("id, number, delivered_on, received_by, list_id, voided_at").eq("id", deliveryId).eq("contract_id", c.id).maybeSingle();
  if (!d) return "not-found";
  const [list, contract, raw] = await Promise.all([
    supabase.from("contract_lists").select("name").eq("id", d.list_id).maybeSingle(),
    contractInfo(supabase, c),
    billingLinesOf(supabase, deliveryId),
  ]);
  if (!raw) return null;
  const lines = raw.map(toLine);
  const [assets, suppliers] = await Promise.all([assetsForLines(supabase, raw.map((r) => r.id)), suppliersForLines(supabase, raw.map((r) => r.id))]);
  if (!suppliers) return null;
  lines.forEach((line, i) => {
    line.assets = assets.get(raw[i].id) ?? [];
    line.suppliers = suppliers.get(raw[i].id) ?? "";
  });
  return {
    contract,
    delivery: {
      code: deliveryCode(d.number), date: formatIso(d.delivered_on), dateIso: d.delivered_on as string,
      list: ((list.data?.name as string | undefined) ?? "—").split(" · ")[0], receivedBy: d.received_by, voided: d.voided_at !== null,
    },
    lines,
    columns: parseBillingColumns(params.get("cols")),
  };
}

// Hoja de una entrega: cada línea con los productos que la cubrieron, su proveedor, activo y costo final. ?rows= y ?cols= filtran.
export async function loadDeliverySheet(supabase: SupabaseClient, c: ContractRef, deliveryId: string, params: URLSearchParams): Promise<Loaded<DeliveryExcelInput>> {
  if (!/^[0-9a-f-]{36}$/i.test(deliveryId)) return "not-found";
  const { data: d } = await supabase
    .from("deliveries")
    .select("id, number, delivered_on, received_by, list_id, voided_at, voided_lines")
    .eq("id", deliveryId).eq("contract_id", c.id).maybeSingle();
  if (!d) return "not-found";

  const voided = d.voided_at !== null;
  const dateText = formatIso(d.delivered_on);
  const [list, contract, dl] = await Promise.all([
    supabase.from("contract_lists").select("name").eq("id", d.list_id).maybeSingle(),
    contractInfo(supabase, c),
    supabase.from("delivery_lines").select("contract_item_id, quantity").eq("delivery_id", deliveryId),
  ]);
  const delivered = (dl.data ?? []) as { contract_item_id: string; quantity: number }[];
  const qty = new Map(delivered.map((l) => [l.contract_item_id, Number(l.quantity)]));

  let lines: DeliveryExcelLine[];
  if (voided) {
    lines = ((d.voided_lines ?? []) as { part_number: string | null; description: string; quantity: number; unit: string }[]).map((l, i) => ({
      n: i + 1, date: dateText, partNumber: l.part_number ?? "", description: l.description, asset: "", quantity: Number(l.quantity), unit: unitLabel(l.unit), products: "", suppliers: "", costCents: null,
    }));
  } else {
    const { data: items } = delivered.length
      ? await supabase.from("contract_items").select("id, part_number, description, unit").eq("contract_id", c.id).eq("list_id", d.list_id).order("created_at").order("id").limit(1000)
      : { data: [] };
    const rows = ((items ?? []) as { id: string; part_number: string | null; description: string; unit: string }[]).map((it, i) => ({ ...it, n: i + 1 })).filter((it) => qty.has(it.id));
    let products;
    try {
      products = await loadLineProducts(supabase, rows.map((r) => r.id), () => new Error("productos"));
    } catch {
      return null;
    }
    // Activo de cada línea: el asignado en Abastecimiento y, si no tiene, el de la lista.
    const byLine = await assetsForLines(supabase, rows.map((r) => r.id));
    // Activos asignados a la línea (uno por unidad): con más de uno, el reporte lleva una fila por unidad.
    const own = await ownAssetsForLines(supabase, rows.map((r) => r.id));
    lines = rows.flatMap((it) => {
      const ps = products.get(it.id) ?? [];
      const line: DeliveryExcelLine = {
        n: it.n, date: dateText, asset: byLine.get(it.id)?.join("; ") ?? "", partNumber: it.part_number ?? "", description: it.description, quantity: qty.get(it.id) ?? 0, unit: unitLabel(it.unit),
        products: ps.map((p) => (ps.length > 1 ? `${p.name} (${p.quantity})` : p.name)).join("\n"),
        suppliers: [...new Set(ps.map((p) => p.supplier).filter(Boolean))].join("\n"),
        costCents: lineCostCents(ps),
      };
      return splitLineByAssets(line, (own.get(it.id) ?? []).map((a) => a.name));
    });
  }

  // Filas elegidas en el modal (?rows=1,2,5); sin indicar, todas.
  const only = parseRowNumbers(params.get("rows"));
  if (only) lines = lines.filter((l) => only.has(l.n));
  return {
    contract,
    delivery: { code: deliveryCode(d.number), date: dateText, list: ((list.data?.name as string | undefined) ?? "—").split(" · ")[0], receivedBy: d.received_by, voided },
    lines,
    columns: parseDeliveryColumns(params.get("cols")),
  };
}

// Consolidado de ítems: todos los ítems entregados (entregas vigentes) con su fecha, entrega, activo y costo.
type RawItem = { number: number; delivered_on: string; description: string; cost_cents: number; sources: number; assets: string[] };
export async function loadItems(supabase: SupabaseClient, c: ContractRef): Promise<{ contract: ContractInfo; rows: ItemsExcelRow[] } | null> {
  const contract = await contractInfo(supabase, c);
  const rows: ItemsExcelRow[] = [];
  for (let offset = 0, total = Infinity; offset < total; offset += PAGE) {
    const { data, error } = await supabase.rpc("contract_billing_items", { p_contract_id: c.id, p_offset: offset, p_limit: PAGE });
    if (error || !data) return null;
    const view = data as { total: number; items: RawItem[] };
    total = Number(view.total);
    for (const r of view.items) {
      rows.push({ dateIso: r.delivered_on, delivery: deliveryCode(r.number), description: r.description, assets: r.assets, costCents: Number(r.sources) > 0 ? Number(r.cost_cents) : null });
    }
    if (view.items.length === 0) break;
  }
  return { contract, rows };
}
