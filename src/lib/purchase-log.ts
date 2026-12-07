import { logProcess, type ActivityDetail } from "@/lib/activity";
import { formatCents } from "@/lib/money";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;
type One<T> = T | T[] | null;
const first = <T,>(v: One<T>) => (Array.isArray(v) ? v[0] : v) ?? null;

// Cómo se nombra una factura en el historial del proceso: «F. 001-001-123 (Proveedor)». Se lee ANTES de borrarla o cambiarla.
export type PurchaseLabel = { text: string; number: string; supplier: string; status: string | null };

export async function purchaseLabel(supabase: Supabase, purchaseId: string): Promise<PurchaseLabel> {
  const { data } = await supabase.from("purchases").select("number, status, suppliers(name)").eq("id", purchaseId).maybeSingle();
  const row = data as { number: string | null; status: string; suppliers: One<{ name: string }> } | null;
  const number = row?.number?.trim() || "sin número";
  const supplier = first(row?.suppliers ?? null)?.name ?? "";
  return { text: `la factura ${number}${supplier ? ` de ${supplier}` : ""}`, number, supplier, status: row?.status ?? null };
}

// Total a pagar de una factura (con IVA y transporte), para anotarlo al cargarla.
export async function purchaseTotal(supabase: Supabase, purchaseId: string): Promise<string> {
  const { data } = await supabase.from("purchase_totals").select("payable_cents, lines").eq("purchase_id", purchaseId).maybeSingle();
  const row = data as { payable_cents: number | null; lines: number | null } | null;
  if (!row || row.payable_cents === null) return "";
  const lines = Number(row.lines ?? 0);
  return `${lines} ${lines === 1 ? "línea" : "líneas"} · ${formatCents(Number(row.payable_cents))}`;
}

export const logPurchase = (org: string, contractId: string, summary: string, action: string, detail?: ActivityDetail) =>
  logProcess(org, contractId, summary, action, detail);
