"use server";

import { revalidatePath } from "next/cache";
import { movementDateError } from "@/lib/movement-date";
import { requireUser } from "@/lib/auth";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, type DbError } from "@/lib/db-error";
import { formatCents, parseCents } from "@/lib/money";
import { logPurchase, purchaseLabel } from "@/lib/purchase-log";
import { getOrgId } from "@/lib/orgs";
import { isMovementKind, isPayMethod } from "@/lib/payments";
import { createClient } from "@/lib/supabase/server";

export type PaymentResult = { error?: string; fields?: Record<string, string>; ok?: boolean; id?: string };

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function friendly(error: DbError) {
  const m = error.message;
  if (error.code === "42501" || m === "forbidden") return "No tienes permiso para registrar pagos.";
  if (m === "over_paid") return "Eso supera el saldo de la factura: lo registrado no puede pasar de su total.";
  if (m === "over_advance") return "El monto supera lo que le queda disponible a ese anticipo.";
  if (m === "bad_advance") return "Ese anticipo no es de este proveedor y proceso.";
  if (m === "purchase_draft") return "La factura sigue en borrador: complétala primero.";
  if (error.code === "23503") return "No se puede eliminar: el anticipo ya se aplicó a una factura. Quita primero esa aplicación.";
  logDbError("pagos", error);
  return isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo guardar. Inténtalo de nuevo.";
}

const refresh = (org: string, contractId: string) => {
  revalidatePath(`/${org}/contratos/${contractId}`, "layout");
};

// Registra un movimiento dentro de una factura: pago, registro a crédito (con vencimiento) o aplicación de un anticipo.
export async function addPurchaseMovement(org: string, contractId: string, purchaseId: string, form: FormData): Promise<PaymentResult> {
  await requireUser();
  const kind = text(form, "kind");
  const amount = parseCents(text(form, "amount"));
  const date = text(form, "moved_on");
  const due = text(form, "due_on");
  const method = text(form, "method");
  const bank = text(form, "bank_account_id");
  const advance = text(form, "advance_id");
  // Descuento obtenido al pagar (opcional, solo con un pago): se registra como movimiento aparte y cuadra la factura.
  const discountRaw = text(form, "discount");
  const discount = kind === "payment" && discountRaw ? parseCents(discountRaw) : null;

  const fields: Record<string, string> = {};
  if (!isMovementKind(kind) || kind === "credit_note") return { error: "Elige el tipo de movimiento." };
  if (!amount.ok) fields.amount = amount.error;
  else if (amount.cents <= 0) fields.amount = "El monto debe ser mayor a 0.";
  if (!DATE.test(date)) fields.moved_on = "Elige la fecha.";
  if (kind === "credit" && !DATE.test(due)) fields.due_on = "Elige la fecha de vencimiento.";
  if (kind === "credit" && DATE.test(due) && DATE.test(date) && due < date) fields.due_on = "El vencimiento no puede ser anterior a la fecha.";
  if (kind === "payment" && !isPayMethod(method)) fields.method = "Elige cómo se pagó.";
  if (bank && !UUID.test(bank)) fields.bank_account_id = "Elige una cuenta de la lista.";
  if (kind === "advance" && !UUID.test(advance)) fields.advance_id = "Elige el anticipo que se aplica.";
  if (discount && !discount.ok) fields.discount = discount.error;
  else if (discount && discount.cents < 0) fields.discount = "El descuento no puede ser negativo.";
  if (Object.keys(fields).length || !amount.ok) return { fields };
  const discountCents = discount && discount.ok ? discount.cents : 0;

  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const dateError = await movementDateError(supabase, purchaseId, date, kind);
  if (dateError) return { fields: { moved_on: dateError } };
  // Con descuento, primero se registra el descuento (si el pago no cabe, se deshace) y luego el pago.
  let discountId: string | null = null;
  if (discountCents > 0) {
    const { data: made, error: discountError } = await supabase.rpc("purchase_movement_add", {
      p_purchase_id: purchaseId, p_kind: "discount", p_amount_cents: discountCents, p_moved_on: date,
      p_due_on: null, p_method: null, p_bank_account_id: null, p_advance_id: null,
      p_reference: text(form, "reference").slice(0, 100), p_notes: "Descuento al pagar",
    });
    if (discountError) return { error: friendly(discountError) };
    discountId = made as string;
  }
  const { data: movementId, error } = await supabase.rpc("purchase_movement_add", {
    p_purchase_id: purchaseId,
    p_kind: kind,
    p_amount_cents: amount.cents,
    p_moved_on: date,
    p_due_on: kind === "credit" ? due : null,
    p_method: kind === "payment" ? method : null,
    p_bank_account_id: kind === "payment" && bank ? bank : null,
    p_advance_id: kind === "advance" ? advance : null,
    p_reference: text(form, "reference").slice(0, 100),
    p_notes: text(form, "notes").slice(0, 500),
  });
  if (error) {
    if (discountId) await supabase.from("purchase_payments").delete().eq("id", discountId);
    return { error: friendly(error) };
  }
  refresh(org, contractId);
  const label = await purchaseLabel(supabase, purchaseId);
  const what = kind === "payment" ? "Registró un pago" : kind === "credit" ? "Registró a crédito" : kind === "discount" ? "Aplicó un descuento" : "Aplicó un anticipo";
  await logPurchase(org, contractId, `${what} de ${formatCents(amount.cents)} en ${label.text}${discountCents > 0 ? ` (con un descuento de ${formatCents(discountCents)})` : ""}`, "purchase_payment");
  return { ok: true, id: (movementId as string | null) ?? undefined };
}

// Enlaza el comprobante (un archivo ya subido a esta compra) al movimiento de pago.
export async function attachPaymentReceipt(org: string, contractId: string, movementId: string, fileId: string): Promise<PaymentResult> {
  await requireUser();
  if (!UUID.test(movementId) || !UUID.test(fileId)) return { error: "El comprobante no es válido." };
  const supabase = await createClient();
  const { data: file } = await supabase.from("contract_files").select("id").eq("id", fileId).eq("contract_id", contractId).maybeSingle();
  if (!file) return { error: "No encontramos el comprobante subido." };
  const { data, error } = await supabase.from("purchase_payments").update({ receipt_file_id: fileId }).eq("id", movementId).select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No encontramos el movimiento." };
  refresh(org, contractId);
  return { ok: true };
}

export async function deletePurchaseMovement(org: string, contractId: string, movementId: string): Promise<PaymentResult> {
  await requireUser();
  const supabase = await createClient();
  const { data: was } = await supabase.from("purchase_payments").select("purchase_id, kind, amount_cents").eq("id", movementId).maybeSingle();
  const { data, error } = await supabase.from("purchase_payments").delete().eq("id", movementId).select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso o el movimiento ya no existe." };
  refresh(org, contractId);
  const gone = was as { purchase_id: string; kind: string; amount_cents: number } | null;
  if (gone) {
    const label = await purchaseLabel(supabase, gone.purchase_id);
    await logPurchase(org, contractId, `Eliminó un movimiento de pago de ${formatCents(Number(gone.amount_cents))} de ${label.text}`, "purchase_payment_delete");
  }
  return { ok: true };
}

// Anticipo entregado a un proveedor (sin factura). Se aplica después, desde cada factura.
export async function addSupplierAdvance(org: string, contractId: string, form: FormData): Promise<PaymentResult> {
  await requireUser();
  const supplier = text(form, "supplier_id");
  const amount = parseCents(text(form, "amount"));
  const date = text(form, "paid_on");
  const method = text(form, "method");
  const bank = text(form, "bank_account_id");

  const fields: Record<string, string> = {};
  if (!UUID.test(supplier)) fields.supplier_id = "Elige el proveedor.";
  if (!amount.ok) fields.amount = amount.error;
  else if (amount.cents <= 0) fields.amount = "El monto debe ser mayor a 0.";
  if (!DATE.test(date)) fields.paid_on = "Elige la fecha.";
  // Cheque posfechado: queda pendiente en supplier_cheques hasta que se cobra (ver lib/cheque-actions.ts).
  const postdated = method === "postdated";
  const due = text(form, "due_on");
  if (!postdated && !isPayMethod(method)) fields.method = "Elige cómo se pagó.";
  if (bank && !UUID.test(bank)) fields.bank_account_id = "Elige una cuenta de la lista.";
  if (postdated) {
    if (!bank) fields.bank_account_id = "Elige la cuenta del cheque.";
    if (!DATE.test(due)) fields.due_on = "Elige la fecha de cobro.";
    else if (DATE.test(date) && due < date) fields.due_on = "La fecha de cobro no puede ser anterior a la emisión.";
    if (!text(form, "reference")) fields.reference = "Escribe el número del cheque.";
  }
  if (Object.keys(fields).length || !amount.ok) return { fields };

  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const { data: contract } = await supabase.from("contracts").select("id").eq("id", contractId).eq("organization_id", orgId).maybeSingle();
  if (!contract) return { error: "No encontramos el proceso." };
  if (postdated) {
    const { error: chequeError } = await supabase.from("supplier_cheques").insert({
      organization_id: orgId, contract_id: contractId, supplier_id: supplier, bank_account_id: bank, issued_on: date, due_on: due,
      amount_cents: amount.cents, reference: text(form, "reference").slice(0, 100), notes: text(form, "notes").slice(0, 500),
    });
    if (chequeError) return { error: friendly(chequeError) };
    refresh(org, contractId);
    return { ok: true };
  }
  const { data: made, error } = await supabase.from("supplier_advances").insert({
    organization_id: orgId,
    contract_id: contractId,
    supplier_id: supplier,
    paid_on: date,
    amount_cents: amount.cents,
    method,
    bank_account_id: bank || null,
    reference: text(form, "reference").slice(0, 100),
    notes: text(form, "notes").slice(0, 500),
  }).select("id").single();
  if (error) return { error: friendly(error) };
  refresh(org, contractId);
  return { ok: true, id: made?.id as string | undefined };
}

export async function deleteSupplierAdvance(org: string, contractId: string, advanceId: string): Promise<PaymentResult> {
  await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.from("supplier_advances").delete().eq("id", advanceId).eq("contract_id", contractId).select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso o el anticipo ya no existe." };
  refresh(org, contractId);
  return { ok: true };
}
