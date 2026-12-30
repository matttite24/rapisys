// Facturas de compra de un proceso con su estado de pago y todos sus movimientos (con la cuenta bancaria usada). Lo usan el Excel de
// «Facturas y pagos» y el de «Cuentas por pagar»: el estado y el saldo salen de las mismas reglas de la lista de Compras.
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatIso, todayEcuador } from "@/lib/dates";
import type { InvoiceExcelRow, PaymentExcelRow } from "@/lib/invoices-excel";
import { CHEQUE_LABEL, MOVEMENT_LABEL, PAY_METHODS, paymentState, type MovementKind } from "@/lib/payments";
import { monthOf } from "@/lib/months";
import { purchaseCode } from "@/lib/purchase-code";
import { supplierDetails } from "@/lib/supplier-names";

export const MAX_INVOICES = 2000;

type Pay = { id: string; purchase_id: string; kind: MovementKind; amount_cents: number; moved_on: string; due_on: string | null; method: string | null; bank_account_id: string | null; advance_id: string | null; credit_note_id: string | null; reference: string; notes: string };

export type InvoiceData = {
  invoices: (InvoiceExcelRow & { supplierId: string | null; dueIso: string | null; dateIso: string })[];
  payments: (PaymentExcelRow & { dateIso: string })[];
  truncated: boolean;
};

export async function loadInvoiceData(supabase: SupabaseClient, orgId: string, contractId: string, range: { from?: string; to?: string } = {}): Promise<InvoiceData | null> {
  let q = supabase.from("purchases").select("id, seq, number, supplier_id, purchased_on, charged_on").eq("contract_id", contractId).eq("status", "complete");
  if (range.from) q = q.gte("charged_on", range.from);
  if (range.to) q = q.lte("charged_on", range.to);
  const pRes = await q.order("purchased_on").order("seq").limit(MAX_INVOICES);
  if (pRes.error) return null;
  const purchases = (pRes.data ?? []) as { id: string; seq: number; number: string | null; supplier_id: string | null; purchased_on: string; charged_on: string }[];
  const ids = purchases.map((p) => p.id);

  // Totales, movimientos, proveedores y cuentas: no dependen unos de otros.
  const [totRes, payRes, suppliers, banks] = await Promise.all([
    ids.length ? supabase.from("purchase_totals").select("purchase_id, payable_cents").in("purchase_id", ids) : { data: [], error: null },
    ids.length
      ? supabase.from("purchase_payments").select("id, purchase_id, kind, amount_cents, moved_on, due_on, method, bank_account_id, advance_id, credit_note_id, reference, notes").in("purchase_id", ids).order("moved_on").order("created_at").limit(20000)
      : { data: [], error: null },
    supplierDetails(supabase, purchases.map((p) => p.supplier_id)),
    supabase.from("bank_accounts").select("id, bank, account_number").eq("organization_id", orgId).limit(500),
  ]);
  if (totRes.error || payRes.error) return null;
  const payable = new Map(((totRes.data ?? []) as { purchase_id: string; payable_cents: number }[]).map((t) => [t.purchase_id, Number(t.payable_cents)]));
  const pays = (payRes.data ?? []) as Pay[];
  const bankLabel = new Map(((banks.data ?? []) as { id: string; bank: string; account_number: string }[]).map((b) => [b.id, `${b.bank} · ${b.account_number}`]));

  // Referencias de anticipos y notas de crédito usados, para el comprobante.
  const advIds = [...new Set(pays.map((p) => p.advance_id).filter((v): v is string => !!v))];
  const noteIds = [...new Set(pays.map((p) => p.credit_note_id).filter((v): v is string => !!v))];
  const [advRes, noteRes] = await Promise.all([
    advIds.length ? supabase.from("supplier_advances").select("id, paid_on, reference").in("id", advIds) : { data: [] },
    noteIds.length ? supabase.from("supplier_credit_notes").select("id, number").in("id", noteIds) : { data: [] },
  ]);
  const advRef = new Map(((advRes.data ?? []) as { id: string; paid_on: string; reference: string }[]).map((a) => [a.id, `Anticipo ${formatIso(a.paid_on)}${a.reference ? ` · ${a.reference}` : ""}`]));
  const noteRef = new Map(((noteRes.data ?? []) as { id: string; number: string }[]).map((n) => [n.id, `Nota de crédito N.º ${n.number}`]));

  const byPurchase = new Map<string, Pay[]>();
  for (const p of pays) byPurchase.set(p.purchase_id, [...(byPurchase.get(p.purchase_id) ?? []), p]);
  const today = todayEcuador();
  const sum = (list: Pay[], kinds: MovementKind[]) => list.filter((m) => kinds.includes(m.kind)).reduce((s, m) => s + Number(m.amount_cents), 0);

  const invoices: InvoiceData["invoices"] = [];
  const payments: InvoiceData["payments"] = [];
  for (const p of purchases) {
    const list = byPurchase.get(p.id) ?? [];
    const total = payable.get(p.id) ?? 0;
    const st = paymentState(total, list.map((m) => ({ kind: m.kind, amount_cents: Number(m.amount_cents), due_on: m.due_on })), today);
    const sup = (p.supplier_id && suppliers.get(p.supplier_id)) || { name: "", ruc: "" };
    const code = purchaseCode(p.seq);
    const number = p.number ?? "Sin número";
    invoices.push({
      code, number, date: formatIso(p.purchased_on), period: monthOf(p.charged_on), supplier: sup.name, ruc: sup.ruc, totalCents: total,
      paidCents: sum(list, ["payment", "advance", "credit_note"]), discountCents: sum(list, ["discount"]), creditCents: sum(list, ["credit"]),
      chequeCents: sum(list.filter((m) => m.method === "check"), ["credit"]),
      owedCents: st.owedCents, state: st.label, dueOn: st.dueOn ? formatIso(st.dueOn) : "",
      supplierId: p.supplier_id, dueIso: st.dueOn, dateIso: p.purchased_on,
    });
    for (const m of list) {
      payments.push({
        dateIso: m.moved_on, date: formatIso(m.moved_on), code, number, supplier: sup.name, type: m.kind === "credit" && m.method === "check" ? CHEQUE_LABEL : (MOVEMENT_LABEL[m.kind] ?? m.kind),
        method: m.method ? (PAY_METHODS[m.method as keyof typeof PAY_METHODS] ?? m.method) : "",
        account: m.bank_account_id ? (bankLabel.get(m.bank_account_id) ?? "") : "",
        reference: [m.reference, m.advance_id ? advRef.get(m.advance_id) : "", m.credit_note_id ? noteRef.get(m.credit_note_id) : ""].filter(Boolean).join(" · "),
        dueOn: m.due_on ? formatIso(m.due_on) : "", amountCents: Number(m.amount_cents), notes: m.notes ?? "",
      });
    }
  }
  return { invoices, payments, truncated: purchases.length >= MAX_INVOICES };
}
