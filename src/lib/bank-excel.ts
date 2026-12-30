// Reporte de una cuenta bancaria: una fila por movimiento, con débito, crédito y saldo (como el estado de cuenta), el estado de
// conciliación y los totales de lo exportado. Es lo que se ve en pantalla con los filtros que tenga puestos.
import { entryLabel } from "@/lib/bank-entries";
import { formatCents } from "@/lib/money";
import type { ReportDoc } from "@/lib/report-docs";
import type { TableCol } from "@/lib/table-excel";
import type { MovementKind } from "@/lib/banks";

export type BankExcelRow = {
  date: string; // fecha ISO (aaaa-mm-dd): en Excel va como fecha, en el PDF como «05 nov 2026»
  // cheque: posfechado sin cobrar; su valor va en el detalle, no en débito (no ha salido de la cuenta).
  kind: MovementKind | "cheque";
  chequeCents?: number;
  dueOn?: string;
  entryType: string | null;
  reference: string;
  concept: string;
  who: string;
  contract: string; // «CÓDIGO · nombre» o ""
  method: string;
  deltaCents: number; // negativo = débito (sale), positivo = crédito (entra)
  balanceCents: number;
  reconciledOn: string | null; // fecha formateada, null si no está conciliado
  notes: string;
};

export type BankExcelInput = {
  account: { bank: string; type: string; number: string };
  // Filtros aplicados, en texto: «Todo», «01 nov 2026 – 30 nov 2026», «Sin conciliar», «Búsqueda: …».
  filters: string[];
  openingCents: number;
  closingCents: number;
  rows: BankExcelRow[];
  // Si el reporte quedó corto respecto de los movimientos del filtro (tope de filas).
  truncated?: boolean;
};

const TYPE_LABEL: Record<Exclude<MovementKind, "entry"> | "cheque", string> = {
  cheque: "Cheque por cobrar",
  payment: "Pago de factura",
  advance: "Anticipo a proveedor",
  expense: "Gasto del proceso",
  collection: "Cobro de proceso",
  transfer_out: "Transferencia enviada",
  transfer_in: "Transferencia recibida",
};
export const movementTypeLabel = (kind: MovementKind | "cheque", entryType: string | null) => (kind === "entry" ? entryLabel(entryType) : TYPE_LABEL[kind]);

const COLUMNS: TableCol[] = [
  { title: "Fecha", width: 12, fmt: "date" },
  { title: "Tipo", width: 22 },
  // Número de comprobante como texto: evita que Excel lo convierta a notación científica o le quite ceros.
  { title: "Comprobante", width: 16, fmt: "text" },
  { title: "Detalle", width: 40 },
  { title: "Proveedor / cliente", width: 28 },
  { title: "Proceso", width: 32 },
  { title: "Forma de pago", width: 16 },
  { title: "Débito", width: 14, fmt: "usd", total: true },
  { title: "Crédito", width: 14, fmt: "usd", total: true },
  { title: "Saldo", width: 14, fmt: "usd" },
  { title: "Conciliado", width: 14 },
  { title: "Notas", width: 36 },
];

// Documento del reporte de una cuenta: sale por el motor único de reportes (Excel con table-excel, PDF con report-pdf), igual que los
// reportes de los procesos.
export function bankDoc(input: BankExcelInput): ReportDoc {
  return {
    title: `Reporte de cuenta · ${input.account.bank} ${input.account.number}`,
    warning: input.truncated ? "Atención: el reporte se cortó en el tope de filas. Acota las fechas para exportar el resto." : undefined,
    info: [
      ["Cuenta", `${input.account.bank} · ${input.account.type} · ${input.account.number}`],
      ["Filtros", input.filters.length ? input.filters.join(" · ") : "Todo (sin filtros)"],
      ["Saldo inicial", formatCents(input.openingCents)],
      ["Saldo final", formatCents(input.closingCents)],
    ],
    sheets: [{
      name: "Movimientos",
      title: "Movimientos",
      cols: COLUMNS,
      totalLabel: "Totales",
      rows: input.rows.map((r) => {
        const out = r.deltaCents < 0;
        const cheque = r.kind === "cheque";
        const concept = cheque ? `${r.concept} · ${formatCents(r.chequeCents ?? 0)}${r.dueOn ? ` · se cobra el ${r.dueOn}` : ""}` : r.concept;
        return [
          r.date, movementTypeLabel(r.kind, r.entryType), r.reference, concept, r.who, r.contract, r.method,
          out ? -r.deltaCents : null, out || cheque ? null : r.deltaCents, r.balanceCents,
          r.reconciledOn ? `Sí · ${r.reconciledOn}` : "No", r.notes,
        ];
      }),
      empty: "No hay movimientos con estos filtros.",
    }],
  };
}
