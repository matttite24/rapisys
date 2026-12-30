// Enlazar movimientos del banco con facturas, pagos, anticipos y gastos (ver supabase/migrations/20261210130000_bank_entry_links.sql).

// A qué se puede enlazar un movimiento: el pago, anticipo o gasto ya existe; «purchase» es una factura (se crea su pago por el monto enlazado).
export type LinkKind = "payment" | "advance" | "expense" | "purchase";
export const LINK_KINDS: readonly LinkKind[] = ["payment", "advance", "expense", "purchase"];
export const isLinkKind = (v: string): v is LinkKind => (LINK_KINDS as readonly string[]).includes(v);

export const LINK_KIND_LABEL: Record<LinkKind, string> = {
  payment: "Pago de factura",
  advance: "Anticipo",
  expense: "Gasto",
  purchase: "Factura",
};

// Movimiento de salida con monto libre (bank_entries_free).
export type FreeEntry = {
  id: string;
  bank_account_id: string;
  account_label: string;
  moved_on: string;
  concept: string;
  counterparty: string;
  reference: string;
  amount_cents: number;
  free_cents: number;
  // Sin proceso asignado todavía (solo importa al pagar desde un proceso).
  unassigned?: boolean;
};

// Proceso actual al que se puede asignar una salida del banco.
export type ProcessOption = { id: string; code: string; name: string };

// Lo que un movimiento puede pagar (bank_link_targets).
export type LinkTarget = {
  kind: LinkKind;
  id: string;
  on_date: string | null;
  label: string;
  who: string;
  contract_code: string;
  contract_name: string;
  amount_cents: number;
  remaining_cents: number;
};

// Proceso con algo por cubrir con un movimiento (bank_link_processes).
export type LinkProcess = { contract_id: string; contract_code: string; contract_name: string; pending_count: number; remaining_cents: number };

// Un enlace ya hecho de un movimiento.
export type EntryLink = { id: string; amount_cents: number; label: string };

// Suma lo libre de los movimientos elegidos, sin pasar de `limitCents` (si se da): el monto que cubren.
export function coveredCents(entries: { free_cents: number }[], limitCents?: number): number {
  const sum = entries.reduce((s, e) => s + e.free_cents, 0);
  return limitCents === undefined ? sum : Math.min(sum, Math.max(0, limitCents));
}
