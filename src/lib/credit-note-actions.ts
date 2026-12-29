"use server";

import { revalidatePath } from "next/cache";
import { movementDateError } from "@/lib/movement-date";
import { requireUser } from "@/lib/auth";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, type DbError } from "@/lib/db-error";
import type { SupplierInvoice } from "@/lib/credit-notes";
import { parseCents } from "@/lib/money";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type CreditNoteResult = { error?: string; fields?: Record<string, string>; ok?: boolean };

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function friendly(error: DbError) {
  const m = error.message;
  if (error.code === "42501" || m === "forbidden") return "No tienes permiso para registrar notas de crédito.";
  if (error.code === "23505") return "Ese proveedor ya tiene una nota de crédito con ese número.";
  if (error.code === "23503") return "No se puede eliminar: la nota ya se aplicó a una factura. Quita primero esa aplicación.";
  if (m === "over_paid") return "Eso supera el saldo de la factura: lo registrado no puede pasar de su total.";
  if (m === "over_credit_note") return "El monto supera lo que le queda disponible a esa nota de crédito.";
  if (m === "bad_credit_note") return "Esa nota de crédito no es de este proveedor.";
  if (m === "purchase_draft") return "La factura sigue en borrador: complétala primero.";
  logDbError("notas de crédito", error);
  return isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo guardar. Inténtalo de nuevo.";
}

// Facturas ya completas de un proveedor (las más recientes primero), para elegir la de origen de la nota.
export async function listSupplierInvoices(org: string, supplierId: string): Promise<SupplierInvoice[]> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId || !UUID.test(supplierId)) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("purchases")
    .select("id, number, purchased_on, contracts(code)")
    .eq("organization_id", orgId)
    .eq("supplier_id", supplierId)
    .eq("status", "complete")
    .order("purchased_on", { ascending: false })
    .limit(50);
  if (error) {
    logDbError("notas de crédito: facturas del proveedor", error);
    throw new Error("No se pudieron cargar las facturas del proveedor.");
  }
  const rows = (data ?? []) as unknown as { id: string; number: string; purchased_on: string; contracts: { code: string | null } | { code: string | null }[] | null }[];
  const ids = rows.map((r) => r.id);
  const { data: totals } = ids.length ? await supabase.from("purchase_totals").select("purchase_id, subtotal_cents, vat_cents").in("purchase_id", ids) : { data: [] };
  const total = new Map(((totals ?? []) as { purchase_id: string; subtotal_cents: number; vat_cents: number }[]).map((t) => [t.purchase_id, Number(t.subtotal_cents) + Number(t.vat_cents)]));
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    purchased_on: r.purchased_on,
    contract_code: (Array.isArray(r.contracts) ? r.contracts[0]?.code : r.contracts?.code) ?? null,
    total_cents: total.get(r.id) ?? null,
  }));
}

export type CreditNoteXmlMatch = {
  supplier: { id: string; name: string; ruc: string | null } | null;
  // Cómo se detectó: por RUC, o por nombre cuando la ficha del proveedor aún no tiene RUC.
  how?: "ruc" | "name";
  // Factura que corrige la nota, si ya está en el sistema (completa y del mismo proveedor).
  origin: SupplierInvoice | null;
  // Ya hay una nota de ese proveedor con ese número.
  duplicate: boolean;
};

// Con los datos leídos del XML de una nota de crédito: el proveedor por su RUC, la factura que corrige (por su número) y si la nota
// ya estaba registrada. Nada se guarda.
export async function matchCreditNoteXml(org: string, input: { supplierRuc: string; supplierNames?: string[]; number: string; originNumber: string }): Promise<CreditNoteXmlMatch | undefined> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return undefined;
  const supabase = await createClient();
  const { data: sup } = input.supplierRuc
    ? await supabase.from("suppliers").select("id, name, ruc").eq("organization_id", orgId).eq("ruc", input.supplierRuc).limit(1)
    : { data: [] };
  let supplier = ((sup ?? []) as { id: string; name: string; ruc: string | null }[])[0] ?? null;
  let how: "ruc" | "name" | undefined = supplier ? "ruc" : undefined;
  // Sin RUC que coincida: un proveedor con el mismo nombre y sin RUC en su ficha es el mismo (la nota le completaría el dato).
  if (!supplier) {
    for (const name of (input.supplierNames ?? []).map((n) => n.trim()).filter(Boolean).slice(0, 2)) {
      const { data: byName } = await supabase.from("suppliers").select("id, name, ruc").eq("organization_id", orgId).ilike("name", name.replace(/[%_]/g, "")).or("ruc.is.null,ruc.eq.").limit(1);
      const hit = ((byName ?? []) as { id: string; name: string; ruc: string | null }[])[0];
      if (hit) { supplier = hit; how = "name"; break; }
    }
  }
  if (!supplier) return { supplier: null, origin: null, duplicate: false };

  const digits = input.originNumber.replace(/\D/g, "");
  const [dup, org1] = await Promise.all([
    supabase.from("supplier_credit_notes").select("id").eq("organization_id", orgId).eq("supplier_id", supplier.id).ilike("number", input.number).limit(1),
    input.originNumber
      ? supabase
          .from("purchases")
          .select("id, number, purchased_on, contracts(code)")
          .eq("organization_id", orgId)
          .eq("supplier_id", supplier.id)
          .eq("status", "complete")
          .in("number", [...new Set([input.originNumber, digits].filter(Boolean))])
          .limit(1)
      : Promise.resolve({ data: [] }),
  ]);
  const row = ((org1.data ?? []) as unknown as { id: string; number: string; purchased_on: string; contracts: { code: string | null } | { code: string | null }[] | null }[])[0];
  let origin: SupplierInvoice | null = null;
  if (row) {
    const { data: t } = await supabase.from("purchase_totals").select("subtotal_cents, vat_cents").eq("purchase_id", row.id).maybeSingle();
    origin = {
      id: row.id,
      number: row.number,
      purchased_on: row.purchased_on,
      contract_code: (Array.isArray(row.contracts) ? row.contracts[0]?.code : row.contracts?.code) ?? null,
      total_cents: t ? Number(t.subtotal_cents) + Number(t.vat_cents) : null,
    };
  }
  return { supplier, how, origin, duplicate: (dup.data ?? []).length > 0 };
}

// Datos del SRI que vienen del XML (la persona los vio en la revisión). Se aceptan solo los campos conocidos y recortados.
function xmlInfoOf(raw: string): Record<string, string> | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const k of ["accessKey", "authorization", "authorizedAt", "reason", "originNumber", "buyerRuc", "buyerName"]) {
      const v = o[k];
      if (typeof v === "string" && v) out[k] = v.slice(0, 300);
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

export type CreditNoteDetail = {
  origin: { id: string; number: string; contractId: string } | null;
  // Facturas donde ya se usó la nota.
  applications: { id: string; amountCents: number; movedOn: string; purchaseId: string; purchaseNumber: string; contractId: string }[];
  // Datos del SRI, si la nota vino de un XML.
  xml: Record<string, string> | null;
};

type OneOf<T> = T | T[] | null;
const oneOf = <T,>(v: OneOf<T>) => (Array.isArray(v) ? v[0] : v) ?? null;

// Lo que el panel de una nota de crédito carga al abrirse: factura de origen, dónde se usó y datos del SRI. Lo básico (número, monto,
// saldo) ya lo trae la fila, así que el panel abre al instante y esto llega después.
export async function getCreditNoteDetail(org: string, id: string): Promise<CreditNoteDetail | undefined> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId || !UUID.test(id)) return undefined;
  const supabase = await createClient();
  const [note, apps, xml] = await Promise.all([
    supabase.from("supplier_credit_notes").select("purchase_id, purchases(id, number, contract_id)").eq("id", id).eq("organization_id", orgId).maybeSingle(),
    supabase.from("purchase_payments").select("id, amount_cents, moved_on, purchase_id, purchases(number, contract_id)").eq("credit_note_id", id).order("moved_on", { ascending: false }).limit(100),
    // Aparte: si la migración del XML aún no está aplicada, esta consulta falla y la nota se ve igual, sin esos datos.
    supabase.from("supplier_credit_notes").select("xml_info").eq("id", id).eq("organization_id", orgId).maybeSingle(),
  ]);
  if (note.error || !note.data) return undefined;
  const p = oneOf((note.data as unknown as { purchases: OneOf<{ id: string; number: string; contract_id: string }> }).purchases);
  const rows = (apps.data ?? []) as unknown as { id: string; amount_cents: number; moved_on: string; purchase_id: string; purchases: OneOf<{ number: string; contract_id: string }> }[];
  return {
    origin: p ? { id: p.id, number: p.number, contractId: p.contract_id } : null,
    applications: rows.map((r) => ({
      id: r.id, amountCents: Number(r.amount_cents), movedOn: r.moved_on, purchaseId: r.purchase_id,
      purchaseNumber: oneOf(r.purchases)?.number ?? "—", contractId: oneOf(r.purchases)?.contract_id ?? "",
    })),
    xml: xml.error ? null : ((xml.data as { xml_info?: Record<string, string> | null } | null)?.xml_info ?? null),
  };
}

// Registra la nota de crédito de un proveedor (factura de origen opcional).
export async function createCreditNote(org: string, form: FormData): Promise<CreditNoteResult> {
  await requireUser();
  let supplier = text(form, "supplier_id");
  // Proveedor nuevo que vino del XML (no estaba en el sistema): se crea al guardar la nota, no al leer el archivo.
  const newName = text(form, "new_supplier_name").slice(0, 200);
  const newRuc = text(form, "new_supplier_ruc").replace(/\s/g, "").slice(0, 13);
  const number = text(form, "number").slice(0, 60);
  const amount = parseCents(text(form, "amount"));
  const date = text(form, "issued_on");
  const purchase = text(form, "purchase_id");

  const fields: Record<string, string> = {};
  const creating = !supplier && !!newName && /^\d{10,13}$/.test(newRuc);
  if (!creating && !UUID.test(supplier)) fields.supplier_id = "Elige el proveedor.";
  if (!number) fields.number = "Escribe el número de la nota de crédito.";
  if (!amount.ok) fields.amount = amount.error;
  else if (amount.cents <= 0) fields.amount = "El monto debe ser mayor a 0.";
  if (!DATE.test(date)) fields.issued_on = "Elige la fecha.";
  if (purchase && !UUID.test(purchase)) fields.purchase_id = "Elige una factura de la lista.";
  if (Object.keys(fields).length || !amount.ok) return { fields };

  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  let createdSupplier = "";
  if (creating) {
    // Otra persona pudo crearlo mientras tanto: si ya hay uno con ese RUC, se usa.
    const { data: same } = await supabase.from("suppliers").select("id").eq("organization_id", orgId).eq("ruc", newRuc).limit(1);
    if (same?.[0]) supplier = same[0].id as string;
    else {
      const { data: made, error: e } = await supabase.from("suppliers").insert({ organization_id: orgId, name: newName, ruc: newRuc }).select("id").single();
      if (e || !made) return { error: e?.code === "42501" ? "No tienes permiso para crear proveedores." : "No se pudo crear el proveedor. Inténtalo de nuevo." };
      supplier = made.id as string;
      createdSupplier = supplier;
    }
  }
  // La factura de origen tiene que ser de este proveedor.
  if (purchase) {
    const { data: p } = await supabase.from("purchases").select("id").eq("id", purchase).eq("organization_id", orgId).eq("supplier_id", supplier).maybeSingle();
    if (!p) return { fields: { purchase_id: "Esa factura no es de este proveedor." } };
  }
  const xmlInfo = xmlInfoOf(text(form, "xml_info"));
  const { error } = await supabase.from("supplier_credit_notes").insert({
    organization_id: orgId,
    supplier_id: supplier,
    number,
    issued_on: date,
    amount_cents: amount.cents,
    purchase_id: purchase || null,
    notes: text(form, "notes").slice(0, 500),
    // Solo si vino de un XML: así registrar a mano sigue funcionando aunque la migración del XML aún no esté aplicada.
    ...(xmlInfo ? { xml_info: xmlInfo } : {}),
  });
  if (error) {
    // Si el proveedor se creó para esta nota y la nota no se pudo guardar, no se deja un proveedor suelto (si no hay permiso de borrar, queda).
    if (createdSupplier) await supabase.from("suppliers").delete().eq("id", createdSupplier);
    return error.code === "23505" ? { fields: { number: friendly(error) } } : { error: friendly(error) };
  }
  revalidatePath(`/${org}`, "layout");
  return { ok: true };
}

export async function deleteCreditNote(org: string, id: string): Promise<CreditNoteResult> {
  await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.from("supplier_credit_notes").delete().eq("id", id).select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso o la nota ya no existe." };
  revalidatePath(`/${org}`, "layout");
  return { ok: true };
}

// Aplica (todo o parte de) una nota de crédito al pago de una factura.
export async function applyCreditNote(org: string, contractId: string, purchaseId: string, form: FormData): Promise<CreditNoteResult> {
  await requireUser();
  const note = text(form, "credit_note_id");
  const amount = parseCents(text(form, "amount"));
  const date = text(form, "moved_on");

  const fields: Record<string, string> = {};
  if (!UUID.test(note)) fields.credit_note_id = "Elige la nota de crédito.";
  if (!amount.ok) fields.amount = amount.error;
  else if (amount.cents <= 0) fields.amount = "El monto debe ser mayor a 0.";
  if (!DATE.test(date)) fields.moved_on = "Elige la fecha.";
  if (Object.keys(fields).length || !amount.ok) return { fields };

  const supabase = await createClient();
  const dateError = await movementDateError(supabase, purchaseId, date, "credit_note");
  if (dateError) return { fields: { moved_on: dateError } };
  const { error } = await supabase.rpc("purchase_credit_note_apply", {
    p_purchase_id: purchaseId,
    p_credit_note_id: note,
    p_amount_cents: amount.cents,
    p_moved_on: date,
    p_notes: text(form, "notes").slice(0, 500),
  });
  if (error) return { error: friendly(error) };
  revalidatePath(`/${org}/contratos/${contractId}`, "layout");
  revalidatePath(`/${org}`, "layout");
  return { ok: true };
}
