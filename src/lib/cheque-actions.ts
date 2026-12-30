"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { todayEcuador } from "@/lib/dates";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, type DbError } from "@/lib/db-error";
import { formatCents, parseCents } from "@/lib/money";
import { movementDateError } from "@/lib/movement-date";
import { logPurchase, purchaseLabel } from "@/lib/purchase-log";
import { createClient } from "@/lib/supabase/server";
import type { PaymentResult } from "@/lib/payment-actions";

// Cheques posfechados (ver supabase/migrations/20261229120000_postdated_cheques.sql). «invoice» = cheque de una factura;
// «advance» = cheque entregado como anticipo.
export type ChequeSource = "invoice" | "advance";

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function friendly(error: DbError) {
  const m = error.message;
  if (error.code === "42501" || m === "forbidden") return "No tienes permiso para registrar pagos.";
  if (m === "over_paid") return "Eso supera el saldo de la factura: lo registrado no puede pasar de su total.";
  if (m === "purchase_draft") return "La factura sigue en borrador: complétala primero.";
  if (m === "bad_date") return "La fecha de cobro no puede ser anterior a la emisión del cheque.";
  if (m === "not_cheque") return "Ese movimiento ya no es un cheque por cobrar.";
  if (m === "bad_account") return "Elige una cuenta de la lista.";
  logDbError("cheques", error);
  return isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo guardar. Inténtalo de nuevo.";
}

const refresh = (org: string) => revalidatePath(`/${org}`, "layout");

export async function addPurchaseCheque(org: string, contractId: string, purchaseId: string, form: FormData): Promise<PaymentResult> {
  await requireUser();
  const amount = parseCents(text(form, "amount"));
  const issued = text(form, "moved_on");
  const due = text(form, "due_on");
  const bank = text(form, "bank_account_id");
  const number = text(form, "reference").slice(0, 100);

  const fields: Record<string, string> = {};
  if (!amount.ok) fields.amount = amount.error;
  else if (amount.cents <= 0) fields.amount = "El monto debe ser mayor a 0.";
  if (!DATE.test(issued)) fields.moved_on = "Elige la fecha de emisión.";
  if (!DATE.test(due)) fields.due_on = "Elige la fecha de cobro.";
  else if (DATE.test(issued) && due < issued) fields.due_on = "La fecha de cobro no puede ser anterior a la emisión.";
  if (!UUID.test(bank)) fields.bank_account_id = "Elige la cuenta del cheque.";
  if (!number) fields.reference = "Escribe el número del cheque.";
  if (Object.keys(fields).length || !amount.ok) return { fields };

  const supabase = await createClient();
  const dateError = await movementDateError(supabase, purchaseId, issued, "payment");
  if (dateError) return { fields: { moved_on: dateError } };
  const { error } = await supabase.rpc("purchase_cheque_add", {
    p_purchase_id: purchaseId, p_amount_cents: amount.cents, p_issued_on: issued, p_due_on: due,
    p_bank_account_id: bank, p_reference: number, p_notes: text(form, "notes").slice(0, 500),
  });
  if (error) return { error: friendly(error) };
  refresh(org);
  const label = await purchaseLabel(supabase, purchaseId);
  await logPurchase(org, contractId, `Emitió el cheque posfechado ${number} de ${formatCents(amount.cents)} en ${label.text}`, "purchase_payment");
  return { ok: true };
}

export async function cashCheque(org: string, source: ChequeSource, id: string, date: string): Promise<PaymentResult> {
  await requireUser();
  if (!UUID.test(id)) return { error: "No encontramos el cheque." };
  if (!DATE.test(date)) return { error: "Elige la fecha de cobro." };
  if (date > todayEcuador()) return { error: "La fecha de cobro no puede ser posterior a hoy." };
  const supabase = await createClient();
  const { error } = source === "invoice"
    ? await supabase.rpc("purchase_cheque_cash", { p_payment: id, p_on: date })
    : await supabase.rpc("advance_cheque_cash", { p_cheque: id, p_on: date });
  if (error) return { error: friendly(error) };
  refresh(org);
  return { ok: true };
}

export async function voidCheque(org: string, source: ChequeSource, id: string): Promise<PaymentResult> {
  await requireUser();
  if (!UUID.test(id)) return { error: "No encontramos el cheque." };
  const supabase = await createClient();
  // En una factura solo se anula mientras siga sin cobrar.
  const query = source === "invoice"
    ? supabase.from("purchase_payments").delete().eq("id", id).eq("kind", "credit").eq("method", "check")
    : supabase.from("supplier_cheques").delete().eq("id", id);
  const { data, error } = await query.select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso o el cheque ya no está pendiente." };
  refresh(org);
  return { ok: true };
}
