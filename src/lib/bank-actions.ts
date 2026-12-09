"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ENTRY_TYPES, isEntryType, type EntryDirection } from "@/lib/bank-entries";
import { ledgerRange, type LedgerRow, type StatementLine } from "@/lib/bank-statement";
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
  if (error?.code === "23503") return { error: "La cuenta tiene transferencias o movimientos propios: elimínalos primero para poder eliminarla." };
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
  if (!UUID.test(accountId) || items.length === 0 || items.length > 1000 || items.some((i) => !UUID.test(i.id))) {
    return { error: "No se pudo marcar el movimiento." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bank_movements_set_reconciled", {
    p_payments: items.filter((i) => i.kind === "payment").map((i) => i.id),
    p_advances: items.filter((i) => i.kind === "advance").map((i) => i.id),
    p_expenses: items.filter((i) => i.kind === "expense").map((i) => i.id),
    p_collections: items.filter((i) => i.kind === "collection").map((i) => i.id),
    p_entries: items.filter((i) => i.kind === "entry").map((i) => i.id),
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

// Cuentas de la organización para elegir el destino de una transferencia. Se piden al abrir el cajón «Movimiento» (no en cada visita a la
// pantalla): la mayoría de las veces no se usan.
export async function getAccountOptions(org: string): Promise<{ id: string; label: string }[]> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("bank_accounts").select("id, bank, account_number").eq("organization_id", orgId).order("bank").order("account_number").limit(200);
  if (error) {
    logDbError("bancos: cuentas para transferir", error);
    return [];
  }
  return (data ?? []).map((a) => ({ id: a.id as string, label: `${a.bank} · ${a.account_number}` }));
}

// ——— Movimientos propios (depósitos, comisiones, impuestos, retiros…) ———

function entryError(error: { code?: string; message: string }): string {
  if (error.code === "42501" || error.message === "forbidden") return "No tienes permiso para registrar movimientos.";
  if (error.message === "reconciled") return "No se puede eliminar: el movimiento ya está conciliado. Quita primero la conciliación.";
  if (error.message === "linked") return "No se puede eliminar: el movimiento está enlazado a una factura o pago. Quita primero el enlace.";
  if (error.message === "bad_quantity") return "Son demasiados movimientos de una vez (máximo 1.000).";
  logDbError("bancos: movimiento", error as never);
  return isSchemaError(error as never) ? SCHEMA_MESSAGE : "No se pudo guardar el movimiento. Inténtalo de nuevo.";
}

// Registra a mano un movimiento propio de la cuenta: el tipo define si entra o sale dinero.
export async function createBankEntry(org: string, formData: FormData): Promise<TransferResult> {
  await requireUser();
  const account = text(formData, "account");
  const type = text(formData, "type");
  const date = text(formData, "moved_on");
  const amount = parseCents(text(formData, "amount"));
  const concept = text(formData, "concept");
  const counterparty = text(formData, "counterparty");
  const reference = text(formData, "reference");
  const notes = text(formData, "notes");

  const fields: Record<string, string> = {};
  if (!UUID.test(account)) fields.type = "Elige la cuenta.";
  if (!isEntryType(type)) fields.type = "Elige el tipo de movimiento.";
  if (!amount.ok) fields.amount = amount.error;
  else if (amount.cents <= 0) fields.amount = "El monto debe ser mayor a 0.";
  if (!DATE.test(date)) fields.moved_on = "Elige la fecha.";
  if (concept.length > 200) fields.concept = "Máximo 200 caracteres.";
  if (counterparty.length > 150) fields.counterparty = "Máximo 150 caracteres.";
  if (reference.length > 100) fields.reference = "Máximo 100 caracteres.";
  if (notes.length > 500) fields.notes = "Máximo 500 caracteres.";
  if (Object.keys(fields).length || !amount.ok || !isEntryType(type)) return { fields };

  const supabase = await createClient();
  const { error } = await supabase.rpc("bank_entry_create", {
    p_account: account,
    p_type: type,
    p_direction: ENTRY_TYPES[type].direction,
    p_amount: amount.cents,
    p_date: date,
    p_concept: concept || ENTRY_TYPES[type].label,
    p_counterparty: counterparty,
    p_reference: reference,
    p_notes: notes,
  });
  if (error) return { error: entryError(error) };
  revalidatePath(`/${org}/bancos`, "layout");
  return { ok: true };
}

export async function deleteBankEntry(org: string, id: string): Promise<TransferResult> {
  await requireUser();
  if (!UUID.test(id)) return { error: "No se pudo eliminar el movimiento." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("bank_entry_delete", { p_id: id });
  if (error) return { error: entryError(error) };
  revalidatePath(`/${org}/bancos`, "layout");
  return { ok: true };
}

// ——— Importar un estado de cuenta ———

// Lo que el sistema ya tiene en la cuenta en las fechas del estado de cuenta, para saber qué líneas del banco ya están.
export async function getStatementLedger(accountId: string, lines: StatementLine[]): Promise<{ rows?: LedgerRow[]; error?: string }> {
  await requireUser();
  const range = ledgerRange(lines);
  if (!UUID.test(accountId) || !range) return { error: "No se pudo comparar con los movimientos de la cuenta." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bank_account_ledger_range", { p_account_id: accountId, p_from: range.from, p_to: range.to });
  if (error) {
    logDbError("bancos: ledger", error);
    return { error: isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo comparar con los movimientos de la cuenta." };
  }
  const rows = (data as LedgerRow[] | null) ?? [];
  return { rows: rows.map((r) => ({ ...r, delta_cents: Number(r.delta_cents) })) };
}

export type StatementEntry = { type: string; direction: EntryDirection; amount_cents: number; moved_on: string; concept: string; reference: string };

// Guarda lo nuevo del estado de cuenta (ya conciliado) y concilia lo que el sistema ya tenía, todo en una operación.
export async function importStatement(
  org: string,
  accountId: string,
  entries: StatementEntry[],
  reconcile: { kind: MovementKind; id: string }[],
): Promise<{ error?: string; created?: number; reconciled?: number }> {
  await requireUser();
  const valid =
    UUID.test(accountId) &&
    entries.length + reconcile.length > 0 &&
    entries.length <= 1000 &&
    reconcile.length <= 1000 &&
    entries.every(
      (e) => isEntryType(e.type) && (e.direction === "in" || e.direction === "out") && Number.isSafeInteger(e.amount_cents) && e.amount_cents > 0 && DATE.test(e.moved_on),
    ) &&
    reconcile.every((r) => UUID.test(r.id));
  if (!valid) return { error: "No se pudo leer lo que se va a importar. Vuelve a cargar el archivo." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bank_statement_import", {
    p_account: accountId,
    p_entries: entries.map((e) => ({
      type: e.type,
      direction: e.direction,
      amount_cents: e.amount_cents,
      moved_on: e.moved_on,
      concept: e.concept.slice(0, 200),
      reference: e.reference.slice(0, 100),
    })),
    p_reconcile: reconcile,
  });
  if (error) return { error: entryError(error) };
  revalidatePath(`/${org}/bancos`, "layout");
  const r = data as { created: number; reconciled: number } | null;
  return { created: Number(r?.created ?? 0), reconciled: Number(r?.reconciled ?? 0) };
}
