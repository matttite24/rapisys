"use server";

import { finalUnitCost } from "@/lib/vat-cost";
import { revalidatePath } from "next/cache";
import { parseDecimal } from "@/lib/money";
import { getOrgId } from "@/lib/orgs";
import { findItems } from "@/lib/item-search";
import { cleanSearch } from "@/lib/search";
import { requireUser } from "@/lib/auth";
import { loadStockRows, type StockResult } from "@/lib/stock-rows";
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

// Lo reservado hasta ahora para una línea, con el producto y el lote de cada tramo. Una sola consulta a la base
// (`line_supply_view`): antes eran cuatro encadenadas y la pestaña «Asignados» tardaba en abrir.
export async function getLineSupply(lineId: string): Promise<SourceView[]> {
  await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("line_supply_view", { p_line_id: lineId });
  if (error) throw new Error(friendly(error));
  const rows = (data ?? []) as {
    id: string;
    kind: "bodega" | "compra";
    quantity: number;
    unit_cost_cents: number | null;
    unit_freight_cents: number | null;
    item_name: string | null;
    item_sku: string | null;
    part_numbers: string[];
    supplier: string | null;
    invoice: string | null;
    vat_rate: number | null;
  }[];
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    invoice: r.invoice ?? "",
    itemName: r.item_name ?? "Producto eliminado",
    itemSku: r.item_sku,
    partNumbers: r.part_numbers ?? [],
    supplier: r.supplier ?? "",
    // Costo final por unidad: con IVA y transporte.
    costCents: r.unit_cost_cents === null ? null : finalUnitCost(Number(r.unit_cost_cents), r.vat_rate, r.unit_freight_cents),
    quantity: Number(r.quantity),
  }));
}

export type { LotOption, StockResult } from "@/lib/stock-rows";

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

  return { more, rows: await loadStockRows(supabase, orgId, rows, invoiceId) };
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
