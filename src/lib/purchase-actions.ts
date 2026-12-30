"use server";

import { monthLabel, monthOf } from "@/lib/months";
import { revalidatePath } from "next/cache";
import { freightKindOf, type FreightKind } from "@/lib/freight";
import { MAX_CENTS, parseDecimal } from "@/lib/money";
import { getOrgId } from "@/lib/orgs";
import { findItems } from "@/lib/item-search";
import { codesInText } from "@/lib/sri-xml";
import { applySearch, cleanSearch } from "@/lib/search";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { SCHEMA_MESSAGE, fetchAll, fetchIn, isSchemaError, logDbError, type DbError } from "@/lib/db-error";
import { codeForText, suggestItems, type CatalogItem } from "@/lib/item-suggest";
import { logPurchase, purchaseLabel, purchaseTotal } from "@/lib/purchase-log";

function friendly(error: DbError) {
  const m = error.message;
  if (error.code === "42501" || m === "forbidden") return "No tienes permiso para hacer esto.";
  if (m === "not_in_progress") return "Las compras se registran cuando el proceso está En ejecución.";
  if (m === "bad_supplier") return "Elige el proveedor.";
  if (m === "bad_invoice") return "Escribe el número y la fecha de la factura.";
  if (m === "no_lines") return "Agrega al menos una línea a la factura.";
  if (m === "bad_item") return "Hay líneas sin producto, o algún producto no es válido.";
  if (m === "not_draft") return "Esta factura ya está completa y no se puede editar.";
  if (m === "draft_purchase") return "La factura sigue en borrador: complétala primero.";
  if (m === "bad_quantity") return "Revisa cantidades y costos: deben ser mayores a 0.";
  if (error.code === "23505") return "Ese proveedor ya tiene una factura con ese número en este proceso.";
  if (m === "duplicate_invoice") return "Ese proveedor ya tiene una factura con ese número en este proceso.";
  if (m === "over_assigned") return "No se puede reservar más de lo que trae la línea de la factura.";
  if (m === "over_covered") return "Eso supera lo que pide la línea del proceso.";
  if (m === "line_not_found") return "No encontramos la línea del proceso.";
  if (m === "over_received") return "No puedes recibir más de lo que falta de esa línea.";
  if (m === "not_credit") return "Esta función es solo para procesos a crédito.";
  if (m === "purchase_draft") return "La factura sigue en borrador: complétala primero.";
  if (m === "already_created") return "Esta factura ya tiene su lista creada.";
  if (m === "not_received") return "Recibe todas las unidades de la factura antes de crear la lista.";
  if (m === "nothing_received") return "Esta factura no tiene unidades recibidas.";
  if (m === "already_delivered") return "Parte de lo recibido ya se entregó en el proceso: anula primero esas entregas.";
  if (m === "has_payments") return "La factura tiene pagos registrados: elimínalos primero en Pagos.";
  if (m === "has_received") return "La factura ya tiene unidades recibidas: no se puede eliminar.";
  logDbError("compras", error);
  if (isSchemaError(error)) return SCHEMA_MESSAGE;
  return "No se pudo completar la acción. Inténtalo de nuevo.";
}

const refresh = (org: string, contractId: string) => {
  revalidatePath(`/${org}/contratos/${contractId}`, "layout");
  revalidatePath(`/${org}/bodega`);
};

export type ItemOption = {
  id: string;
  name: string;
  sku: string | null;
  partNumbers: string[];
  // Costo y IVA que tiene registrados cada proveedor para este producto (referencia).
  prices: { supplierId: string; costCents: number; vat: number }[];
};

// Productos de la bodega para elegir en una línea de factura (o, con `service`, los servicios ya registrados).
export async function searchItems(org: string, q: string, service = false): Promise<ItemOption[]> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const term = cleanSearch(q);
  const supabase = await createClient();
  const found = await findItems(supabase, orgId, term, 50);
  if (!found.length) return [];
  // La búsqueda trae productos y servicios juntos: se queda con los del tipo de la línea.
  const { data: kinds } = await supabase.from("items").select("id, is_service").in("id", found.map((r) => r.id));
  const serviceIds = new Set(((kinds ?? []) as { id: string; is_service: boolean }[]).filter((k) => k.is_service).map((k) => k.id));
  const rows = found.filter((r) => serviceIds.has(r.id) === service).slice(0, 15);
  if (!rows.length) return [];

  const { data: prices } = await supabase
    .from("item_supplier_prices")
    .select("item_id, supplier_id, unit_cost_cents, vat_rate")
    .in("item_id", rows.map((r) => r.id));
  const byItem = new Map<string, ItemOption["prices"]>();
  for (const p of (prices ?? []) as { item_id: string; supplier_id: string; unit_cost_cents: number; vat_rate: number }[]) {
    const list = byItem.get(p.item_id) ?? [];
    list.push({ supplierId: p.supplier_id, costCents: Number(p.unit_cost_cents), vat: Number(p.vat_rate) });
    byItem.set(p.item_id, list);
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    sku: r.sku,
    partNumbers: r.part_numbers ?? [],
    prices: byItem.get(r.id) ?? [],
  }));
}

export type SupplierOption = { id: string; name: string; ruc: string | null };

// Proveedores de la organización que coinciden con el texto, por nombre o RUC (máx. 15).
export async function searchSuppliers(org: string, q: string): Promise<SupplierOption[]> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const term = cleanSearch(q).slice(0, 100);
  const supabase = await createClient();
  let query = supabase.from("suppliers").select("id, name, ruc").eq("organization_id", orgId).order("name").order("id").limit(15);
  query = applySearch(query, ["name", "ruc"], term);
  const { data, error } = await query;
  if (error) {
    logDbError("búsqueda de proveedores", error);
    throw new Error(isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron buscar los proveedores. Inténtalo de nuevo.");
  }
  return (data ?? []) as SupplierOption[];
}

export type XmlLineMatch = {
  item: ItemOption | null;
  // Cómo se encontró el producto: por el código del proveedor o por un número de parte dentro de la descripción.
  how: "code" | "description" | null;
};

// Empareja las líneas de una factura leída del XML: proveedor por RUC y productos por código (o por números
// de parte que aparezcan en la descripción). Consulta por lotes. Asignar al proceso se hace después, en Abastecimiento.
export async function matchXmlLines(
  org: string,
  input: { supplierRuc: string; lines: { code: string; description: string }[] },
): Promise<{ supplier: { id: string; name: string } | null; lines: XmlLineMatch[] } | undefined> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId || input.lines.length > 1000) return undefined;
  const supabase = await createClient();

  const { data: sup } = input.supplierRuc
    ? await supabase.from("suppliers").select("id, name").eq("organization_id", orgId).eq("ruc", input.supplierRuc).limit(1)
    : { data: [] };
  const supplier = ((sup ?? []) as { id: string; name: string }[])[0] ?? null;

  const byCode = input.lines.map((l) => (l.code ? [l.code.toUpperCase()] : []));
  const byText = input.lines.map((l) => codesInText(l.description));
  const keys = [...new Set([...byCode.flat(), ...byText.flat()])].slice(0, 1500);
  const variants = [...new Set(keys.flatMap((k) => [k, k.toLowerCase()]))];

  type Row = { id: string; sku: string | null; name: string; part_numbers: string[] };
  const found = new Map<string, Row>();
  if (keys.length) {
    const base = () => supabase.from("items").select("id, sku, name, part_numbers").eq("organization_id", orgId).eq("is_active", true).eq("is_service", false);
    const [a, b] = await Promise.all([base().in("sku", variants), base().overlaps("part_numbers", variants)]);
    for (const r of [...((a.data ?? []) as Row[]), ...((b.data ?? []) as Row[])]) found.set(r.id, r);
  }
  const itemsByKey = new Map<string, Row[]>();
  for (const r of found.values()) {
    for (const k of new Set([r.sku, ...(r.part_numbers ?? [])].filter(Boolean).map((x) => x!.toUpperCase()))) {
      itemsByKey.set(k, [...(itemsByKey.get(k) ?? []), r]);
    }
  }
  // Un código que coincide con varios productos es ambiguo: no se adivina.
  const unique = (k: string) => {
    const hit = itemsByKey.get(k);
    return hit?.length === 1 ? hit[0] : null;
  };

  const picks = input.lines.map((_, i) => {
    for (const k of byCode[i]) {
      const r = unique(k);
      if (r) return { row: r, how: "code" as const };
    }
    for (const k of byText[i]) {
      const r = unique(k);
      if (r) return { row: r, how: "description" as const };
    }
    return null;
  });

  const ids = [...new Set(picks.flatMap((p) => (p ? [p.row.id] : [])))];
  const prices = new Map<string, ItemOption["prices"]>();
  if (ids.length) {
    const { data } = await supabase.from("item_supplier_prices").select("item_id, supplier_id, unit_cost_cents, vat_rate").in("item_id", ids);
    for (const p of (data ?? []) as { item_id: string; supplier_id: string; unit_cost_cents: number; vat_rate: number }[]) {
      prices.set(p.item_id, [...(prices.get(p.item_id) ?? []), { supplierId: p.supplier_id, costCents: Number(p.unit_cost_cents), vat: Number(p.vat_rate) }]);
    }
  }

  const lines: XmlLineMatch[] = picks.map((p) =>
    p
      ? {
          item: { id: p.row.id, name: p.row.name, sku: p.row.sku, partNumbers: p.row.part_numbers ?? [], prices: prices.get(p.row.id) ?? [] },
          how: p.how,
        }
      : { item: null, how: null },
  );
  return { supplier, lines };
}

export type LineHint = {
  key: string;
  // Items de la bodega parecidos a la descripción (del más al menos parecido).
  items: ItemOption[];
};

// Para las líneas sin producto: items de la bodega parecidos según su descripción.
export async function suggestForLines(org: string, lines: { key: string; description: string }[]): Promise<LineHint[]> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId || lines.length === 0 || lines.length > 500) return [];
  const supabase = await createClient();
  const catalog = await fetchAll<CatalogItem>("sugerencias: productos", (from, to) =>
    supabase.from("items").select("id, sku, name, part_numbers, is_active").eq("organization_id", orgId).order("id").range(from, to));

  const picked = lines.map((l) => ({ l, found: suggestItems(l.description, catalog) }));
  const ids = [...new Set(picked.flatMap((p) => p.found.map((f) => f.id)))];
  const prices = new Map<string, ItemOption["prices"]>();
  if (ids.length) {
    const { data } = await fetchIn<{ item_id: string; supplier_id: string; unit_cost_cents: number; vat_rate: number }>("sugerencias: precios", ids, (group) =>
      supabase.from("item_supplier_prices").select("item_id, supplier_id, unit_cost_cents, vat_rate").in("item_id", group));
    for (const p of data) prices.set(p.item_id, [...(prices.get(p.item_id) ?? []), { supplierId: p.supplier_id, costCents: Number(p.unit_cost_cents), vat: Number(p.vat_rate) }]);
  }
  return picked.map(({ l, found }) => ({
    key: l.key,
    items: found.map((f) => ({ id: f.id, name: f.name, sku: f.sku, partNumbers: f.partNumbers, prices: prices.get(f.id) ?? [] })),
  }));
}

// Códigos para varias líneas a la vez (el botón del encabezado): como `generateLineCode`, pero cada código generado cuenta como usado
// para los siguientes, así dos líneas parecidas no reciben el mismo. Devuelve línea → código.
// `style` es la versión del código (0 la primera vez; sube cada vez que se borra y se vuelve a generar) y `avoid` los códigos que
// ya se generaron para esa línea.
export async function generateLineCodes(
  org: string,
  lines: { key: string; text: string; style?: number; avoid?: string[] }[],
  taken: string[] = [],
): Promise<{ key: string; code: string; from: "text" | "generated"; style: number }[]> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId || lines.length === 0 || lines.length > 500) return [];
  const supabase = await createClient();
  const catalog = await fetchAll<{ sku: string | null; part_numbers: string[] }>("código sugerido: productos", (from, to) =>
    supabase.from("items").select("sku, part_numbers").eq("organization_id", orgId).order("id").range(from, to));
  const used = new Set<string>([...taken, ...catalog.flatMap((i) => [i.sku ?? "", ...(i.part_numbers ?? [])])].filter(Boolean).map((c) => c.trim().toUpperCase()));
  const out: { key: string; code: string; from: "text" | "generated"; style: number }[] = [];
  for (const l of lines) {
    if (!l.text.trim()) continue;
    const local = new Set([...used, ...(l.avoid ?? []).map((c) => c.trim().toUpperCase())]);
    const res = codeForText(l.text.slice(0, 1000), local, Math.max(0, Math.floor(l.style ?? 0)));
    used.add(res.code.toUpperCase());
    out.push({ key: l.key, ...res });
  }
  return out;
}

// Código para UNA línea, a pedido: usa todo su texto (nombre y descripción del XML). Si ahí hay un número de parte lo toma; si no,
// genera uno nuevo que no choque con los SKU ni números de parte de la bodega ni con los códigos que ya están en la factura (`taken`).
export async function generateLineCode(org: string, text: string, taken: string[] = [], style = 0): Promise<{ code: string; from: "text" | "generated"; style: number } | undefined> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId || !text.trim()) return undefined;
  const supabase = await createClient();
  const catalog = await fetchAll<{ sku: string | null; part_numbers: string[] }>("código sugerido: productos", (from, to) =>
    supabase.from("items").select("sku, part_numbers").eq("organization_id", orgId).order("id").range(from, to));
  const used = new Set<string>([...taken, ...catalog.flatMap((i) => [i.sku ?? "", ...(i.part_numbers ?? [])])].filter(Boolean).map((c) => c.trim().toUpperCase()));
  return codeForText(text.slice(0, 1000), used, Math.max(0, Math.floor(style)));
}

// Datos de la factura electrónica del SRI que se cargó; se guardan con la factura.
export type XmlInfo = {
  fileName: string;
  accessKey: string;
  authorization: string;
  authorizedAt: string;
  buyerRuc: string;
  buyerName: string;
  subtotalCents: number;
  totalCents: number;
};

const validPeriod = (ym: string | undefined) => !ym || /^\d{4}-(0[1-9]|1[0-2])$/.test(ym);
const periodDate = (ym: string | undefined) => (ym ? `${ym}-01` : null);

export type PurchaseInput = {
  xml?: XmlInfo | null;
  // Transporte que no vino en la factura (sin IVA) y su IVA %: se reparte entre los productos y suma a su costo.
  freightCents?: number;
  freightVat?: string;
  supplierId: string;
  number: string;
  date: string;
  // Mes al que se carga en los reportes (aaaa-mm); vacío = el de la fecha.
  period?: string;
  notes: string;
  lines: {
    itemId?: string; // un borrador puede tener líneas sin producto
    quantity: string;
    unitCostCents: number;
    // Subtotal exacto de la línea (viene del XML del SRI); si falta, es cantidad x costo.
    lineTotalCents?: number;
    vatRate: string;
    // Lo que decía el XML en esta línea.
    xmlCode?: string;
    xmlDescription?: string;
    // Línea sin producto que se crea como producto nuevo al completar (número de parte y nombre ya editados).
    createItem?: boolean;
    newPartNumber?: string;
    newName?: string;
    // La persona confirmó el producto emparejado.
    verified?: boolean;
    // Línea de transporte / logística: no es un producto; su valor se reparte entre los demás.
    isFreight?: boolean;
    // Servicio (torno, reparación, tapizado…): no carga el inventario; queda en Bodega · Servicios.
    isService?: boolean;
  }[];
};
export type PurchaseResult = { error?: string; id?: string } | undefined;

// Guarda la factura como borrador (nueva o reemplazando el borrador `draftId`). No toca el abastecimiento.
export async function savePurchaseDraft(
  org: string,
  contractId: string,
  draftId: string | null,
  input: PurchaseInput,
): Promise<PurchaseResult> {
  await requireUser();
  if (input.number.length > 60) return { error: "El número de la factura admite máximo 60 caracteres." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return { error: "Elige la fecha de la factura." };
  if (!validPeriod(input.period)) return { error: "Elige el período de la factura." };
  if (input.notes.length > 500) return { error: "Las notas admiten máximo 500 caracteres." };
  if (input.lines.length > 1000) return { error: "Una factura admite hasta 1.000 líneas." };
  const freightCents = input.freightCents ?? 0;
  const freightVat = parseDecimal(input.freightVat ?? "0");
  if (!Number.isInteger(freightCents) || freightCents < 0 || freightCents > MAX_CENTS) return { error: "Revisa el valor del transporte." };
  if (freightVat === null || freightVat < 0 || freightVat > 100) return { error: "El IVA del transporte debe estar entre 0 y 100." };

  const lines = [];
  for (const [i, l] of input.lines.entries()) {
    const qty = parseDecimal(l.quantity);
    const vat = parseDecimal(l.vatRate);
    if (qty === null || qty <= 0 || qty > 10_000_000) return { error: `Línea ${i + 1}: la cantidad debe ser mayor a 0.` };
    if (!Number.isInteger(l.unitCostCents) || l.unitCostCents < 0 || l.unitCostCents > MAX_CENTS) {
      return { error: `Línea ${i + 1}: revisa el costo.` };
    }
    if (vat === null || vat < 0 || vat > 100) return { error: `Línea ${i + 1}: el IVA debe estar entre 0 y 100.` };
    if (l.lineTotalCents !== undefined && (!Number.isInteger(l.lineTotalCents) || l.lineTotalCents < 0 || l.lineTotalCents > MAX_CENTS)) {
      return { error: `Línea ${i + 1}: revisa el subtotal.` };
    }
    lines.push({
      item_id: l.itemId || null,
      quantity: qty,
      unit_cost_cents: l.unitCostCents,
      line_total_cents: l.lineTotalCents ?? null,
      vat_rate: vat,
      xml_code: l.xmlCode?.slice(0, 300) || null,
      xml_description: l.xmlDescription?.slice(0, 300) || null,
      create_item: !l.itemId && !!l.createItem,
      new_part_number: l.newPartNumber?.trim().slice(0, 60) || null,
      new_name: l.newName?.trim().slice(0, 300) || null,
      verified: !!l.verified && !!l.itemId,
      is_freight: !!l.isFreight,
      is_service: !!l.isService && !l.isFreight,
    });
  }

  const x = input.xml;
  const clip = (v: unknown, n: number) => String(v ?? "").slice(0, n);
  const xml = x
    ? {
        file_name: clip(x.fileName, 200),
        access_key: clip(x.accessKey, 60),
        authorization: clip(x.authorization, 60),
        authorized_at: clip(x.authorizedAt, 40),
        buyer_ruc: clip(x.buyerRuc, 20),
        buyer_name: clip(x.buyerName, 300),
        subtotal_cents: Number.isInteger(x.subtotalCents) ? x.subtotalCents : 0,
        total_cents: Number.isInteger(x.totalCents) ? x.totalCents : 0,
      }
    : null;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("purchase_save_draft", {
    p_contract_id: contractId,
    p_id: draftId,
    p_supplier_id: input.supplierId || null,
    p_number: input.number,
    p_date: input.date,
    p_notes: input.notes,
    p_lines: lines,
    p_xml: xml,
    p_freight_cents: freightCents,
    p_freight_vat: freightVat,
  });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  // Solo el primer guardado se anota: cada ajuste del borrador llenaría el historial.
  if (!draftId) {
    await logPurchase(org, contractId, `Guardó un borrador de factura${input.number.trim() ? ` ${input.number.trim()}` : ""}`, "purchase_draft");
  }
  const id = data as string;
  // La factura ya quedó guardada: si el período falla, se avisa sin perder el borrador.
  if (input.period || draftId) {
    const { error: periodError } = await supabase.rpc("purchase_set_period", { p_purchase_id: id, p_period: periodDate(input.period) });
    if (periodError) return { id, error: `El borrador se guardó, pero no el período. ${friendly(periodError)}` };
  }
  return { id };
}

// Pasa el borrador a factura completa: exige proveedor, número y producto en todas las líneas.
export async function completePurchase(org: string, contractId: string, purchaseId: string): Promise<PurchaseResult> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.rpc("purchase_complete", { p_purchase_id: purchaseId });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  const [label, total] = await Promise.all([purchaseLabel(supabase, purchaseId), purchaseTotal(supabase, purchaseId)]);
  await logPurchase(org, contractId, `Cargó ${label.text}${total ? ` (${total})` : ""}`, "purchase_complete");
  return { id: purchaseId };
}

// Cambia el transporte aparte de una compra ya hecha: el costo de todo lo que salió de ella se recalcula.
export async function setPurchaseFreight(
  org: string,
  contractId: string,
  purchaseId: string,
  freightCents: number,
  rawVat: string,
): Promise<PurchaseResult> {
  await requireUser();
  const vat = parseDecimal(rawVat);
  if (!Number.isInteger(freightCents) || freightCents < 0 || freightCents > MAX_CENTS) return { error: "Revisa el valor del transporte." };
  if (vat === null || vat < 0 || vat > 100) return { error: "El IVA del transporte debe estar entre 0 y 100." };
  const supabase = await createClient();
  const label = await purchaseLabel(supabase, purchaseId);
  const { error } = await supabase.rpc("purchase_set_freight", { p_purchase_id: purchaseId, p_cents: freightCents, p_vat: vat });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  await logPurchase(org, contractId, `Cambió el transporte de ${label.text}`, "purchase_freight");
  return { id: purchaseId };
}

export async function deletePurchase(org: string, contractId: string, purchaseId: string): Promise<PurchaseResult> {
  await requireUser();
  const supabase = await createClient();
  const label = await purchaseLabel(supabase, purchaseId);
  const { error } = await supabase.rpc("purchase_delete", { p_purchase_id: purchaseId });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  await logPurchase(org, contractId, label.status === "draft" ? `Descartó el borrador de ${label.text}` : `Eliminó ${label.text}`, "purchase_delete");
  return {};
}

// Anula la recepción: da de baja lo que entró a la bodega, libera lo reservado y, si se pide, elimina la factura.
export async function voidPurchaseReceipt(org: string, contractId: string, purchaseId: string, remove: boolean): Promise<PurchaseResult> {
  await requireUser();
  const supabase = await createClient();
  const label = await purchaseLabel(supabase, purchaseId);
  const { error } = await supabase.rpc("purchase_void_receipt", { p_purchase_id: purchaseId, p_delete: remove });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  await logPurchase(org, contractId, remove ? `Anuló la recepción y eliminó ${label.text}` : `Anuló la recepción de ${label.text}`, "purchase_void");
  return {};
}

// Además del número y el proveedor: cuántos productos tiene, cuántas unidades ya se asignaron a líneas del proceso y
// cuántas siguen disponibles (llegadas y libres en la bodega, o por llegar sin reservar). Misma cuenta que la lista de la factura.
export type ContractInvoice = { id: string; number: string; date: string; supplier: string; items: number; assigned: number; available: number; freight: FreightKind | null };

// Facturas completas del proceso, para filtrar la búsqueda de abastecimiento por una de ellas.
export async function listContractInvoices(contractId: string): Promise<ContractInvoice[]> {
  await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("purchases")
    .select("id, number, supplier_id, freight_cents, purchased_on")
    .eq("contract_id", contractId)
    .eq("status", "complete")
    .order("purchased_on", { ascending: false })
    .limit(200);
  if (error) throw new Error(friendly(error));
  const ps = (data ?? []) as { id: string; number: string; supplier_id: string; freight_cents: number; purchased_on: string }[];
  if (!ps.length) return [];
  const ids = ps.map((p) => p.id);
  // Proveedores, líneas y transporte no dependen entre sí: se piden a la vez. Las líneas, por páginas (la base devuelve como máximo
  // 1000 filas por consulta: con más, las cuentas de «disponibles» salían incompletas).
  const [sups, lines, freightRows] = await Promise.all([
    fetchIn<{ id: string; name: string }>("facturas del proceso: proveedores", [...new Set(ps.map((p) => p.supplier_id))], (group) =>
      supabase.from("suppliers").select("id, name").in("id", group)),
    fetchAll<{ id: string; purchase_id: string; quantity: number; received_qty: number }>("facturas del proceso: líneas", (from, to) =>
      supabase.from("purchase_lines").select("id, purchase_id, quantity, received_qty").in("purchase_id", ids).eq("is_freight", false).order("id").range(from, to)),
    // Facturas con una línea de transporte: ese valor se reparte en el costo final de sus productos.
    fetchAll<{ purchase_id: string }>("facturas del proceso: transporte", (from, to) =>
      supabase.from("purchase_lines").select("purchase_id").in("purchase_id", ids).eq("is_freight", true).order("id").range(from, to)),
  ]);
  const name = new Map(sups.data.map((s) => [s.id, s.name]));
  const withFreightLine = new Set(freightRows.map((r) => r.purchase_id));
  const lineIds = lines.map((l) => l.id);
  // Por grupos de 100 líneas, todos a la vez: con cientos de ids la dirección de la petición se pasa del largo permitido.
  const [sourceResult, lotResult] = await Promise.all([
    fetchIn<{ purchase_line_id: string; kind: string; quantity: number }>("facturas del proceso: asignaciones", lineIds, (group) =>
      supabase.from("supply_sources").select("purchase_line_id, kind, quantity").in("purchase_line_id", group)),
    fetchIn<{ purchase_line_id: string; remaining_qty: number }>("facturas del proceso: existencias", lineIds, (group) =>
      supabase.from("stock_lots").select("purchase_line_id, remaining_qty").in("purchase_line_id", group).gt("remaining_qty", 0)),
  ]);
  const assigned = new Map<string, number>();
  const reserved = new Map<string, number>(); // reservado «por llegar»
  for (const r of sourceResult.data) {
    assigned.set(r.purchase_line_id, (assigned.get(r.purchase_line_id) ?? 0) + Number(r.quantity));
    if (r.kind === "compra") reserved.set(r.purchase_line_id, (reserved.get(r.purchase_line_id) ?? 0) + Number(r.quantity));
  }
  const inStock = new Map<string, number>();
  for (const r of lotResult.data) {
    inStock.set(r.purchase_line_id, (inStock.get(r.purchase_line_id) ?? 0) + Number(r.remaining_qty));
  }
  const totals = new Map<string, { items: number; assigned: number; available: number }>();
  for (const l of lines) {
    const t = totals.get(l.purchase_id) ?? { items: 0, assigned: 0, available: 0 };
    t.items += 1;
    t.assigned += assigned.get(l.id) ?? 0;
    // Igual que en la lista de la factura: por llegar sin reservar + lo que ya llegó y sigue libre en la bodega.
    t.available += Math.max(0, Number(l.quantity) - Number(l.received_qty) - (reserved.get(l.id) ?? 0)) + (inStock.get(l.id) ?? 0);
    totals.set(l.purchase_id, t);
  }
  return ps.map((p) => ({
    id: p.id,
    number: p.number,
    date: p.purchased_on,
    supplier: name.get(p.supplier_id) ?? "",
    ...(totals.get(p.id) ?? { items: 0, assigned: 0, available: 0 }),
    freight: freightKindOf(withFreightLine.has(p.id), Number(p.freight_cents) > 0),
  }));
}

export async function assignPurchase(
  org: string,
  contractId: string,
  purchaseLineId: string,
  lineId: string,
  rawQty: string,
): Promise<PurchaseResult> {
  await requireUser();
  const qty = parseDecimal(rawQty);
  if (qty === null || qty <= 0) return { error: "Escribe una cantidad mayor a 0, con máximo 2 decimales." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("purchase_assign", { p_purchase_line_id: purchaseLineId, p_line_id: lineId, p_qty: qty });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  await logPurchase(org, contractId, `Asignó ${qty} u. de una factura a una línea del proceso`, "purchase_assign");
  // `id` es el tramo creado en la línea del proceso: sirve para deshacer.
  return { id: data as string };
}

// Recibir unidades de una línea de factura: entran a la bodega y se reservan para lo asignado.
export async function receivePurchaseLine(
  org: string,
  contractId: string,
  purchaseLineId: string,
  rawQty: string,
): Promise<PurchaseResult> {
  await requireUser();
  const qty = parseDecimal(rawQty);
  if (qty === null || qty <= 0) return { error: "Escribe una cantidad mayor a 0, con máximo 2 decimales." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("purchase_receive", { p_purchase_line_id: purchaseLineId, p_qty: qty });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  await logPurchase(org, contractId, `Recibió ${qty} u. de una línea de factura`, "purchase_receive");
  return {};
}

// Recibir todo lo que falta de una factura.
export async function receiveAllPurchase(org: string, contractId: string, purchaseId: string): Promise<PurchaseResult> {
  await requireUser();
  const supabase = await createClient();
  const label = await purchaseLabel(supabase, purchaseId);
  const { error } = await supabase.rpc("purchase_receive_all", { p_purchase_id: purchaseId });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  await logPurchase(org, contractId, `Recibió todo lo pendiente de ${label.text}`, "purchase_receive");
  return {};
}

// Proceso a crédito: crea una lista con todas las líneas de la factura recibida (cantidades y precios) y las abastece.
export async function createListFromPurchase(org: string, contractId: string, purchaseId: string): Promise<PurchaseResult & { listId?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("purchase_create_list", { p_purchase_id: purchaseId });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  await logPurchase(org, contractId, `Creó una lista y la abasteció con ${(await purchaseLabel(supabase, purchaseId)).text}`, "purchase_list");
  return { listId: data as string };
}

// Corrige el número, la fecha y las notas de una factura ya completa.
export async function updatePurchaseInfo(
  org: string,
  contractId: string,
  purchaseId: string,
  input: { number: string; date: string; notes: string },
): Promise<PurchaseResult> {
  await requireUser();
  const number = input.number.trim();
  if (!number) return { error: "Escribe el número de la factura." };
  if (number.length > 60) return { error: "El número de la factura admite máximo 60 caracteres." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return { error: "Elige la fecha de la factura." };
  if (input.notes.length > 500) return { error: "Las notas admiten máximo 500 caracteres." };
  const supabase = await createClient();
  const { data: was } = await supabase.from("purchases").select("number, purchased_on, notes").eq("id", purchaseId).maybeSingle();
  const { error } = await supabase.rpc("purchase_update_info", {
    p_purchase_id: purchaseId,
    p_number: number,
    p_date: input.date,
    p_notes: input.notes,
  });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  const before = (was ?? {}) as { number?: string | null; purchased_on?: string | null; notes?: string | null };
  const detail: Record<string, [string, string]> = {};
  if ((before.number ?? "") !== number) detail["Número"] = [before.number ?? "—", number];
  if ((before.purchased_on ?? "") !== input.date) detail["Fecha"] = [before.purchased_on ?? "—", input.date];
  if ((before.notes ?? "") !== input.notes.trim() && (before.notes ?? "") !== input.notes) detail["Notas"] = [before.notes || "—", input.notes.trim() || "—"];
  await logPurchase(org, contractId, `Corrigió los datos de la factura ${number}`, "purchase_update", Object.keys(detail).length ? detail : undefined);
  return { id: purchaseId };
}

// Cambia el mes al que se carga una factura en los reportes (aaaa-mm; vacío = el de su fecha). La fecha de emisión no se toca.
export async function setPurchasePeriod(org: string, contractId: string, purchaseId: string, period: string): Promise<PurchaseResult> {
  await requireUser();
  if (!validPeriod(period)) return { error: "Elige el período de la factura." };
  const supabase = await createClient();
  const { data: was } = await supabase.from("purchases").select("purchased_on, charged_on").eq("id", purchaseId).maybeSingle();
  const { error } = await supabase.rpc("purchase_set_period", { p_purchase_id: purchaseId, p_period: periodDate(period) });
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  const row = was as { purchased_on: string; charged_on: string } | null;
  const before = row ? monthOf(row.charged_on) : "";
  const after = period || (row ? monthOf(row.purchased_on) : "");
  if (before && before !== after) {
    await logPurchase(org, contractId, `Cambió el período de ${(await purchaseLabel(supabase, purchaseId)).text}`, "purchase_period", { Período: [monthLabel(before), monthLabel(after)] });
  }
  return { id: purchaseId };
}
