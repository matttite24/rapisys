// Libro de Excel del reporte de una cuenta bancaria: una fila por movimiento, con débito, crédito y saldo (como el estado de cuenta),
// el estado de conciliación y los totales de lo exportado. Es lo que se ve en pantalla con los filtros que tenga puestos.
import ExcelJS from "exceljs";
import { entryLabel } from "@/lib/bank-entries";
import type { MovementKind } from "@/lib/banks";

export type BankExcelRow = {
  date: string; // «05 nov 2026» (ya formateada)
  kind: MovementKind;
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

const TYPE_LABEL: Record<Exclude<MovementKind, "entry">, string> = {
  payment: "Pago de factura",
  advance: "Anticipo a proveedor",
  expense: "Gasto del proceso",
  collection: "Cobro de proceso",
  transfer_out: "Transferencia enviada",
  transfer_in: "Transferencia recibida",
};
export const movementTypeLabel = (kind: MovementKind, entryType: string | null) => (kind === "entry" ? entryLabel(entryType) : TYPE_LABEL[kind]);

const USD = '"$"#,##0.00;[Red]-"$"#,##0.00';
const COLUMNS: { key: string; title: string; width: number; right?: boolean }[] = [
  { key: "date", title: "Fecha", width: 14 },
  { key: "type", title: "Tipo", width: 24 },
  { key: "reference", title: "Comprobante", width: 16 },
  { key: "concept", title: "Detalle", width: 40 },
  { key: "who", title: "Proveedor / cliente", width: 28 },
  { key: "contract", title: "Proceso", width: 32 },
  { key: "method", title: "Forma de pago", width: 16 },
  { key: "debit", title: "Débito", width: 14, right: true },
  { key: "credit", title: "Crédito", width: 14, right: true },
  { key: "balance", title: "Saldo", width: 14, right: true },
  { key: "reconciled", title: "Conciliado", width: 14 },
  { key: "notes", title: "Notas", width: 36 },
];

export async function buildBankWorkbook(input: BankExcelInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Movimientos", {
    views: [{ state: "frozen", ySplit: 8 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  ws.columns = COLUMNS.map((c) => ({ key: c.key, width: c.width }));
  const last = ws.getColumn(COLUMNS.length).letter;

  ws.mergeCells(`A1:${last}1`);
  ws.getCell("A1").value = `Reporte de cuenta · ${input.account.bank} ${input.account.number}`;
  ws.getCell("A1").font = { bold: true, size: 14 };
  const info: [string, string][] = [
    ["Cuenta", `${input.account.bank} · ${input.account.type} · ${input.account.number}`],
    ["Filtros", input.filters.length ? input.filters.join(" · ") : "Todo (sin filtros)"],
    ["Saldo inicial", ""],
    ["Saldo final", ""],
  ];
  info.forEach(([label, value], i) => {
    const row = ws.getRow(2 + i);
    row.getCell(1).value = label;
    row.getCell(1).font = { bold: true };
    ws.mergeCells(`B${2 + i}:D${2 + i}`);
    row.getCell(2).value = value;
    row.getCell(2).alignment = { horizontal: "left" };
  });
  ws.getCell("B4").value = input.openingCents / 100;
  ws.getCell("B5").value = input.closingCents / 100;
  for (const a of ["B4", "B5"]) ws.getCell(a).numFmt = USD;
  if (input.truncated) {
    ws.mergeCells(`A6:${last}6`);
    ws.getCell("A6").value = "Atención: el reporte se cortó en el tope de filas. Acota las fechas para exportar el resto.";
    ws.getCell("A6").font = { bold: true, color: { argb: "FFC00000" } };
  }

  const head = ws.getRow(8);
  COLUMNS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.title;
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };
    cell.alignment = { vertical: "middle", horizontal: c.right ? "right" : "left", wrapText: true };
  });
  head.height = 22;

  let debit = 0;
  let credit = 0;
  input.rows.forEach((r, i) => {
    const row = ws.getRow(9 + i);
    const out = r.deltaCents < 0;
    if (out) debit += -r.deltaCents;
    else credit += r.deltaCents;
    row.getCell(1).value = r.date;
    row.getCell(2).value = movementTypeLabel(r.kind, r.entryType);
    row.getCell(3).value = r.reference;
    row.getCell(4).value = r.concept;
    row.getCell(5).value = r.who;
    row.getCell(6).value = r.contract;
    row.getCell(7).value = r.method;
    row.getCell(8).value = out ? -r.deltaCents / 100 : null;
    row.getCell(9).value = out ? null : r.deltaCents / 100;
    row.getCell(10).value = r.balanceCents / 100;
    row.getCell(11).value = r.reconciledOn ? `Sí · ${r.reconciledOn}` : "No";
    row.getCell(12).value = r.notes;
    for (const c of [8, 9, 10]) {
      row.getCell(c).numFmt = USD;
      row.getCell(c).alignment = { horizontal: "right" };
    }
    // Número de comprobante como texto: evita que Excel lo convierta a notación científica o le quite ceros.
    row.getCell(3).numFmt = "@";
    row.getCell(4).alignment = { wrapText: true, vertical: "top" };
  });

  const totalRow = ws.getRow(9 + input.rows.length);
  totalRow.getCell(1).value = "Totales";
  totalRow.getCell(8).value = debit / 100;
  totalRow.getCell(9).value = credit / 100;
  for (let c = 1; c <= COLUMNS.length; c++) {
    const cell = totalRow.getCell(c);
    cell.font = { bold: true };
    cell.border = { top: { style: "thin" } };
    if (c === 8 || c === 9) {
      cell.numFmt = USD;
      cell.alignment = { horizontal: "right" };
    }
  }
  ws.autoFilter = { from: { row: 8, column: 1 }, to: { row: 8, column: COLUMNS.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
