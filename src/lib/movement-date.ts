import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;

// Un movimiento de una factura (pago, crédito, descuento, anticipo o nota de crédito aplicados) no puede tener fecha anterior a
// la emisión de la factura. Devuelve el mensaje para el campo, o null si la fecha sirve (o la factura no tiene fecha).
export function movementDateMessage(date: string, purchasedOn: string | null | undefined): string | null {
  if (!purchasedOn || !date || date >= purchasedOn) return null;
  const [y, m, d] = purchasedOn.split("-");
  return `La fecha no puede ser anterior a la emisión de la factura (${d}/${m}/${y}).`;
}

export async function movementDateError(supabase: Db, purchaseId: string, date: string): Promise<string | null> {
  const { data } = await supabase.from("purchases").select("purchased_on").eq("id", purchaseId).maybeSingle();
  return movementDateMessage(date, (data as { purchased_on: string | null } | null)?.purchased_on);
}
