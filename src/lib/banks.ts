// Cuentas bancarias de la organización.
export const ACCOUNT_TYPES = { checking: "Corriente", savings: "Ahorros" } as const;
export type AccountType = keyof typeof ACCOUNT_TYPES;
export const isAccountType = (v: string): v is AccountType => Object.hasOwn(ACCOUNT_TYPES, v);

// El responsable viene embebido en la consulta de cuentas: un objeto (o una lista de uno, según cómo lo tipe la API).
export const embeddedName = (x: { name: string } | { name: string }[] | null | undefined): string =>
  (Array.isArray(x) ? x[0]?.name : x?.name) ?? "";

// Qué es cada movimiento de una cuenta: pago de factura, anticipo, un movimiento propio (depósito, comisión, impuesto…) o un lado de una transferencia entre cuentas.
export type MovementKind = "payment" | "advance" | "expense" | "collection" | "entry" | "transfer_out" | "transfer_in";

export type BankAccount = {
  id: string;
  bank: string;
  account_type: AccountType;
  account_number: string;
  initial_cents: number;
  manager_id: string | null;
};
