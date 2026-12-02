"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isAccountType, type MovementKind } from "@/lib/banks";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { parseCents } from "@/lib/money";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type BankState = { error?: string; fields?: Record<string, string> } | undefined;

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function saveBank(org: string, id: string | null, _: BankState, formData: FormData): Promise<BankState> {
  await requireUser();
  const bank = text(formData, "bank");
  const type = text(formData, "account_type");
  const number = text(formData, "account_number");
  const initial = text(formData, "initial");
  const manager = text(formData, "manager_id");

  const fields: Record<string, string> = {};
  if (!bank) fields.bank = "Escribe el nombre del banco.";
  else if (bank.length > 100) fields.bank = "Máximo 100 caracteres.";
  if (!isAccountType(type)) fields.account_type = "Elige el tipo de cuenta.";
  if (!number) fields.account_number = "Escribe el número de cuenta.";
  else if (number.length > 30) fields.account_number = "Máximo 30 caracteres.";
  let initialCents = 0;
  if (initial) {
    const m = parseCents(initial);
    if (!m.ok) fields.initial = m.error;
    else initialCents = m.cents;
  }
  if (manager && !UUID.test(manager)) fields.manager_id = "Elige un responsable de la lista.";
  if (Object.keys(fields).length) return { fields };

  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const values = { bank, account_type: type, account_number: number, initial_cents: initialCents, manager_id: manager || null };

  const { data, error } = id
    ? await supabase.from("bank_accounts").update(values).eq("id", id).eq("organization_id", orgId).select("id")
    : await supabase.from("bank_accounts").insert({ organization_id: orgId, ...values }).select("id");
  if (error) {
    if (error.code === "23505") return { fields: { account_number: "Esa cuenta ya está registrada en ese banco." } };
    if (error.code === "23503") return { fields: { manager_id: "Ese responsable ya no existe." } };
    if (error.code === "42501") return { error: "No tienes permiso para guardar cuentas." };
    logDbError("saveBank", error);
    return { error: isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo guardar. Inténtalo de nuevo." };
  }
  if (!data?.length) return { error: "No tienes permiso para editar esta cuenta." };

  revalidatePath(`/${org}/bancos`);
  redirect(`/${org}/bancos`);
}

export async function deleteBank(org: string, id: string): Promise<BankState> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("bank_accounts").delete().eq("id", id).eq("organization_id", orgId).select("id");
  if (error?.code === "23503") return { error: "La cuenta tiene transferencias: elimínalas primero para poder eliminarla." };
  if (error) return { error: "No se pudo eliminar. Inténtalo de nuevo." };
  if (!data?.length) return { error: "Solo los administradores pueden eliminar cuentas." };
  revalidatePath(`/${org}/bancos`);
  redirect(`/${org}/bancos`);
}

// Marca o desmarca como conciliados los movimientos de una cuenta (pagos de facturas y anticipos).
export async function setMovementsReconciled(
  org: string,
  accountId: string,
  items: { kind: MovementKind; id: string }[],
  value: boolean,
): Promise<{ error?: string; changed?: number }> {
  await requireUser();
  if (!UUID.test(accountId) || items.length === 0 || items.length > 500 || items.some((i) => !UUID.test(i.id))) {
    return { error: "No se pudo marcar el movimiento." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bank_movements_set_reconciled", {
    p_payments: items.filter((i) => i.kind === "payment").map((i) => i.id),
    p_advances: items.filter((i) => i.kind === "advance").map((i) => i.id),
    p_expenses: items.filter((i) => i.kind === "expense").map((i) => i.id),
    p_collections: items.filter((i) => i.kind === "collection").map((i) => i.id),
    p_transfers_out: items.filter((i) => i.kind === "transfer_out").map((i) => i.id),
    p_transfers_in: items.filter((i) => i.kind === "transfer_in").map((i) => i.id),
    p_value: value,
  });
  if (error) {
    logDbError("bancos: conciliar", error);
    return { error: isSchemaError(error) ? SCHEMA_MESSAGE : error.code === "42501" ? "No tienes permiso para conciliar." : "No se pudo guardar la conciliación." };
  }
  revalidatePath(`/${org}/bancos/${accountId}`);
  return { changed: Number(data) };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export type TransferResult = { error?: string; fields?: Record<string, string>; ok?: boolean };

function transferError(error: { code?: string; message: string }): string {
  if (error.code === "42501" || error.message === "forbidden") return "No tienes permiso para registrar transferencias.";
  if (error.message === "reconciled") return "No se puede eliminar: uno de los lados ya está conciliado. Quita primero la conciliación.";
  if (error.message === "same_account") return "La cuenta de origen y la de destino deben ser distintas.";
  if (error.message === "bad_account") return "Las dos cuentas deben ser de la misma organización.";
  logDbError("bancos: transferencia", error as never);
  return isSchemaError(error as never) ? SCHEMA_MESSAGE : "No se pudo guardar la transferencia. Inténtalo de nuevo.";
}

// Transferencia entre dos cuentas propias: salida en la de origen e ingreso en la de destino.
export async function createBankTransfer(org: string, formData: FormData): Promise<TransferResult> {
  await requireUser();
  const from = text(formData, "from");
  const to = text(formData, "to");
  const date = text(formData, "moved_on");
  const amount = parseCents(text(formData, "amount"));
  const reference = text(formData, "reference");
  const notes = text(formData, "notes");

  const fields: Record<string, string> = {};
  if (!UUID.test(from)) fields.from = "Elige la cuenta de origen.";
  if (!UUID.test(to)) fields.to = "Elige la cuenta de destino.";
  else if (from === to) fields.to = "Debe ser distinta de la de origen.";
  if (!amount.ok) fields.amount = amount.error;
  else if (amount.cents <= 0) fields.amount = "El monto debe ser mayor a 0.";
  if (!DATE.test(date)) fields.moved_on = "Elige la fecha.";
  if (reference.length > 100) fields.reference = "Máximo 100 caracteres.";
  if (notes.length > 500) fields.notes = "Máximo 500 caracteres.";
  if (Object.keys(fields).length || !amount.ok) return { fields };

  const supabase = await createClient();
  const { error } = await supabase.rpc("bank_transfer_create", {
    p_from: from, p_to: to, p_amount: amount.cents, p_date: date, p_reference: reference, p_notes: notes,
  });
  if (error) return { error: transferError(error) };
  revalidatePath(`/${org}/bancos`, "layout");
  return { ok: true };
}

export async function deleteBankTransfer(org: string, id: string): Promise<TransferResult> {
  await requireUser();
  if (!UUID.test(id)) return { error: "No se pudo eliminar la transferencia." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("bank_transfer_delete", { p_id: id });
  if (error) return { error: transferError(error) };
  revalidatePath(`/${org}/bancos`, "layout");
  return { ok: true };
}
