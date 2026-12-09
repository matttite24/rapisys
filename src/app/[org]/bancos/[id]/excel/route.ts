import type { NextRequest } from "next/server";
import { buildBankWorkbook, type BankExcelRow } from "@/lib/bank-excel";
import { ACCOUNT_TYPES, type MovementKind } from "@/lib/banks";
import { formatIso } from "@/lib/dates";
import { PAY_METHODS } from "@/lib/payments";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const CHUNK = 5000; // tope de la función SQL por llamada
const MAX_ROWS = 20000;
const isoDate = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : "");

type Row = {
  kind: MovementKind;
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

// Descarga en Excel el reporte de la cuenta con los mismos filtros de la pantalla (?q, ?desde, ?hasta, ?estado). Sin filtros, todo.
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/bancos/[id]/excel">) {
  const { id } = await ctx.params;
  const sp = req.nextUrl.searchParams;
  const q = cleanSearch(sp.get("q") ?? "");
  const from = isoDate(sp.get("desde"));
  const to = isoDate(sp.get("hasta"));
  const rawState = sp.get("estado");
  const state = rawState === "pending" || rawState === "done" ? rawState : "";

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return new Response("No autorizado", { status: 401 });
  const { data: account } = await supabase.from("bank_accounts").select("id, bank, account_type, account_number").eq("id", id).maybeSingle();
  if (!account) return new Response("No encontramos la cuenta", { status: 404 });

  const call = (offset: number) =>
    supabase.rpc("bank_account_movements", { p_account_id: id, p_from: from || null, p_to: to || null, p_q: q, p_state: state, p_offset: offset, p_limit: CHUNK });
  const first = await call(0);
  const view = first.data as { count: number; opening_cents: number; closing_cents: number; rows: Row[] } | null;
  if (first.error || !view) return new Response("No se pudo preparar el Excel", { status: 500 });
  const total = Number(view.count);
  const all: Row[] = [...view.rows];
  while (all.length < Math.min(total, MAX_ROWS)) {
    const next = await call(all.length);
    const rows = (next.data as { rows: Row[] } | null)?.rows;
    if (next.error || !rows?.length) break;
    all.push(...rows);
  }

  // La función devuelve lo más reciente primero; el reporte va en orden cronológico, como un estado de cuenta.
  const rows: BankExcelRow[] = all
    .slice(0, MAX_ROWS)
    .reverse()
    .map((r) => ({
      date: formatIso(r.on_date),
      kind: r.kind,
      entryType: r.entry_type,
      reference: r.reference ?? "",
      concept: r.concept,
      who: r.who ?? "",
      contract: r.contract_code ? `${r.contract_code} · ${r.contract_name}` : "",
      method: r.method ? (PAY_METHODS[r.method as keyof typeof PAY_METHODS] ?? r.method) : "",
      deltaCents: Number(r.delta_cents),
      balanceCents: Number(r.balance_cents),
      reconciledOn: r.reconciled_at ? formatIso(r.reconciled_at.slice(0, 10)) : null,
      notes: r.notes ?? "",
    }));

  const filters = [
    from || to ? `${from ? formatIso(from) : "…"} – ${to ? formatIso(to) : "…"}` : "",
    state === "pending" ? "Sin conciliar" : state === "done" ? "Conciliados" : "",
    q ? `Búsqueda: ${q}` : "",
  ].filter(Boolean);

  const file = await buildBankWorkbook({
    account: { bank: account.bank as string, type: ACCOUNT_TYPES[account.account_type as keyof typeof ACCOUNT_TYPES] ?? String(account.account_type), number: account.account_number as string },
    filters,
    openingCents: Number(view.opening_cents),
    closingCents: Number(view.closing_cents),
    rows,
    truncated: total > MAX_ROWS,
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `cuenta-${String(account.account_number).replace(/[^\w-]+/g, "_")}-${stamp}.xlsx`;
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
