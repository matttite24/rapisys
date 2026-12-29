import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;

// Algunos proveedores emiten la factura hasta 60 días después de cobrarla: un pago puede ser anterior a la emisión por ese margen.
export const PAYMENT_DAYS_BEFORE = 60;

// Primer día que admite un movimiento de la factura (null si la factura no tiene fecha). Solo el pago puede adelantarse; crédito,
// descuento, anticipo y nota de crédito aplicados no pueden ser anteriores a la emisión.
export function movementMinDate(purchasedOn: string | null | undefined, kind: string): string | null {
  if (!purchasedOn) return null;
  if (kind !== "payment") return purchasedOn;
  const day = new Date(`${purchasedOn}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - PAYMENT_DAYS_BEFORE);
  return day.toISOString().slice(0, 10);
}

// Mensaje para el campo de fecha, o null si la fecha sirve.
export function movementDateMessage(date: string, purchasedOn: string | null | undefined, kind: string): string | null {
  const min = movementMinDate(purchasedOn, kind);
  if (!min || !date || date >= min) return null;
  const [y, m, d] = purchasedOn!.split("-");
  const issued = `la emisión de la factura (${d}/${m}/${y})`;
  return kind === "payment"
    ? `La fecha de pago no puede ser de más de ${PAYMENT_DAYS_BEFORE} días antes de ${issued}.`
    : `La fecha no puede ser anterior a ${issued}.`;
}

export async function movementDateError(supabase: Db, purchaseId: string, date: string, kind: string): Promise<string | null> {
  const { data } = await supabase.from("purchases").select("purchased_on").eq("id", purchaseId).maybeSingle();
  return movementDateMessage(date, (data as { purchased_on: string | null } | null)?.purchased_on, kind);
}
