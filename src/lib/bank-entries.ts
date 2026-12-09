// Tipos de movimiento propio de una cuenta (los que no vienen de pagos, anticipos, gastos, cobros ni transferencias entre cuentas).
// La base solo guarda la clave (entry_type): para ampliar la funcionalidad se agrega un tipo aquí, sin migración.
import type { Tone } from "@/lib/state-tone";

export type EntryDirection = "in" | "out";

export const ENTRY_TYPES = {
  deposit: { label: "Depósito", short: "Depósito", tone: "arriving", direction: "in" },
  transfer_received: { label: "Transferencia recibida", short: "Transf. recibida", tone: "arriving", direction: "in" },
  refund: { label: "Devolución o reverso", short: "Devolución", tone: "partial", direction: "in" },
  interest: { label: "Interés ganado", short: "Interés", tone: "partial", direction: "in" },
  other_in: { label: "Otro ingreso", short: "Otro ingreso", tone: "arriving", direction: "in" },
  transfer_sent: { label: "Transferencia enviada", short: "Transf. enviada", tone: "collect", direction: "out" },
  withdrawal: { label: "Retiro", short: "Retiro", tone: "running", direction: "out" },
  card: { label: "Consumo con tarjeta", short: "Consumo", tone: "quoted", direction: "out" },
  card_payment: { label: "Pago de tarjeta", short: "Pago tarjeta", tone: "quoted", direction: "out" },
  loan_payment: { label: "Pago de préstamo", short: "Pago préstamo", tone: "collect", direction: "out" },
  fee: { label: "Comisión o tarifa", short: "Comisión", tone: "pending", direction: "out" },
  tax: { label: "Impuesto (IVA, ISD)", short: "Impuesto", tone: "pending", direction: "out" },
  other_out: { label: "Otro egreso", short: "Otro egreso", tone: "pending", direction: "out" },
} as const satisfies Record<string, { label: string; short: string; tone: Tone; direction: EntryDirection }>;

export type EntryType = keyof typeof ENTRY_TYPES;
export const isEntryType = (v: string): v is EntryType => Object.hasOwn(ENTRY_TYPES, v);
export const entryLabel = (type: string | null | undefined): string => (type && isEntryType(type) ? ENTRY_TYPES[type].label : "Movimiento");
// Color de la etiqueta en las tablas: uno por tipo, para distinguirlos de un vistazo.
export const entryTone = (type: string | null | undefined): Tone => (type && isEntryType(type) ? ENTRY_TYPES[type].tone : "pending");
// Nombre corto para las tablas (cabe en una línea).
export const entryShort = (type: string | null | undefined): string => (type && isEntryType(type) ? ENTRY_TYPES[type].short : "Movimiento");

export const ENTRY_TYPE_KEYS = Object.keys(ENTRY_TYPES) as EntryType[];
export const entryTypesFor = (direction: EntryDirection): EntryType[] => ENTRY_TYPE_KEYS.filter((k) => ENTRY_TYPES[k].direction === direction);

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

// Tipo sugerido para una línea del estado de cuenta, a partir de su descripción y de si entró o salió dinero.
export function guessEntryType(description: string, direction: EntryDirection): EntryType {
  const d = norm(description);
  if (/RETENCION IVA|IMPUESTO|\bISD\b|IVA COBRADO|\bSRI\b/.test(d)) return direction === "in" ? "refund" : "tax";
  if (/TARIFA|COMISION|MANTENIMIENTO|COSTO DE/.test(d)) return direction === "in" ? "refund" : "fee";
  if (/REG EN CTA|REVERSO|DEVOLUCION|NOTA DE CREDITO/.test(d)) return direction === "in" ? "refund" : "other_out";
  if (/INTERES/.test(d)) return direction === "in" ? "interest" : "fee";
  if (/PRESTAMO|CREDITO HIPOTECARIO|CUOTA/.test(d) && direction === "out") return "loan_payment";
  if (/MASTERCARD|VISA|DINERS|TARJETA DE CREDITO|PAGO TC/.test(d) && direction === "out") return "card_payment";
  if (/RETIRO|\bATM\b/.test(d) && direction === "out") return "withdrawal";
  if (/CONSUMO|\bCNSM\b|COMPRA|\bPOS\b/.test(d) && direction === "out") return "card";
  if (/DEPOSITO/.test(d) && direction === "in") return "deposit";
  if (/TRANSFERENCIA|TRANSF\b|\bRW\b|\bSPI\b/.test(d)) return direction === "in" ? "transfer_received" : "transfer_sent";
  return direction === "in" ? "other_in" : "other_out";
}
