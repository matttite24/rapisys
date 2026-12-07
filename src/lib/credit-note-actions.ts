"use server";

import { revalidatePath } from "next/cache";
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

// Registra la nota de crédito de un proveedor (factura de origen opcional).
export async function createCreditNote(org: string, form: FormData): Promise<CreditNoteResult> {
  await requireUser();
  const supplier = text(form, "supplier_id");
  const number = text(form, "number").slice(0, 60);
  const amount = parseCents(text(form, "amount"));
  const date = text(form, "issued_on");
  const purchase = text(form, "purchase_id");

  const fields: Record<string, string> = {};
  if (!UUID.test(supplier)) fields.supplier_id = "Elige el proveedor.";
  if (!number) fields.number = "Escribe el número de la nota de crédito.";
  if (!amount.ok) fields.amount = amount.error;
  else if (amount.cents <= 0) fields.amount = "El monto debe ser mayor a 0.";
  if (!DATE.test(date)) fields.issued_on = "Elige la fecha.";
  if (purchase && !UUID.test(purchase)) fields.purchase_id = "Elige una factura de la lista.";
  if (Object.keys(fields).length || !amount.ok) return { fields };

  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  // La factura de origen tiene que ser de este proveedor.
  if (purchase) {
    const { data: p } = await supabase.from("purchases").select("id").eq("id", purchase).eq("organization_id", orgId).eq("supplier_id", supplier).maybeSingle();
    if (!p) return { fields: { purchase_id: "Esa factura no es de este proveedor." } };
  }
  const { error } = await supabase.from("supplier_credit_notes").insert({
    organization_id: orgId,
    supplier_id: supplier,
    number,
    issued_on: date,
    amount_cents: amount.cents,
    purchase_id: purchase || null,
    notes: text(form, "notes").slice(0, 500),
  });
  if (error) return error.code === "23505" ? { fields: { number: friendly(error) } } : { error: friendly(error) };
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
