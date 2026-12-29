// Base por ítem de un proceso: una sola tabla con una fila por ítem de cada factura (más lo que se usó de facturas de otros procesos y
// lo que no tiene factura), con lo comprado, lo entregado y lo que queda en bodega en la misma fila. Está pensada para armar reportes en
// pantalla (report-grid). itemBaseSheet no toca la base: se prueba sola.
import type { SupabaseClient } from "@supabase/supabase-js";
import { chunks, loadLooseLots, readAll } from "@/lib/acquisition-report";
import { loadInvoiceData } from "@/lib/invoice-data";
import { monthOf } from "@/lib/months";
import { purchaseCode } from "@/lib/purchase-code";
import type { Cell, TableSheet } from "@/lib/table-excel";
import { finalUnitCost } from "@/lib/vat-cost";

type Costed = { unit_cost_cents: number | null; unit_freight_cents: number | null };
export type BaseLine = Costed & {
  id: string; item_id: string; quantity: number; received_qty: number; vat_rate: number | null; net_unit_cost_cents: number | null; is_service: boolean;
  purchases: { contract_id: string; seq: number | null; number: string | null; purchased_on: string; charged_on: string; supplier_id: string | null };
};
export type BaseLot = Costed & { id: string; item_id: string; purchase_line_id: string | null; supplier_id: string | null; remaining_qty: number };
export type BaseSource = Costed & { id: string; contract_item_id: string; item_id: string; quantity: number; purchase_line_id: string | null; stock_lots: { purchase_line_id: string | null; supplier_id: string | null } | null };
export type BaseTarget = { contract_id: string; description: string; list: string; assets: string[] };
export type BaseDelivery = { number: number; date: string };

export type ItemBase = {
  contractId: string;
  range: { from?: string; to?: string };
  // Líneas de factura del proceso y las de otros procesos de donde salió algo para este (ya dentro del rango de compra).
  lines: BaseLine[];
  // Lotes con unidades en bodega: los de esas líneas y los que no tienen factura.
  lots: BaseLot[];
  // Lo asignado: a este proceso (de cualquier origen) y a otros, si salió de una factura de este.
  sources: BaseSource[];
  targets: Map<string, BaseTarget>;
  // Entregas vigentes de cada línea del proceso.
  deliveries: Map<string, BaseDelivery[]>;
  items: Map<string, { name: string; sku: string | null; part_numbers: string[] | null; is_service: boolean }>;
  suppliers: Map<string, string>;
  // Estado de pago por código de factura.
  payState: Map<string, string>;
};

const n = (v: unknown) => Number(v ?? 0);
const qty = (v: number) => Math.round(v * 100) / 100;
const lineOf = (s: BaseSource) => s.purchase_line_id ?? s.stock_lots?.purchase_line_id ?? null;
const list = (xs: Iterable<string>) => [...new Set(xs)].filter(Boolean).sort((a, b) => a.localeCompare(b, "es", { numeric: true })).join("; ");

type Sum = { qty: number; cents: number };
const add = (list: { quantity: number; unit: number }[]): Sum => ({ qty: qty(list.reduce((t, x) => t + x.quantity, 0)), cents: Math.round(list.reduce((t, x) => t + x.quantity * x.unit, 0)) });

export function itemBaseSheet(d: ItemBase): TableSheet {
  const ranged = Boolean(d.range.from || d.range.to);
  const inRange = (iso: string) => (!d.range.from || iso >= d.range.from) && (!d.range.to || iso <= d.range.to);
  const isHere = (s: BaseSource) => d.targets.get(s.contract_item_id)?.contract_id === d.contractId;
  const push = <T,>(map: Map<string, T[]>, key: string, x: T) => {
    const cur = map.get(key);
    if (cur) cur.push(x);
    else map.set(key, [x]);
  };
  const looseKey = (supplier: string | null | undefined, item: string) => `${supplier ?? ""}|${item}`;

  const byLine = new Map<string, BaseSource[]>();
  const looseSources = new Map<string, BaseSource[]>();
  for (const s of d.sources) {
    const line = lineOf(s);
    if (line) push(byLine, line, s);
    // Sin factura no hay fecha de compra: con un rango, solo lo de líneas con una entrega dentro de él.
    else if (isHere(s) && (!ranged || (d.deliveries.get(s.contract_item_id) ?? []).some((x) => inRange(x.date)))) push(looseSources, looseKey(s.stock_lots?.supplier_id, s.item_id), s);
  }
  const lotsByLine = new Map<string, BaseLot[]>();
  const looseLots = new Map<string, BaseLot[]>();
  for (const l of d.lots) {
    if (l.purchase_line_id) push(lotsByLine, l.purchase_line_id, l);
    else push(looseLots, looseKey(l.supplier_id, l.item_id), l);
  }

  // Las columnas de uso (cuánto y dónde) de una fila, con el IVA de su factura (15 % si no tiene).
  const usage = (sources: BaseSource[], lots: BaseLot[], vat: number | null) => {
    const cost = (s: BaseSource) => ({ quantity: n(s.quantity), unit: finalUnitCost(n(s.unit_cost_cents), vat, s.unit_freight_cents) });
    const here = sources.filter(isHere);
    const delivered = here.filter((s) => d.deliveries.has(s.contract_item_id));
    const targets = here.flatMap((s) => d.targets.get(s.contract_item_id) ?? []);
    const drops = delivered.flatMap((s) => d.deliveries.get(s.contract_item_id) ?? []);
    return {
      delivered: add(delivered.map(cost)),
      pending: add(here.filter((s) => !d.deliveries.has(s.contract_item_id)).map(cost)),
      others: add(sources.filter((s) => !isHere(s)).map(cost)),
      stock: add(lots.map((l) => ({ quantity: n(l.remaining_qty), unit: finalUnitCost(n(l.unit_cost_cents), vat, l.unit_freight_cents) }))),
      assigned: sources.reduce((t, s) => t + n(s.quantity), 0),
      where: [list(targets.map((t) => t.description)), list(targets.map((t) => t.list)), list(targets.flatMap((t) => t.assets)), list(drops.map((x) => `ENT-${String(x.number).padStart(3, "0")}`)), drops.map((x) => x.date).sort().at(-1) ?? null] as Cell[],
    };
  };
  const about = (itemId: string, service?: boolean): Cell[] => {
    const it = d.items.get(itemId);
    return [it?.name ?? "Ítem eliminado", it?.sku ?? "", (it?.part_numbers ?? []).join(", "), (service ?? it?.is_service) ? "Servicio" : "Producto"];
  };
  const supplier = (id: string | null | undefined) => (id && d.suppliers.get(id)) || "—";

  const rows: Cell[][] = [];
  const sorted = [...d.lines].sort((a, b) => a.purchases.purchased_on.localeCompare(b.purchases.purchased_on) || n(a.purchases.seq) - n(b.purchases.seq));
  for (const own of [true, false]) {
    for (const l of sorted) {
      const p = l.purchases;
      if ((p.contract_id === d.contractId) !== own) continue;
      const code = purchaseCode(p.seq);
      const service = l.is_service || Boolean(d.items.get(l.item_id)?.is_service);
      const u = usage(byLine.get(l.id) ?? [], service ? [] : (lotsByLine.get(l.id) ?? []), l.vat_rate);
      const unit = finalUnitCost(n(l.net_unit_cost_cents ?? l.unit_cost_cents), l.vat_rate, l.unit_freight_cents);
      rows.push([
        own ? "Factura del proceso" : "Factura de otro proceso", p.purchased_on, monthOf(p.charged_on), code, p.number ?? "Sin número", supplier(p.supplier_id), own ? (d.payState.get(code) ?? "") : "", ...about(l.item_id, service),
        // Lo comprado, lo que queda y lo de otros procesos es del proceso de la factura: aquí solo cuenta lo que se usó.
        own ? n(l.quantity) : null, Math.round(unit), own ? Math.round(n(l.quantity) * unit) : null,
        u.pending.qty, u.pending.cents, u.delivered.qty, u.delivered.cents,
        own ? u.others.qty : null, own ? u.others.cents : null, own ? u.stock.qty : null, own ? u.stock.cents : null,
        own ? qty(Math.max(0, n(l.quantity) - u.assigned)) : null, own ? qty(Math.max(0, n(l.quantity) - n(l.received_qty))) : null, ...u.where,
      ]);
    }
  }
  const loose = [...new Set([...looseSources.keys(), ...looseLots.keys()])].map((key): Cell[] => {
    const sources = looseSources.get(key) ?? [];
    const [supplierId, itemId] = key.split("|");
    const u = usage(sources, d.items.get(itemId)?.is_service ? [] : (looseLots.get(key) ?? []), null);
    return ["Carga inicial", null, "", "", "", supplier(supplierId), "", ...about(itemId), null, null, null, u.pending.qty, u.pending.cents, u.delivered.qty, u.delivered.cents, null, null, u.stock.qty, u.stock.cents, null, null, ...u.where];
  }).filter((r) => [14, 16, 20].some((i) => n(r[i]) > 0));
  rows.push(...loose.sort((a, b) => String(a[5]).localeCompare(String(b[5])) || String(a[7]).localeCompare(String(b[7]))));

  return {
    name: "Base por ítem", title: "Base por ítem", totalLabel: "Total",
    cols: [
      { title: "Origen", width: 22 }, { title: "Fecha de compra", width: 14, fmt: "date" }, { title: "Período", width: 10, fmt: "text" }, { title: "Factura", width: 11 }, { title: "N.º de factura", width: 20, fmt: "text" }, { title: "Proveedor", width: 30 }, { title: "Estado de pago", width: 18 },
      { title: "Ítem", width: 42 }, { title: "SKU", width: 14, fmt: "text" }, { title: "N.º de parte", width: 20, fmt: "text" }, { title: "Tipo", width: 11 },
      { title: "Cant. comprada", width: 11, fmt: "qty", total: true }, { title: "Costo final unit.", width: 14, fmt: "usd" }, { title: "Comprado", width: 15, fmt: "usd", total: true },
      { title: "Cant. por entregar", width: 11, fmt: "qty", total: true }, { title: "Por entregar", width: 15, fmt: "usd", total: true },
      { title: "Cant. entregada", width: 11, fmt: "qty", total: true }, { title: "Entregado", width: 15, fmt: "usd", total: true },
      { title: "Cant. en otros procesos", width: 11, fmt: "qty", total: true }, { title: "En otros procesos", width: 15, fmt: "usd", total: true },
      { title: "Cant. en bodega", width: 11, fmt: "qty", total: true }, { title: "En bodega", width: 15, fmt: "usd", total: true },
      { title: "Cant. sin asignar", width: 11, fmt: "qty", total: true }, { title: "Cant. por recibir", width: 11, fmt: "qty", total: true },
      { title: "Usado en", width: 42 }, { title: "Lista", width: 26 }, { title: "Activo", width: 26 }, { title: "Entregas", width: 18 }, { title: "Última entrega", width: 14, fmt: "date" },
    ],
    rows,
    empty: "Este proceso no tiene ítems comprados ni entregados en el período.",
    notes: [
      "Una fila por ítem de cada factura. Los valores llevan IVA, el descuento de la factura y el transporte. Las líneas de transporte no van aparte: su costo ya está repartido en los ítems.",
      "Por entregar = asignado a una línea de este proceso que todavía no tiene entrega. Entregado = asignado a una línea con entrega vigente. En otros procesos = lo que salió de esta factura para otro proceso.",
      "En bodega = lo que queda hoy disponible, sin reservar. Sin asignar = comprado menos todo lo asignado, y puede incluir unidades por recibir; esas dos columnas no se suman con las demás.",
      "«Factura de otro proceso»: ítems comprados en otro proceso y usados en este; solo se cuenta lo usado aquí. «Carga inicial»: ítems sin factura; lo que queda en bodega es de toda la organización.",
      "Período = mes al que se carga la factura (el de su fecha o el elegido en Compras), y por él cortan las fechas del reporte; lo entregado y lo que queda son a hoy. Sin factura, solo cuentan las líneas con una entrega dentro del período.",
    ],
  };
}

export async function loadItemBase(supabase: SupabaseClient, orgId: string, contractId: string, range: { from?: string; to?: string }): Promise<TableSheet | null> {
  // Consulta por ids en grupos (la dirección no puede llevar miles); null si alguna falla.
  const byIds = async <T,>(ids: Iterable<string | null | undefined>, query: (ids: string[], a: number, b: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[] | null> => {
    const unique = [...new Set(ids)].filter((x): x is string => !!x);
    const pages = await Promise.all(chunks(unique).map((g) => readAll<T>((a, b) => query(g, a, b))));
    return pages.some((p) => p === null) ? null : pages.flatMap((p) => p!);
  };
  const LINE = "id, item_id, quantity, received_qty, vat_rate, unit_cost_cents, net_unit_cost_cents, unit_freight_cents, is_service, purchases!inner(contract_id, seq, number, purchased_on, charged_on, supplier_id, status)";
  const SOURCE = "id, contract_item_id, item_id, quantity, unit_cost_cents, unit_freight_cents, purchase_line_id, stock_lots(purchase_line_id, supplier_id)";
  const LOT = "id, item_id, purchase_line_id, supplier_id, remaining_qty, unit_cost_cents, unit_freight_cents";

  const [own, used, looseLots, invoices] = await Promise.all([
    readAll<BaseLine>((a, b) => {
      let q = supabase.from("purchase_lines").select(LINE).eq("organization_id", orgId).eq("purchases.contract_id", contractId).eq("purchases.status", "complete").eq("is_freight", false);
      if (range.from) q = q.gte("purchases.charged_on", range.from);
      if (range.to) q = q.lte("purchases.charged_on", range.to);
      return q.order("id").range(a, b);
    }),
    readAll<BaseSource>((a, b) => supabase.from("supply_sources").select(`${SOURCE}, contract_items!inner(contract_id)`).eq("contract_items.contract_id", contractId).order("id").range(a, b)),
    loadLooseLots(supabase, orgId),
    loadInvoiceData(supabase, orgId, contractId, range),
  ]);
  if (!own || !used || !looseLots || !invoices) return null;

  const ownIds = new Set(own.map((l) => l.id));
  // Todos los lotes de esas líneas, también los vacíos: lo que salió de ellos hay que contarlo.
  const [foreign, lots, direct] = await Promise.all([
    byIds<BaseLine>(used.map(lineOf).filter((id) => id && !ownIds.has(id)), (g, a, b) => supabase.from("purchase_lines").select(LINE).in("id", g).order("id").range(a, b)),
    byIds<BaseLot>(ownIds, (g, a, b) => supabase.from("stock_lots").select(LOT).in("purchase_line_id", g).order("id").range(a, b)),
    byIds<BaseSource>(ownIds, (g, a, b) => supabase.from("supply_sources").select(SOURCE).in("purchase_line_id", g).order("id").range(a, b)),
  ]);
  if (!foreign || !lots || !direct) return null;
  const fromLots = await byIds<BaseSource>(lots.map((l) => l.id), (g, a, b) => supabase.from("supply_sources").select(SOURCE).in("lot_id", g).order("id").range(a, b));
  if (!fromLots) return null;

  const lines = [
    ...own,
    // Las de este proceso que no están en `own` quedaron fuera por la fecha de compra.
    ...foreign.filter((l) => l.purchases.contract_id !== contractId && (!range.from || l.purchases.charged_on >= range.from) && (!range.to || l.purchases.charged_on <= range.to)),
  ];
  const sources = [...new Map([...used, ...direct, ...fromLots].map((s) => [s.id, s])).values()];
  const targetIds = sources.map((s) => s.contract_item_id);
  type Target = { id: string; contract_id: string; description: string | null; list_id: string | null };
  const [targets, drops, lineAssets, items, suppliers] = await Promise.all([
    byIds<Target>(targetIds, (g, a, b) => supabase.from("contract_items").select("id, contract_id, description, list_id").in("id", g).order("id").range(a, b)),
    byIds<{ contract_item_id: string; deliveries: { number: number; delivered_on: string } }>(targetIds, (g, a, b) => supabase.from("delivery_lines").select("contract_item_id, deliveries!inner(number, delivered_on, voided_at)").in("contract_item_id", g).is("deliveries.voided_at", null).order("id").range(a, b)),
    byIds<{ contract_item_id: string; asset_id: string }>(targetIds, (g, a, b) => supabase.from("contract_item_assets").select("contract_item_id, asset_id").in("contract_item_id", g).order("contract_item_id").order("asset_id").range(a, b)),
    byIds<{ id: string; name: string; sku: string | null; part_numbers: string[] | null; is_service: boolean }>([...lines, ...sources, ...looseLots].map((x) => x.item_id), (g, a, b) => supabase.from("items").select("id, name, sku, part_numbers, is_service").in("id", g).order("id").range(a, b)),
    byIds<{ id: string; name: string }>([...lines.map((l) => l.purchases.supplier_id), ...looseLots.map((l) => l.supplier_id), ...sources.map((s) => s.stock_lots?.supplier_id)], (g, a, b) => supabase.from("suppliers").select("id, name").in("id", g).order("id").range(a, b)),
  ]);
  if (!targets || !drops || !lineAssets || !items || !suppliers) return null;
  const lists = await byIds<{ id: string; name: string; asset_id: string | null }>(targets.map((t) => t.list_id), (g, a, b) => supabase.from("contract_lists").select("id, name, asset_id").in("id", g).order("id").range(a, b));
  if (!lists) return null;
  const assets = await byIds<{ id: string; name: string }>([...lineAssets.map((x) => x.asset_id), ...lists.map((l) => l.asset_id)], (g, a, b) => supabase.from("assets").select("id, name").in("id", g).order("id").range(a, b));
  if (!assets) return null;

  const listOf = new Map(lists.map((l) => [l.id, l]));
  const assetName = new Map(assets.map((a) => [a.id, a.name]));
  const assetsOf = new Map<string, string[]>();
  for (const x of lineAssets) assetsOf.set(x.contract_item_id, [...(assetsOf.get(x.contract_item_id) ?? []), assetName.get(x.asset_id) ?? ""]);
  const deliveries = new Map<string, BaseDelivery[]>();
  for (const x of drops) deliveries.set(x.contract_item_id, [...(deliveries.get(x.contract_item_id) ?? []), { number: n(x.deliveries.number), date: x.deliveries.delivered_on }]);

  return itemBaseSheet({
    contractId, range, lines, sources, deliveries,
    lots: [...lots.filter((l) => n(l.remaining_qty) > 0), ...looseLots],
    targets: new Map(targets.map((t) => {
      const l = t.list_id ? listOf.get(t.list_id) : undefined;
      // Los activos de la línea o, si no tiene, el de su lista.
      return [t.id, { contract_id: t.contract_id, description: t.description ?? "", list: l?.name ?? "", assets: assetsOf.get(t.id) ?? (l?.asset_id ? [assetName.get(l.asset_id) ?? ""] : []) }];
    })),
    items: new Map(items.map((i) => [i.id, i])),
    suppliers: new Map(suppliers.map((s) => [s.id, s.name])),
    payState: new Map(invoices.invoices.map((i) => [i.code, i.state])),
  });
}
