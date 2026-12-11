// Excel «Facturas y pagos» de un proceso: hoja «Facturas» (una fila por factura, con lo pagado, el saldo y su estado de pago) y hoja
// «Pagos» (una fila por movimiento: pago, anticipo, nota de crédito, descuento o crédito, con su cuenta bancaria y comprobante).
import ExcelJS from "exceljs";
import { applyExcelFont } from "@/lib/excel-font";

export type InvoiceExcelRow = {
  code: string; // FC-0001
  number: string;
  date: string; // ya formateada
  supplier: string;
  ruc: string;
  totalCents: number; // lo que se paga por la factura (con IVA y transporte)
  paidCents: number; // pagos + anticipos + notas de crédito aplicados
  discountCents: number;
  creditCents: number; // a crédito (deuda con vencimiento)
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

const USD = '"$"#,##0.00';
type Col = { title: string; width: number; right?: boolean };

function sheet(wb: ExcelJS.Workbook, name: string, title: string, info: [string, string][], cols: Col[]) {
  const headRow = 2 + info.length + 1;
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: headRow }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = cols.map((c) => ({ width: c.width }));
  const last = ws.getColumn(cols.length).letter;
  ws.mergeCells(`A1:${last}1`);
  ws.getCell("A1").value = title;
  ws.getCell("A1").font = { bold: true, size: 14 };
  info.forEach(([label, value], i) => {
    const row = ws.getRow(2 + i);
    row.getCell(1).value = label;
    row.getCell(1).font = { bold: true };
    ws.mergeCells(`B${2 + i}:E${2 + i}`);
    row.getCell(2).value = value;
    row.getCell(2).alignment = { horizontal: "left" };
  });
  const head = ws.getRow(headRow);
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.title;
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };
    cell.alignment = { horizontal: c.right ? "right" : "left", vertical: "middle", wrapText: true };
    cell.border = { bottom: { style: "thin" } };
  });
  return { ws, headRow, last };
}

export async function buildInvoicesWorkbook({ contract, filters, invoices, payments }: InvoicesExcelInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Rapisys";
  wb.created = new Date();
  const info: [string, string][] = [
    ["Proceso", `${contract.code} · ${contract.name}`],
    ["Cliente", contract.client],
    ["Filtros", filters.length ? filters.join(" · ") : "Todas las facturas"],
  ];

  // --- Facturas ---
  const invCols: Col[] = [
    { title: "Código", width: 11 }, { title: "N.º de factura", width: 20 }, { title: "Fecha", width: 13 }, { title: "Proveedor", width: 34 },
    { title: "RUC", width: 15 }, { title: "Total a pagar", width: 15, right: true }, { title: "Pagado", width: 15, right: true },
    { title: "Descuento", width: 14, right: true }, { title: "A crédito", width: 14, right: true }, { title: "Saldo", width: 15, right: true },
    { title: "Estado de pago", width: 17 }, { title: "Vence", width: 13 },
  ];
  const a = sheet(wb, "Facturas", `Facturas de compra — ${contract.code}`, info, invCols);
  const first = a.headRow + 1;
  invoices.forEach((r, i) => {
    const row = a.ws.getRow(first + i);
    const values: (string | number)[] = [r.code, r.number, r.date, r.supplier, r.ruc, r.totalCents / 100, r.paidCents / 100, r.discountCents / 100, r.creditCents / 100, r.owedCents / 100, r.state, r.dueOn];
    values.forEach((v, c) => { row.getCell(c + 1).value = v; });
    // Número de factura y RUC como texto: Excel no les quita ceros ni los pasa a notación científica.
    row.getCell(2).numFmt = "@";
    row.getCell(5).numFmt = "@";
    for (const c of [6, 7, 8, 9, 10]) row.getCell(c).numFmt = USD;
  });
  const lastInv = first + invoices.length - 1;
  const t = a.ws.getRow(lastInv + 1);
  t.getCell(1).value = `Total · ${invoices.length} ${invoices.length === 1 ? "factura" : "facturas"}`;
  const sum = (cents: number[]) => cents.reduce((s, x) => s + x, 0) / 100;
  const totals = [invoices.map((r) => r.totalCents), invoices.map((r) => r.paidCents), invoices.map((r) => r.discountCents), invoices.map((r) => r.creditCents), invoices.map((r) => r.owedCents)];
  totals.forEach((list, k) => {
    const col = 6 + k;
    const letter = a.ws.getColumn(col).letter;
    t.getCell(col).value = invoices.length ? { formula: `SUM(${letter}${first}:${letter}${lastInv})`, result: sum(list) } : 0;
    t.getCell(col).numFmt = USD;
  });
  for (let c = 1; c <= invCols.length; c++) {
    t.getCell(c).font = { bold: true };
    t.getCell(c).border = { top: { style: "medium" } };
  }
  if (invoices.length) a.ws.autoFilter = { from: { row: a.headRow, column: 1 }, to: { row: lastInv, column: invCols.length } };
  const note = a.ws.getCell(`A${lastInv + 3}`);
  a.ws.mergeCells(`A${lastInv + 3}:${a.last}${lastInv + 3}`);
  note.value = "Total a pagar = factura con IVA más el transporte aparte con su IVA. Pagado = pagos, anticipos y notas de crédito aplicados. Saldo = lo que falta por pagar (el crédito cuenta como deuda). No incluye borradores.";
  note.font = { italic: true, color: { argb: "FF666666" } };
  note.alignment = { wrapText: true };
  a.ws.getRow(lastInv + 3).height = 32;

  // --- Pagos ---
  const payCols: Col[] = [
    { title: "Fecha", width: 13 }, { title: "Factura", width: 11 }, { title: "N.º de factura", width: 20 }, { title: "Proveedor", width: 30 },
    { title: "Tipo", width: 20 }, { title: "Forma de pago", width: 16 }, { title: "Cuenta bancaria", width: 30 }, { title: "Comprobante / referencia", width: 30 },
    { title: "Vence", width: 13 }, { title: "Monto", width: 15, right: true }, { title: "Notas", width: 36 },
  ];
  const b = sheet(wb, "Pagos", `Pagos de facturas — ${contract.code}`, info, payCols);
  const firstPay = b.headRow + 1;
  payments.forEach((r, i) => {
    const row = b.ws.getRow(firstPay + i);
    const values: (string | number)[] = [r.date, r.code, r.number, r.supplier, r.type, r.method, r.account, r.reference, r.dueOn, r.amountCents / 100, r.notes];
    values.forEach((v, c) => { row.getCell(c + 1).value = v; });
    row.getCell(3).numFmt = "@";
    row.getCell(8).numFmt = "@";
    row.getCell(10).numFmt = USD;
    for (const c of [4, 7, 11]) row.getCell(c).alignment = { wrapText: true, vertical: "top" };
  });
  if (payments.length === 0) {
    b.ws.mergeCells(`A${firstPay}:${b.last}${firstPay}`);
    b.ws.getCell(`A${firstPay}`).value = "Las facturas de este reporte no tienen pagos registrados.";
    b.ws.getCell(`A${firstPay}`).font = { italic: true, color: { argb: "FF666666" } };
  } else {
    b.ws.autoFilter = { from: { row: b.headRow, column: 1 }, to: { row: firstPay + payments.length - 1, column: payCols.length } };
  }

  applyExcelFont(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
