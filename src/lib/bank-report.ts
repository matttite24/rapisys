// Datos del reporte de una cuenta bancaria (los movimientos con los filtros de la pantalla), listos como documento del motor único de
// reportes: de aquí salen el Excel y el PDF de la cuenta.
import "server-only";
import { bankDoc, type BankExcelRow } from "@/lib/bank-excel";
import { ACCOUNT_TYPES, type MovementKind } from "@/lib/banks";
import { formatIso } from "@/lib/dates";
import { legacyByEntry } from "@/lib/legacy-data";
import { PAY_METHODS } from "@/lib/payments";
import { cleanSearch } from "@/lib/search";
import type { ReportDoc } from "@/lib/report-docs";
import { createClient } from "@/lib/supabase/server";
const CHUNK = 5000; // tope de la función SQL por llamada
const MAX_ROWS = 20000;
const isoDate = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : "");

type Row = {
  id: string;
  kind: MovementKind | "cheque" | "advance_cheque";
  due_on?: string | null;
  entry_type: string | null;
  on_date: string;
  concept: string;
  who: string;
  method: string | null;
  reference: string;
  notes: string;
  contract_code: string;
  contract_name: string;
  delta_cents: number;
  balance_cents: number;
  reconciled_at: string | null;
};

// Datos del reporte de la cuenta con los mismos filtros de la pantalla (?q, ?desde, ?hasta, ?estado). Sin filtros, todo.
export async function loadBankReport(id: string, sp: URLSearchParams): Promise<{ doc: ReportDoc; accountNumber: string } | Response> {
  const q = cleanSearch(sp.get("q") ?? "");
  const from = isoDate(sp.get("desde"));
  const to = isoDate(sp.get("hasta"));
  const rawState = sp.get("estado");
  const state = rawState === "pending" || rawState === "done" || rawState === "unlinked" || rawState === "cheques" ? rawState : "";

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return new Response("No autorizado", { status: 401 });
  // La cuenta y la primera tanda de movimientos no dependen una de otra: se piden a la vez.
  const call = (offset: number) =>
    supabase.rpc("bank_account_movements", { p_account_id: id, p_from: from || null, p_to: to || null, p_q: q, p_state: state, p_offset: offset, p_limit: CHUNK });
  const [{ data: account }, first] = await Promise.all([
    supabase.from("bank_accounts").select("id, bank, account_type, account_number").eq("id", id).maybeSingle(),
    call(0),
  ]);
  if (!account) return new Response("No encontramos la cuenta", { status: 404 });
  const view = first.data as { count: number; opening_cents: number; closing_cents: number; rows: Row[] } | null;
  if (first.error || !view) return new Response("No se pudo preparar el reporte", { status: 500 });
  const total = Number(view.count);
  const all: Row[] = [...view.rows];
  while (all.length < Math.min(total, MAX_ROWS)) {
    const next = await call(all.length);
    const rows = (next.data as { rows: Row[] } | null)?.rows;
    if (next.error || !rows?.length) break;
    all.push(...rows);
  }

  // Los movimientos de procesos anteriores al sistema salen con su nombre en la columna «Proceso».
  const legacy = await legacyByEntry(supabase, all.filter((r) => r.kind === "entry").map((r) => r.id));

  // La función devuelve lo más reciente primero; el reporte va en orden cronológico, como un estado de cuenta.
  const rows: BankExcelRow[] = all
    .slice(0, MAX_ROWS)
    .reverse()
    .map((r) => ({
      date: r.on_date.slice(0, 10),
      kind: r.kind === "cheque" || r.kind === "advance_cheque" ? ("cheque" as const) : r.kind,
      chequeCents: r.kind === "cheque" || r.kind === "advance_cheque" ? Number((r as Row & { amount_cents: number }).amount_cents) : undefined,
      dueOn: r.due_on ? formatIso(r.due_on) : undefined,
      entryType: r.entry_type,
      reference: r.reference ?? "",
      concept: r.concept,
      who: r.who ?? "",
      contract: r.contract_code ? `${r.contract_code} · ${r.contract_name}` : legacy.has(r.id) ? `Anterior · ${legacy.get(r.id)!.name}` : "",
      method: r.method ? (PAY_METHODS[r.method as keyof typeof PAY_METHODS] ?? r.method) : "",
      deltaCents: Number(r.delta_cents),
      balanceCents: Number(r.balance_cents),
      reconciledOn: r.reconciled_at ? formatIso(r.reconciled_at.slice(0, 10)) : null,
      notes: r.notes ?? "",
    }));

  const filters = [
    from || to ? `${from ? formatIso(from) : "…"} – ${to ? formatIso(to) : "…"}` : "",
    state === "pending" ? "Sin conciliar" : state === "done" ? "Conciliados" : state === "unlinked" ? "Sin vincular" : state === "cheques" ? "Cheques por cobrar" : "",
    q ? `Búsqueda: ${q}` : "",
  ].filter(Boolean);

  const doc = bankDoc({
    account: { bank: account.bank as string, type: ACCOUNT_TYPES[account.account_type as keyof typeof ACCOUNT_TYPES] ?? String(account.account_type), number: account.account_number as string },
    filters,
    openingCents: Number(view.opening_cents),
    closingCents: Number(view.closing_cents),
    rows,
    truncated: total > MAX_ROWS,
  });
  return { doc, accountNumber: String(account.account_number) };
}

