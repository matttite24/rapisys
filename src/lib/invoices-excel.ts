// Filas del reporte «Facturas y pagos» de un proceso: una por factura (con lo pagado, el saldo y su estado de pago) y una por
// movimiento (pago, anticipo, nota de crédito, descuento o crédito). El documento se arma en report-docs (motor único, report-export).

export type InvoiceExcelRow = {
  code: string; // FC-0001
  number: string;
  date: string; // ya formateada
  period: string; // mes al que se carga (aaaa-mm)
  supplier: string;
  ruc: string;
  totalCents: number; // lo que se paga por la factura (con IVA y transporte)
  paidCents: number; // pagos + anticipos + notas de crédito aplicados
  discountCents: number;
  creditCents: number; // a crédito (deuda con vencimiento)
  chequeCents?: number; // parte de lo anterior que está en cheques posfechados sin cobrar
  owedCents: number;
  state: string; // Pagada, Pago parcial, A crédito…
  dueOn: string; // vencimiento del crédito pendiente, formateado o ""
};

export type PaymentExcelRow = {
  date: string;
  code: string;
  number: string;
  supplier: string;
  type: string; // Pago, Anticipo aplicado, Nota de crédito…
  method: string;
  account: string; // «Banco · número» o ""
  reference: string; // comprobante, anticipo o nota de crédito
  dueOn: string;
  amountCents: number;
  notes: string;
};

export type InvoicesExcelInput = {
  contract: { code: string; name: string; client: string };
  filters: string[];
  invoices: InvoiceExcelRow[];
  payments: PaymentExcelRow[];
};
