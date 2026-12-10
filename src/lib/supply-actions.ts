"use server";

import { withVat } from "@/lib/vat-cost";
import { revalidatePath } from "next/cache";
import { parseDecimal } from "@/lib/money";
import { getOrgId } from "@/lib/orgs";
import { findItems } from "@/lib/item-search";
import { cleanSearch } from "@/lib/search";
import { requireUser } from "@/lib/auth";
import { defer, logProcess } from "@/lib/activity";

// Descripción de una línea, para nombrarla en el historial.
async function lineName(supabase: Awaited<ReturnType<typeof createClient>>, contractId: string, lineId: string) {
  const { data } = await supabase.from("contract_items").select("description").eq("id", lineId).eq("contract_id", contractId).maybeSingle();
  return (data?.description ?? "").slice(0, 80);
}
import { createClient } from "@/lib/supabase/server";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, type DbError } from "@/lib/db-error";

export type SupplyState = { error?: string; ok?: boolean; id?: string } | undefined;

function friendly(error: DbError) {
  if (error.code === "42501" || error.message === "forbidden") return "No tienes permiso para hacer esto.";
  if (error.message === "not_in_progress") return "El abastecimiento se trabaja cuando el proceso está En ejecución.";
  if (error.message === "insufficient") return "Ese lote no tiene tantas unidades. Actualiza la búsqueda.";
  if (error.message === "over_covered") return "Eso supera lo que pide la línea.";
  if (error.message === "bad_quantity") return "Escribe una cantidad mayor a 0.";
  if (error.message === "already_delivered") return "Esas unidades ya se entregaron: no se pueden liberar.";
  logDbError("abastecimiento", error);
  if (isSchemaError(error)) return SCHEMA_MESSAGE;
  return "No se pudo completar la acción. Inténtalo de nuevo.";
}

const refresh = (org: string, contractId: string) => {
  revalidatePath(`/${org}/contratos/${contractId}`, "layout");
  revalidatePath(`/${org}/bodega`);
};

export type SourceView = {
  id: string;
  kind: "bodega" | "compra";
  // Para una compra: número de la factura.
  invoice: string;
  itemName: string;
  itemSku: string | null;
  partNumbers: string[];
  supplier: string;
  costCents: number | null;
  quantity: number;
};

// Lo reservado hasta ahora para una línea, con el producto y el lote de cada tramo.
export async function getLineSupply(lineId: string): Promise<SourceView[]> {
  await requireUser();
  const supabase = await createClient();
  const { data: rows, error: sourceError } = await supabase
    .from("supply_sources")
    .select("id, kind, item_id, supplier_id, purchase_line_id, lot_id, unit_cost_cents, quantity")
    .eq("contract_item_id", lineId)
    .order("created_at");
  if (sourceError) throw new Error(friendly(sourceError));
  const sources = (rows ?? []) as {
    id: string;
    kind: "bodega" | "compra";
    item_id: string;
    supplier_id: string | null;
    purchase_line_id: string | null;
    lot_id: string | null;
    unit_cost_cents: number | null;
    quantity: number;
  }[];
  if (!sources.length) return [];

  const itemIds = [...new Set(sources.map((s) => s.item_id))];
  const supplierIds = [...new Set(sources.map((s) => s.supplier_id).filter((x): x is string => !!x))];
  // Lo que sale de un lote toma el IVA de la línea de factura del lote.
  const lotIds = [...new Set(sources.map((s) => s.lot_id).filter((x): x is string => !!x))];
  const lotRows = lotIds.length ? ((await supabase.from("stock_lots").select("id, purchase_line_id").in("id", lotIds)).data ?? []) as { id: string; purchase_line_id: string | null }[] : [];
  const lotLine = new Map(lotRows.map((l) => [l.id, l.purchase_line_id]));
  const lineOf = (s: { purchase_line_id: string | null; lot_id: string | null }) => s.purchase_line_id ?? (s.lot_id ? lotLine.get(s.lot_id) ?? null : null);
  const plIds = [...new Set(sources.map(lineOf).filter((x): x is string => !!x))];
  const [items, suppliers, pls] = await Promise.all([
    supabase.from("items").select("id, name, sku, part_numbers").in("id", itemIds),
    supplierIds.length ? supabase.from("suppliers").select("id, name").in("id", supplierIds) : { data: [], error: null },
    plIds.length ? supabase.from("purchase_lines").select("id, purchase_id, vat_rate").in("id", plIds) : { data: [], error: null },
  ]);
  for (const result of [items, suppliers, pls]) {
    if (result.error) throw new Error(friendly(result.error));
  }
  const plRows = (pls.data ?? []) as { id: string; purchase_id: string; vat_rate: number | null }[];
  const vatByLine = new Map(plRows.map((p) => [p.id, p.vat_rate]));
  const { data: purchaseRows, error: purchaseError } = plRows.length
    ? await supabase.from("purchases").select("id, number").in("id", [...new Set(plRows.map((p) => p.purchase_id))])
    : { data: [], error: null };
  if (purchaseError) throw new Error(friendly(purchaseError));
  const numberByPurchase = new Map(((purchaseRows ?? []) as { id: string; number: string }[]).map((p) => [p.id, p.number]));
  const invoiceByLine = new Map(plRows.map((p) => [p.id, numberByPurchase.get(p.purchase_id) ?? ""]));
  const itemById = new Map(((items.data ?? []) as { id: string; name: string; sku: string | null; part_numbers: string[] }[]).map((i) => [i.id, i]));
  const supplierById = new Map(((suppliers.data ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));

  return sources.map((s) => ({
    id: s.id,
    kind: s.kind,
    invoice: s.purchase_line_id ? (invoiceByLine.get(s.purchase_line_id) ?? "") : "",
    itemName: itemById.get(s.item_id)?.name ?? "Producto eliminado",
    itemSku: itemById.get(s.item_id)?.sku ?? null,
    partNumbers: itemById.get(s.item_id)?.part_numbers ?? [],
    supplier: s.supplier_id ? (supplierById.get(s.supplier_id) ?? "") : "",
    // Costo final con IVA por unidad.
    costCents: s.unit_cost_cents === null ? null : withVat(Number(s.unit_cost_cents), vatByLine.get(lineOf(s) ?? "")),
    quantity: Number(s.quantity),
  }));
}

export type LotOption = { id: string; supplier: string; costCents: number | null; remaining: number };
export type StockResult = {
  id: string;
  name: string;
  tdrName?: string | null;
  sku: string | null;
  partNumbers: string[];
  onHand: number;
  lots: LotOption[];
};

const SEARCH_PAGE = 15;

// Productos de la bodega que coinciden con la búsqueda (nombre, SKU o número de parte), con sus
// lotes que aún tienen unidades. El lote más barato va primero. Sin texto no hay búsqueda: devuelve vacío.
// `more` avisa que hay más resultados de los que se muestran (máx. SEARCH_PAGE).
export async function searchStock(
  org: string,
  q: string,
  invoiceId?: string,
): Promise<{ rows: StockResult[]; more: boolean }> {
  await requireUser();
  const orgId = await getOrgId(org);
  const term = cleanSearch(q);
  if (!orgId || (!term && !invoiceId)) return { rows: [], more: false };

  const supabase = await createClient();
  let more = false;
  let rows: { id: string; sku: string | null; name: string; part_numbers: string[] }[];

  if (invoiceId) {
    // El filtro y el límite se aplican juntos en SQL: nunca se recorta la factura antes de buscar.
    const { data, error } = await supabase.rpc("search_invoice_items", {
      p_org: orgId, p_invoice: invoiceId, p_q: term, p_limit: SEARCH_PAGE + 1,
    });
    if (error) throw new Error(friendly(error));
    const found = (data ?? []) as typeof rows;
    more = found.length > SEARCH_PAGE;
    rows = found.slice(0, SEARCH_PAGE);
  } else {
    const found = await findItems(supabase, orgId, term, SEARCH_PAGE + 1);
    more = found.length > SEARCH_PAGE;
    rows = found.slice(0, SEARCH_PAGE);
  }
  if (!rows.length) return { rows: [], more: false };

  // Nombre TDR de cada producto (la búsqueda no lo trae) y sus lotes con existencias, a la vez.
  const ids = rows.map((r) => r.id);
  type StockLot = {
    id: string; item_id: string; supplier_id: string | null;
    unit_cost_cents: number | null; remaining_qty: number;
  };
  const loadLots = async () => {
    const out: StockLot[] = [];
    // Una página de productos puede tener miles de lotes: no perder saldos por el tope de la API.
    const batchSize = 500;
    for (let offset = 0; ; offset += batchSize) {
      let lotsQuery = supabase.from("stock_lots")
        .select(invoiceId
          ? "id, item_id, supplier_id, unit_cost_cents, remaining_qty, purchase_lines!inner(purchase_id)"
          : "id, item_id, supplier_id, unit_cost_cents, remaining_qty")
        .eq("organization_id", orgId)
        .in("item_id", ids)
        .gt("remaining_qty", 0)
        .order("created_at").order("id")
        .range(offset, offset + batchSize - 1);
      if (invoiceId) lotsQuery = lotsQuery.eq("purchase_lines.purchase_id", invoiceId);
      const { data, error } = await lotsQuery;
      if (error) throw new Error(friendly(error));
      const batch = (data ?? []) as unknown as StockLot[];
      out.push(...batch);
      if (batch.length < batchSize) break;
    }
    return out;
  };
  const [tdrResult, lots] = await Promise.all([supabase.from("items").select("id, tdr_name").in("id", ids), loadLots()]);
  if (tdrResult.error) throw new Error(friendly(tdrResult.error));
  const tdrById = new Map(((tdrResult.data ?? []) as { id: string; tdr_name: string | null }[]).map((r) => [r.id, r.tdr_name]));

  const supplierIds = [...new Set(lots.map((l) => l.supplier_id).filter((x): x is string => !!x))];
  const { data: sups, error: supplierError } = supplierIds.length
    ? await supabase.from("suppliers").select("id, name").in("id", supplierIds)
    : { data: [], error: null };
  if (supplierError) throw new Error(friendly(supplierError));
  const supplierById = new Map(((sups ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));

  return {
    more,
    rows: rows
      .map((r) => {
        const mine: LotOption[] = lots
          .filter((l) => l.item_id === r.id)
          .map((l) => ({
            id: l.id,
            supplier: l.supplier_id ? (supplierById.get(l.supplier_id) ?? "") : "",
            costCents: l.unit_cost_cents === null ? null : Number(l.unit_cost_cents),
            remaining: Number(l.remaining_qty),
          }))
          // Más barato primero; sin costo conocido, al final.
          .sort((a, b) => (a.costCents ?? Infinity) - (b.costCents ?? Infinity));
        return {
          id: r.id,
          name: r.name,
          tdrName: tdrById.get(r.id) ?? null,
          sku: r.sku,
          partNumbers: r.part_numbers ?? [],
          onHand: mine.reduce((s, l) => s + l.remaining, 0),
          lots: mine,
        };
      })
      // Con existencias primero.
      .sort((a, b) => Number(b.onHand > 0) - Number(a.onHand > 0)),
  };
}

// Cuántos productos tienen existencias en la bodega y cuántas unidades hay en total.
export async function getStockSummary(org: string): Promise<{ products: number; units: number } | null> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("stock_summary", { p_org: orgId });
  if (error) throw new Error(friendly(error));
  const r = data as { products: number; units: number } | null;
  return r ? { products: Number(r.products), units: Number(r.units) } : null;
}

export async function reserveStock(
  org: string,
  contractId: string,
  lineId: string,
  lotId: string,
  rawQty: string,
): Promise<SupplyState> {
  await requireUser();
  const qty = parseDecimal(rawQty);
  if (qty === null || qty <= 0) return { error: "Escribe una cantidad mayor a 0, con máximo 2 decimales." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("supply_reserve", {
    p_line_id: lineId,
    p_lot_id: lotId,
    p_qty: qty,
    p_note: "",
  });
  if (error) return { error: friendly(error) };
  await defer(async () => logProcess(org, contractId, `Asignó ${qty} u. de la bodega a la línea «${await lineName(supabase, contractId, lineId)}»`, "supply_reserve"));
  refresh(org, contractId);
  // `id` es el tramo creado en la línea del proceso: sirve para deshacer.
  return { ok: true, id: data as string };
}

export async function releaseSource(org: string, contractId: string, sourceId: string): Promise<SupplyState> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.rpc("supply_release", { p_source_id: sourceId, p_note: "" });
  if (error) return { error: friendly(error) };
  await logProcess(org, contractId, "Liberó unidades asignadas a una línea", "supply_release");
  refresh(org, contractId);
  return { ok: true };
}

// Cambia la descripción de una línea de la lista (al asignarle un producto con otro nombre, p. ej. su Nombre TDR).
export async function renameLine(org: string, contractId: string, lineId: string, rawDescription: string): Promise<SupplyState> {
  await requireUser();
  const description = rawDescription.trim();
  if (!description) return { error: "Escribe el nombre de la línea." };
  if (description.length > 500) return { error: "Máximo 500 caracteres." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract_items")
    .update({ description })
    .eq("id", lineId)
    .eq("contract_id", contractId)
    .select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso para cambiar esta línea." };
  await logProcess(org, contractId, "Renombró una línea", "line_rename", { Descripción: ["—", description.slice(0, 200)] });
  refresh(org, contractId);
  return { ok: true };
}

// Guarda la descripción de una línea como Nombre TDR de los productos asignados a ella, para que al usar el mismo producto en otro
// proceso ya traiga el nombre de su último uso. Sin productos asignados no hace nada.
export async function saveLineTdrName(org: string, contractId: string, lineId: string, rawDescription: string): Promise<{ error?: string; updated?: number }> {
  await requireUser();
  const tdr = rawDescription.trim();
  if (!tdr) return { updated: 0 };
  if (tdr.length > 300) return { error: "La descripción pasa de 300 caracteres: no se guardó como Nombre TDR del producto." };
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const { data: line } = await supabase.from("contract_items").select("id").eq("id", lineId).eq("contract_id", contractId).maybeSingle();
  if (!line) return { error: "No encontramos la línea." };
  const { data: sources, error: sourceError } = await supabase.from("supply_sources").select("item_id").eq("contract_item_id", lineId);
  if (sourceError) return { error: friendly(sourceError) };
  const itemIds = [...new Set((sources ?? []).map((s) => s.item_id as string))];
  if (!itemIds.length) return { updated: 0 };
  // Solo los que cambian: así no se registra actividad cada vez que se guarda la línea sin tocar el nombre.
  const { data: current, error: readError } = await supabase.from("items").select("id, tdr_name").in("id", itemIds).eq("organization_id", orgId);
  if (readError) return { error: friendly(readError) };
  const stale = (current ?? []).filter((i) => i.tdr_name !== tdr).map((i) => i.id as string);
  if (!stale.length) return { updated: 0 };
  const { data, error } = await supabase.from("items").update({ tdr_name: tdr }).in("id", stale).eq("organization_id", orgId).select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso para cambiar el Nombre TDR del producto." };
  await logProcess(org, contractId, "Guardó el Nombre TDR de un producto desde la línea", "item_tdr", { "Nombre TDR": ["—", tdr.slice(0, 200)] });
  return { updated: data.length };
}

// Crea la línea de la lista para un producto (proceso a crédito: la línea nace del producto, con su Nombre TDR).
export async function addLineForProduct(
  org: string,
  contractId: string,
  listId: string,
  input: { partNumber: string; description: string; quantity: number },
): Promise<{ error?: string; id?: string }> {
  await requireUser();
  const description = input.description.trim();
  const partNumber = input.partNumber.trim();
  if (!description) return { error: "Escribe el nombre de la línea." };
  if (description.length > 500) return { error: "El nombre pasa de 500 caracteres." };
  if (partNumber.length > 60) return { error: "El número de parte pasa de 60 caracteres." };
  if (!(input.quantity > 0) || input.quantity > 10_000_000) return { error: "La cantidad no es válida." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_contract_line", {
    p_list_id: listId,
    p_part_number: partNumber,
    p_description: description,
    p_quantity: input.quantity,
    p_unit: "unit",
    p_reference_price_cents: null,
  });
  if (error) {
    if (error.message === "list_not_found") return { error: "No encontramos la lista." };
    if (error.message === "not_in_progress") return { error: "Los items se cargan cuando el proceso está en ejecución." };
    if (error.message === "list_full") return { error: "La lista llegó a su tope de líneas." };
    return { error: friendly(error) };
  }
  await logProcess(org, contractId, `Agregó la línea «${description.slice(0, 80)}»`, "line_add");
  refresh(org, contractId);
  return { id: data as string };
}

// Asigna los activos de una línea del proceso (uno por unidad, hasta su cantidad; lista vacía los quita). El primero es el que
// ven la revisión y los reportes antiguos; los reportes por unidad usan todos.
export async function setLineAssets(org: string, contractId: string, lineId: string, assetIds: string[]): Promise<SupplyState> {
  await requireUser();
  const supabase = await createClient();
  const ids = [...new Set(assetIds)];
  const { data: line } = await supabase.from("contract_items").select("id").eq("id", lineId).eq("contract_id", contractId).maybeSingle();
  if (!line) return { error: "No tienes permiso para cambiar esta línea." };
  const { error } = await supabase.rpc("contract_line_assets_set", { p_line_id: lineId, p_asset_ids: ids });
  if (error) {
    if (error.message.includes("too_many_assets")) return { error: "La línea no tiene tantas unidades: quita un activo o sube la cantidad." };
    if (error.code === "23503") return { error: "No encontramos ese activo." };
    return { error: friendly(error) };
  }
  await defer(async () => {
    const name = await lineName(supabase, contractId, lineId);
    await logProcess(org, contractId, ids.length ? `Asignó ${ids.length === 1 ? "un activo" : `${ids.length} activos`} a la línea «${name}»` : `Quitó los activos de la línea «${name}»`, "line_asset");
  });
  refresh(org, contractId);
  return { ok: true };
}
