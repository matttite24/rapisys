"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { isLinkKind, type EntryLink, type FreeEntry, type LinkProcess, type LinkTarget, type ProcessOption } from "@/lib/bank-links";
import type { LegacyProcess } from "@/lib/legacy";
import { legacyByEntry } from "@/lib/legacy-data";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, type DbError } from "@/lib/db-error";
import { parseCents } from "@/lib/money";
import { cleanSearch } from "@/lib/search";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type LinkResult = { error?: string; ok?: boolean; linked?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function friendly(error: DbError): string {
  const m = error.message;
  if (error.code === "42501" || m === "forbidden") return "No tienes permiso para enlazar movimientos.";
  if (m === "over_entry") return "Eso es más de lo que le queda libre al movimiento del banco.";
  if (m === "over_paid") return "Eso supera lo que falta por cubrir (el pago o el saldo de la factura).";
  if (m === "bad_account") return "Ese pago es de otra cuenta de Bancos. Enlaza movimientos de la misma cuenta.";
  if (m === "bad_direction") return "Solo se enlazan movimientos en los que sale dinero.";
  if (m === "bad_target") return "Eso ya no se puede enlazar (cambió o no es de esta organización).";
  if (m === "purchase_draft") return "La factura sigue en borrador: complétala primero.";
  if (m === "bad_amount") return "El monto debe ser mayor a 0.";
  if (m === "other_contract") return "Ese movimiento es de otro proceso. Cambia su proceso en Bancos para enlazarlo.";
  if (m === "linked") return "Hay movimientos ya enlazados con facturas o pagos de otro proceso: quita primero esos enlaces.";
  if (m === "legacy_entry") return "Ese movimiento es de un proceso anterior. Quítalo de ese proceso para enlazarlo.";
  logDbError("bancos: enlazar", error);
  return isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo enlazar. Inténtalo de nuevo.";
}

const refresh = (org: string) => revalidatePath(`/${org}`, "layout");

// Movimientos de salida con monto libre. Con `accountId`, solo de esa cuenta; vacío = de todas.
// Se piden pocos (los últimos 15 del rango) para no cargar todo el historial: se afina con la búsqueda y las fechas.
const FREE_ENTRIES_PAGE = 15;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Con `contractId`, solo los movimientos de ese proceso (y los sin clasificar si `unassigned`).
export async function getFreeEntries(org: string, accountId: string, q: string, from: string, to: string, contractId = "", unassigned = false): Promise<{ rows?: FreeEntry[]; error?: string }> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  if (accountId && !UUID.test(accountId)) return { error: "Cuenta no válida." };
  if (contractId && !UUID.test(contractId)) return { error: "Proceso no válido." };
  if ((from && !ISO.test(from)) || (to && !ISO.test(to))) return { error: "Fechas no válidas." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bank_entries_free", { p_org: orgId, p_account: accountId || null, p_q: cleanSearch(q), p_from: from || null, p_to: to || null, p_limit: FREE_ENTRIES_PAGE, ...(contractId ? { p_contract: contractId, p_unassigned: unassigned } : {}) });
  if (error) {
    logDbError("bancos: movimientos libres", error);
    return { error: isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar los movimientos del banco." };
  }
  const rows = (data as FreeEntry[] | null) ?? [];
  return { rows: rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents), free_cents: Number(r.free_cents) })) };
}

// Cuentas bancarias de la organización, para elegir de cuál ver los movimientos.
export async function getBankAccountOptions(org: string): Promise<{ rows?: { id: string; label: string }[]; error?: string }> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("bank_accounts").select("id, bank, account_number").eq("organization_id", orgId).order("bank").order("account_number").limit(200);
  if (error) {
    logDbError("bancos: cuentas para elegir", error);
    return { error: "No se pudieron cargar las cuentas bancarias." };
  }
  return { rows: (data ?? []).map((a) => ({ id: a.id as string, label: `${a.bank} · ${a.account_number}` })) };
}

// Procesos con facturas, pagos, anticipos o gastos por cubrir con un movimiento de esa cuenta.
export async function getLinkProcesses(accountId: string): Promise<{ rows?: LinkProcess[]; error?: string }> {
  await requireUser();
  if (!UUID.test(accountId)) return { error: "Cuenta no válida." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bank_link_processes", { p_account: accountId, p_q: "", p_limit: 200 });
  if (error) {
    logDbError("bancos: procesos para enlazar", error);
    return { error: isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar los procesos." };
  }
  const rows = (data as LinkProcess[] | null) ?? [];
  return { rows: rows.map((r) => ({ ...r, pending_count: Number(r.pending_count), remaining_cents: Number(r.remaining_cents) })) };
}

// Lo que se puede cubrir con un movimiento de esa cuenta: de un proceso (`contractId`) o de todos (vacío), con búsqueda.
export async function getLinkTargets(accountId: string, contractId: string, q: string): Promise<{ rows?: LinkTarget[]; error?: string }> {
  await requireUser();
  if (!UUID.test(accountId) || (contractId && !UUID.test(contractId))) return { error: "Cuenta no válida." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bank_link_targets", { p_account: accountId, p_contract: contractId || null, p_q: cleanSearch(q), p_limit: 50 });
  if (error) {
    logDbError("bancos: destinos de enlace", error);
    return { error: isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar las facturas y pagos." };
  }
  const rows = (data as LinkTarget[] | null) ?? [];
  return { rows: rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents), remaining_cents: Number(r.remaining_cents) })) };
}

type LinkRow = {
  id: string;
  amount_cents: number;
  payment_id: string | null;
  advance_id: string | null;
  expense_id: string | null;
  purchase_payments: { purchases: { number: string } | null } | null;
  contract_expenses: { concept: string } | null;
};

// Enlaces ya hechos de un movimiento y su monto (para mostrarlos, quitarlos y saber cuánto le queda libre).
export async function getEntryLinks(entryId: string): Promise<{ rows?: EntryLink[]; amountCents?: number; legacy?: LegacyProcess | null; process?: ProcessOption | null; error?: string }> {
  await requireUser();
  if (!UUID.test(entryId)) return { error: "Movimiento no válido." };
  const supabase = await createClient();
  const [links, entry] = await Promise.all([
    supabase
      .from("bank_entry_links")
      .select("id, amount_cents, payment_id, advance_id, expense_id, purchase_payments(purchases(number)), contract_expenses(concept)")
      .eq("entry_id", entryId)
      .order("created_at"),
    supabase.from("bank_entries").select("amount_cents, contracts(id, code, name)").eq("id", entryId).maybeSingle(),
  ]);
  if (links.error || entry.error) {
    logDbError("bancos: enlaces del movimiento", (links.error ?? entry.error)!);
    return { error: isSchemaError((links.error ?? entry.error)!) ? SCHEMA_MESSAGE : "No se pudieron cargar los enlaces." };
  }
  const rows = (links.data as unknown as LinkRow[] | null) ?? [];
  const legacy = (await legacyByEntry(supabase, [entryId])).get(entryId) ?? null;
  return {
    legacy,
    process: (entry.data as unknown as { contracts: ProcessOption | null } | null)?.contracts ?? null,
    amountCents: Number(entry.data?.amount_cents ?? 0),
    rows: rows.map((r) => ({
      id: r.id,
      amount_cents: Number(r.amount_cents),
      label: r.payment_id
        ? `Pago de factura ${r.purchase_payments?.purchases?.number ?? ""}`.trim()
        : r.advance_id
          ? "Anticipo a proveedor"
          : `Gasto: ${r.contract_expenses?.concept ?? ""}`.trim(),
    })),
  };
}

// Procesos a los que se puede asignar una salida del banco, los más recientes primero.
export async function getProcessOptions(org: string): Promise<{ rows?: ProcessOption[]; error?: string }> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("contracts").select("id, code, name").eq("organization_id", orgId).order("code", { ascending: false }).limit(1000);
  if (error) {
    logDbError("bancos: procesos para asignar", error);
    return { error: "No se pudieron cargar los procesos." };
  }
  return { rows: (data ?? []) as ProcessOption[] };
}

// Asigna (o quita, con contractId vacío) el proceso de una o varias salidas. No crea pagos ni cambia saldos.
export async function setEntriesProcess(org: string, entryIds: string[], contractId: string): Promise<LinkResult> {
  await requireUser();
  if (entryIds.length === 0 || entryIds.length > 500 || entryIds.some((i) => !UUID.test(i)) || (contractId && !UUID.test(contractId))) {
    return { error: "No se pudo asignar el proceso." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bank_entries_set_contract", { p_entries: entryIds, p_contract: contractId || null });
  if (error) return { error: friendly(error) };
  refresh(org);
  return { ok: true, linked: Number(data) };
}

// Enlaza un movimiento del banco con un destino por un monto (en dólares, como se escribe).
export async function linkEntry(org: string, entryId: string, kind: string, targetId: string, amountText: string): Promise<LinkResult> {
  await requireUser();
  const amount = parseCents(amountText);
  if (!UUID.test(entryId) || !UUID.test(targetId) || !isLinkKind(kind)) return { error: "No se pudo enlazar: elige el movimiento y a qué se enlaza." };
  if (!amount.ok) return { error: amount.error };
  if (amount.cents <= 0) return { error: "El monto debe ser mayor a 0." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("bank_link_add", { p_entry: entryId, p_kind: kind, p_target: targetId, p_amount: amount.cents });
  if (error) return { error: friendly(error) };
  refresh(org);
  return { ok: true };
}

export async function unlinkEntry(org: string, linkId: string): Promise<LinkResult> {
  await requireUser();
  if (!UUID.test(linkId)) return { error: "No se pudo quitar el enlace." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("bank_link_remove", { p_id: linkId });
  if (error) return { error: friendly(error) };
  refresh(org);
  return { ok: true };
}

// Enlaza movimientos del banco con un pago, anticipo o gasto recién creado: cada uno aporta lo que le queda libre hasta completarlo.
export async function linkEntriesToTarget(org: string, kind: string, targetId: string, entryIds: string[]): Promise<LinkResult> {
  await requireUser();
  if (!UUID.test(targetId) || !isLinkKind(kind) || kind === "purchase" || entryIds.length === 0 || entryIds.length > 50 || entryIds.some((i) => !UUID.test(i))) {
    return { error: "No se pudo enlazar con los movimientos del banco." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bank_link_entries", { p_kind: kind, p_target: targetId, p_entries: entryIds });
  if (error) return { error: friendly(error) };
  refresh(org);
  return { ok: true, linked: Number(data) };
}
