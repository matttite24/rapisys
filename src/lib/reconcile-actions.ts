"use server";

import { finalUnitCost, withVat } from "@/lib/vat-cost";
import { revalidatePath } from "next/cache";
import { getOrgId } from "@/lib/orgs";
import { logDbError } from "@/lib/db-error";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { applySearchColumn, cleanSearch } from "@/lib/search";

export type InvoiceLine = {
  id: string; // línea de factura
  itemId: string;
  name: string;
  tdrName?: string | null;
  sku: string | null;
  partNumbers: string[];
  // Código tal como vino en la factura; si no hay, el del producto.
  code: string;
  // Costo final por unidad: el de la factura con IVA, más el transporte repartido, menos el descuento al pagar, si lo hubo.
  unitCostCents: number;
  // Precio de la factura con IVA (sin transporte ni descuento), solo si difiere del final.
  invoiceUnitCostCents?: number;
  quantity: number;
  received: number;
  // Unidades ya tomadas por líneas del proceso (de la bodega o reservadas por llegar).
  assigned: number;
  // Por llegar y sin reservar.
  available: number;
  // Ya llegó y sigue libre en la bodega (lotes de esta línea de factura con existencias).
  inStock: number;
  lots: { id: string; remaining: number }[];
  // Lo que todavía se puede asignar de esta línea: lo que ya llegó y lo que viene.
  free: number;
  // Servicio de la factura (torno, reparación…): no es mercadería; el panel lo muestra aparte.
  isService?: boolean;
  // De qué factura sale (solo en la lista de servicios del proceso, que junta varias facturas).
  invoice?: { id: string; number: string; supplier: string };
};

// Costo final de una línea de factura y, si difiere en al menos un centavo, el precio con IVA que dice la factura.
function finalCost(l: { unit_cost_cents: number; net_unit_cost_cents: number | null; unit_freight_cents: number | null; vat_rate: number | null }) {
  const invoice = withVat(Number(l.unit_cost_cents), l.vat_rate);
  const final = finalUnitCost(l.net_unit_cost_cents !== null ? Number(l.net_unit_cost_cents) : Number(l.unit_cost_cents), l.vat_rate, l.unit_freight_cents);
  return { unitCostCents: final, ...(Math.round(final) !== Math.round(invoice) ? { invoiceUnitCostCents: invoice } : {}) };
}

// Líneas de una factura completa del proceso, en el orden de la factura, con lo que ya se asignó de cada una.
export async function getInvoiceLines(org: string, contractId: string, invoiceId: string): Promise<InvoiceLine[]> {
  await requireUser();
  return loadInvoiceLines(org, contractId, { invoiceId });
}

export type ServicePage = { rows: InvoiceLine[]; next: number | null };

// Servicios de las facturas completas del proceso, por páginas (la lista del panel carga de a poco), con la factura de la que sale
// cada uno. `q` busca en el nombre del servicio; `onlyAvailable` deja solo los que aún se pueden asignar. `next` es desde dónde
// sigue la página siguiente (null si ya no hay más).
export async function getContractServices(
  org: string,
  contractId: string,
  opts: { offset?: number; limit?: number; q?: string; onlyAvailable?: boolean } = {},
): Promise<ServicePage> {
  await requireUser();
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const q = cleanSearch(opts.q ?? "");
  const rows: InvoiceLine[] = [];
  let offset = Math.max(opts.offset ?? 0, 0);
  // Con «solo disponibles» una tanda puede venir casi vacía: se piden más hasta llenar la página o acabar.
  for (;;) {
    const batch = await loadInvoiceLines(org, contractId, { services: true, offset, limit, q });
    offset += batch.length;
    rows.push(...(opts.onlyAvailable ? batch.filter((l) => l.free > 0) : batch));
    if (batch.length < limit) return { rows, next: null };
    if (rows.length >= limit) return { rows, next: offset };
  }
}

async function loadInvoiceLines(
  org: string,
  contractId: string,
  from: { invoiceId: string } | { services: true; offset: number; limit: number; q: string },
): Promise<InvoiceLine[]> {
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const supabase = await createClient();
  const services = "services" in from;

  // Leer páginas completas: el buscador local debe incluir también las líneas posteriores a la 1000.
  const pls: unknown[] = [];
  const batchSize = 500;
  // Los servicios llegan de a una página (from.offset / from.limit); una factura, completa.
  for (let offset = services ? from.offset : 0; ; offset += batchSize) {
    const size = services ? from.limit : batchSize;
    let query = supabase.from("purchase_lines")
      .select(`id, item_id, quantity, unit_cost_cents, net_unit_cost_cents, unit_freight_cents, vat_rate, received_qty, xml_code, new_part_number, is_service, purchase_id, purchases!inner(contract_id, status, number, supplier_id)${services && from.q ? ", items!inner(name)" : ""}`)
      .eq("organization_id", orgId).eq("is_freight", false)
      .eq("purchases.contract_id", contractId).eq("purchases.status", "complete");
    if (services) {
      query = query.eq("is_service", true);
      if (from.q) query = applySearchColumn(query, "items.name", from.q);
    } else query = query.eq("purchase_id", from.invoiceId);
    const ordered = services ? query.order("purchase_id").order("position").order("id") : query.order("position").order("id");
    const { data, error } = await ordered.range(offset, offset + size - 1);
    if (error) { logDbError("productos de factura", error); throw new Error("No se pudieron cargar los productos."); }
    pls.push(...(data ?? []));
    if (services || (data?.length ?? 0) < batchSize) break;
  }
  const lines = pls as {
    id: string; item_id: string; quantity: number; unit_cost_cents: number; net_unit_cost_cents: number | null; unit_freight_cents: number | null; vat_rate: number | null;
    received_qty: number; xml_code: string | null; new_part_number: string | null; is_service: boolean;
    purchase_id: string; purchases: { number: string; supplier_id: string | null } | { number: string; supplier_id: string | null }[];
  }[];
  if (!lines.length) return [];
  const purchaseOf = (l: (typeof lines)[number]) => (Array.isArray(l.purchases) ? l.purchases[0] : l.purchases);
  // En la lista de servicios cada línea dice de qué factura y proveedor sale.
  const supplierName = new Map<string, string>();
  if (services) {
    const ids = [...new Set(lines.map((l) => purchaseOf(l)?.supplier_id).filter((v): v is string => !!v))];
    if (ids.length) {
      const { data: sups } = await supabase.from("suppliers").select("id, name").in("id", ids);
      for (const sp of (sups ?? []) as { id: string; name: string }[]) supplierName.set(sp.id, sp.name);
    }
  }

  // Lotes de IDs pequeños (evitan URLs enormes). Los lotes se piden a la vez, y dentro de cada uno los productos, las
  // reservas y los lotes de stock también: antes eran decenas de consultas una tras otra.
  const fail = (error: unknown): never => { logDbError("productos de factura", error as never); throw new Error("No se pudieron cargar los productos."); };
  const pages = async (read: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>) => {
    const out: unknown[] = [];
    for (let offset = 0; ; offset += batchSize) {
      const { data, error } = await read(offset, offset + batchSize - 1);
      if (error) fail(error);
      out.push(...(data ?? []));
      if ((data?.length ?? 0) < batchSize) break;
    }
    return out;
  };
  const chunks: (typeof lines)[] = [];
  for (let start = 0; start < lines.length; start += 100) chunks.push(lines.slice(start, start + 100));
  const parts = await Promise.all(chunks.map(async (chunk) => {
    const ids = chunk.map((l) => l.id);
    const [itemResult, sources, lotRows] = await Promise.all([
      supabase.from("items").select("id, name, tdr_name, sku, part_numbers").in("id", [...new Set(chunk.map((l) => l.item_id))]),
      pages((from, to) => supabase.from("supply_sources").select("purchase_line_id, kind, quantity").in("purchase_line_id", ids).order("id").range(from, to)),
      pages((from, to) => supabase.from("stock_lots").select("id, purchase_line_id, remaining_qty, created_at").in("purchase_line_id", ids).gt("remaining_qty", 0).order("created_at").order("id").range(from, to)),
    ]);
    if (itemResult.error) fail(itemResult.error);
    return { items: itemResult.data ?? [], sources, lotRows };
  }));
  const items: unknown[] = parts.flatMap((p) => p.items);
  const sources: unknown[] = parts.flatMap((p) => p.sources);
  const lotRows: unknown[] = parts.flatMap((p) => p.lotRows);
  const lotsByLine = new Map<string, { id: string; remaining: number }[]>();
  for (const r of (lotRows ?? []) as { id: string; purchase_line_id: string; remaining_qty: number }[]) {
    let lots = lotsByLine.get(r.purchase_line_id);
    if (!lots) { lots = []; lotsByLine.set(r.purchase_line_id, lots); }
    lots.push({ id: r.id, remaining: Number(r.remaining_qty) });
  }
  const itemById = new Map(
    ((items ?? []) as { id: string; name: string; tdr_name: string | null; sku: string | null; part_numbers: string[] }[]).map((i) => [i.id, i]),
  );
  const assigned = new Map<string, number>();
  const pending = new Map<string, number>(); // lo reservado "por llegar" (kind compra)
  for (const s of (sources ?? []) as { purchase_line_id: string; kind: string; quantity: number }[]) {
    assigned.set(s.purchase_line_id, (assigned.get(s.purchase_line_id) ?? 0) + Number(s.quantity));
    if (s.kind === "compra") pending.set(s.purchase_line_id, (pending.get(s.purchase_line_id) ?? 0) + Number(s.quantity));
  }

  return lines.map((l) => {
    const item = itemById.get(l.item_id);
    const quantity = Number(l.quantity);
    const received = Number(l.received_qty);
    const lots = lotsByLine.get(l.id) ?? [];
    const inStock = lots.reduce((n, x) => n + x.remaining, 0);
    const available = Math.max(0, quantity - received - (pending.get(l.id) ?? 0));
    return {
      id: l.id,
      itemId: l.item_id,
      name: item?.name ?? "Producto eliminado",
      tdrName: item?.tdr_name ?? null,
      sku: item?.sku ?? null,
      partNumbers: item?.part_numbers ?? [],
      code: l.new_part_number || l.xml_code || item?.part_numbers?.[0] || item?.sku || "",
      ...finalCost(l),
      quantity,
      received,
      assigned: assigned.get(l.id) ?? 0,
      available,
      inStock,
      lots,
      free: available + inStock,
      isService: l.is_service,
      ...(services ? { invoice: { id: l.purchase_id, number: purchaseOf(l)?.number ?? "", supplier: supplierName.get(purchaseOf(l)?.supplier_id ?? "") ?? "" } } : {}),
    };
  });
}

const norm = (v: string) => v.toUpperCase().replace(/[\s\-_.]+/g, "");

export type Proposal = {
  key: string;
  purchaseLineId: string;
  code: string;
  name: string;
  targetId: string;
  targetN: number;
  listName: string;
  targetPart: string;
  qty: number;
  // De dónde sale: un lote que ya llegó (lotId) o lo que aún viene por llegar en la factura.
  lotId?: string;
};

// Cruza las líneas de la factura que aún tienen unidades por reservar con las líneas pendientes del proceso por
// número de parte (sin importar mayúsculas, espacios ni guiones). Reparte en el orden de la factura y de las listas,
// descontando lo que ya se propuso, así dos líneas con el mismo código no se pasan de lo que pide el proceso.
export async function proposeMatches(
  org: string,
  contractId: string,
  invoiceId: string,
): Promise<{ proposals: Proposal[]; unmatched: number }> {
  await requireUser();
  const lines = (await getInvoiceLines(org, contractId, invoiceId)).filter((l) => l.free > 0);
  if (!lines.length) return { proposals: [], unmatched: 0 };

  const supabase = await createClient();
  // Solo las líneas con número de parte y unidades por cubrir, filtradas en la base.
  const { data } = await supabase.rpc("contract_open_lines", { p_contract_id: contractId });
  const rows = ((data ?? []) as {
    id: string;
    list_id: string;
    n: number;
    part_number: string;
    description: string;
    quantity: number;
    reserved: number;
    purchased: number;
  }[])
    .map((r) => ({ ...r, open: Number(r.quantity) - Number(r.reserved) - Number(r.purchased) }))
    .filter((r) => r.open > 0 && r.part_number.trim() !== "");
  if (!rows.length) return { proposals: [], unmatched: lines.length };

  const { data: lists } = await supabase
    .from("contract_lists")
    .select("id, name")
    .in("id", [...new Set(rows.map((r) => r.list_id))]);
  const listName = new Map(((lists ?? []) as { id: string; name: string }[]).map((l) => [l.id, l.name]));

  const byCode = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = norm(r.part_number);
    byCode.set(k, [...(byCode.get(k) ?? []), r]);
  }
  const left = new Map(rows.map((r) => [r.id, r.open]));

  const proposals: Proposal[] = [];
  let unmatched = 0;
  for (const l of lines) {
    const codes = [...new Set([l.code, l.sku ?? "", ...l.partNumbers].filter(Boolean).map(norm))];
    // Primero lo que ya llegó (lotes libres), después lo que viene por llegar.
    const stock = l.lots.map((x) => ({ ...x }));
    let pendingLeft = l.available;
    let any = false;
    for (const c of codes) {
      for (const t of byCode.get(c) ?? []) {
        let room = left.get(t.id) ?? 0;
        while (room > 0) {
          const lot = stock.find((x) => x.remaining > 0);
          if (!lot && pendingLeft <= 0) break;
          const qty = Math.min(room, lot ? lot.remaining : pendingLeft);
          if (lot) lot.remaining -= qty;
          else pendingLeft -= qty;
          room -= qty;
          any = true;
          proposals.push({
            key: `${l.id}:${t.id}:${lot?.id ?? "llegar"}`,
            purchaseLineId: l.id,
            code: l.code,
            name: l.name,
            targetId: t.id,
            targetN: Number(t.n),
            listName: listName.get(t.list_id) ?? "",
            targetPart: t.part_number,
            qty,
            lotId: lot?.id,
          });
        }
        left.set(t.id, room);
      }
    }
    if (!any) unmatched++;
  }
  return { proposals, unmatched };
}

function friendlyMany(message: string): string {
  if (message === "over_covered") return "Alguna línea del proceso ya no necesita tantas unidades. Vuelve a proponer.";
  if (message === "insufficient") return "Un lote ya no tiene tantas unidades. Vuelve a proponer.";
  if (message === "over_assigned") return "Alguna línea de la factura ya no tiene tantas unidades libres. Vuelve a proponer.";
  if (message === "not_in_progress") return "El abastecimiento se trabaja cuando el proceso está En ejecución.";
  if (message === "forbidden") return "No tienes permiso para hacer esto.";
  if (message === "draft_purchase") return "La factura sigue en borrador: complétala primero.";
  return "No se pudo completar la acción. Inténtalo de nuevo.";
}

// Reserva todas las propuestas aceptadas, juntas: si una falla no se reserva ninguna.
export async function applyMatches(
  org: string,
  contractId: string,
  items: { purchaseLineId: string; targetId: string; qty: number; lotId?: string }[],
): Promise<{ ids?: string[]; error?: string }> {
  await requireUser();
  if (!items.length || items.length > 500) return { error: "Elige entre 1 y 500 reservas." };
  if (items.some((i) => !(i.qty > 0) || i.qty > 10_000_000)) return { error: "Hay una cantidad inválida." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("purchase_assign_many", {
    p_items: items.map((i) => ({ purchase_line_id: i.purchaseLineId, line_id: i.targetId, qty: i.qty, lot_id: i.lotId ?? null })),
  });
  if (error) {
    if (!["over_covered", "over_assigned", "insufficient", "not_in_progress", "forbidden", "draft_purchase"].includes(error.message)) logDbError("conciliar", error);
    return { error: friendlyMany(error.message) };
  }
  revalidatePath(`/${org}/contratos/${contractId}`, "layout");
  return { ids: (data ?? []) as string[] };
}

// Deshace una reserva en bloque.
export async function undoMatches(org: string, contractId: string, ids: string[]): Promise<{ error?: string }> {
  await requireUser();
  if (!ids.length) return {};
  const supabase = await createClient();
  const { error } = await supabase.rpc("supply_release_many", { p_ids: ids });
  if (error) return { error: friendlyMany(error.message) };
  revalidatePath(`/${org}/contratos/${contractId}`, "layout");
  return {};
}
