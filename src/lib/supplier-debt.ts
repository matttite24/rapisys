// Deuda con proveedores: lo que falta pagar de sus facturas, agrupado por proveedor (lo arma `supplier_debt_view`).
export type DebtInvoice = {
  purchase_id: string;
  contract_id: string;
  contract_code: string | null;
  number: string;
  purchased_on: string;
  payable_cents: number;
  paid_cents: number;
  owed_cents: number;
  due_on: string | null;
};
export type DebtSupplier = {
  supplier_id: string;
  name: string | null;
  owed_cents: number;
  overdue_cents: number;
  next_due: string | null;
  invoice_count: number;
  notes_cents: number;
  invoices: DebtInvoice[];
};
export type DebtView = { suppliers: DebtSupplier[]; notes_cents: number };

// Lo que queda por pagar si se usan las notas de crédito del proveedor.
export const netDebt = (owedCents: number, notesCents: number) => Math.max(0, owedCents - Math.max(0, notesCents));

export function debtTotals(view: DebtView) {
  const owed = view.suppliers.reduce((s, x) => s + x.owed_cents, 0);
  const overdue = view.suppliers.reduce((s, x) => s + x.overdue_cents, 0);
  const net = view.suppliers.reduce((s, x) => s + netDebt(x.owed_cents, x.notes_cents), 0);
  return { owed, overdue, net, notes: view.notes_cents };
}
