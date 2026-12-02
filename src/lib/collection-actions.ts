"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { collectionError } from "@/lib/collection-errors";
import { parseCents } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export type CollectionResult = { ok?: boolean; error?: string; fields?: Record<string, string> };

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const METHODS = ["transfer", "cash", "check", "other"];

// Registra el cobro del proceso (total) y lo pasa a «Cobrado». El monto, la fecha y la forma de pago son obligatorios; la cuenta
// de Bancos es opcional y solo vale si el cobro no fue en efectivo.
export async function collectContract(org: string, contractId: string, form: FormData): Promise<CollectionResult> {
  await requireUser();
  const amount = parseCents(text(form, "amount"));
  const date = text(form, "collected_on");
  const method = text(form, "method");
  const bank = text(form, "bank_account_id");
  const reference = text(form, "reference");
  const notes = text(form, "notes");

  const fields: Record<string, string> = {};
  if (!amount.ok) fields.amount = amount.error;
  else if (amount.cents <= 0) fields.amount = "El monto debe ser mayor a 0.";
  if (!DATE.test(date)) fields.collected_on = "Elige la fecha del cobro.";
  if (!METHODS.includes(method)) fields.method = "Elige cómo se cobró.";
  if (bank && !UUID.test(bank)) fields.bank_account_id = "Elige una cuenta de la lista.";
  if (reference.length > 100) fields.reference = "Máximo 100 caracteres.";
  if (notes.length > 500) fields.notes = "Máximo 500 caracteres.";
  if (Object.keys(fields).length || !amount.ok) return { fields };

  const supabase = await createClient();
  const { error } = await supabase.rpc("contract_collect", {
    p_contract_id: contractId,
    p_amount: amount.cents,
    p_date: date,
    p_method: method,
    p_bank: bank || null,
    p_reference: reference,
    p_notes: notes,
  });
  if (error) return { error: collectionError(error) };
  revalidatePath(`/${org}/contratos`);
  revalidatePath(`/${org}/contratos/${contractId}`, "layout");
  revalidatePath(`/${org}/bancos`, "layout");
  return { ok: true };
}
