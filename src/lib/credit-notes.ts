// Notas de crédito de proveedores: la nota se registra en el proveedor y se aplica, total o en partes, a sus facturas.
export type CreditNote = {
  id: string;
  supplier_id: string;
  number: string;
  issued_on: string;
  amount_cents: number;
  purchase_id: string | null;
  purchase_number: string | null;
  notes: string;
  used_cents: number;
};

// Lo que queda de la nota por aplicar.
export const creditNoteRemaining = (amountCents: number, usedCents: number) => Math.max(0, amountCents - usedCents);

// Factura de un proveedor para elegirla como origen de la nota.
export type SupplierInvoice = { id: string; number: string; purchased_on: string; contract_code: string | null; total_cents: number | null };
