// Libro de Excel del detalle de una entrega: una fila por línea entregada, con la fecha, el activo, los productos de la bodega que la
// cubrieron y su costo final (con IVA y con el descuento al pagar). Los costos son los de abastecimiento, los de la pantalla.
import { applyExcelFont } from "@/lib/excel-font";
import ExcelJS from "exceljs";
import { DELIVERY_COLUMNS, type DeliveryColumnKey } from "@/lib/delivery-columns";

export type DeliveryExcelLine = {
  n: number;
  date: string;
  partNumber: string;
  description: string;
  asset: string;
  quantity: number;
  unit: string;
  products: string;
  suppliers: string;
  // Costo final con IVA de la línea (suma de sus productos); null si algún producto no tiene costo.
  costCents: number | null;
};

// Una línea con varios activos sale en una fila por unidad con activo (cantidad 1, su costo en proporción) y, si faltan activos
// para todas las unidades, una última fila con el resto sin activo. Con un activo o ninguno, la línea sale entera.
export function splitLineByAssets(line: DeliveryExcelLine, assets: string[]): DeliveryExcelLine[] {
  const withAsset = Math.min(assets.length, Math.floor(line.quantity));
  if (assets.length < 2 || withAsset < 1) return [line];
  const parts = assets.slice(0, withAsset).map((asset) => ({ asset, quantity: 1 }));
  const rest = line.quantity - withAsset;
  if (rest > 0) parts.push({ asset: "", quantity: rest });
  let left = line.costCents;
  return parts.map((p, i) => {
    let cost: number | null = null;
    if (line.costCents !== null && left !== null) {
      cost = i === parts.length - 1 ? left : Math.round((line.costCents * p.quantity) / line.quantity);
      left -= cost;
    }
    return { ...line, asset: p.asset, quantity: p.quantity, costCents: cost };
  });
}

export type DeliveryExcelInput = {
  contract: { code: string; name: string; client: string };
  delivery: { code: string; date: string; list: string; receivedBy: string | null; voided: boolean };
  lines: DeliveryExcelLine[];
  columns?: DeliveryColumnKey[];
};

const USD = '"$"#,##0.00';

export async function buildDeliveryWorkbook(input: DeliveryExcelInput): Promise<Buffer> {
  const COLS = DELIVERY_COLUMNS.filter((c) => !input.columns || input.columns.includes(c.key));
  const idx = (k: DeliveryColumnKey) => COLS.findIndex((c) => c.key === k) + 1;
  const headRow = 7;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(input.delivery.code, {
    views: [{ state: "frozen", ySplit: headRow }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  ws.columns = COLS.map((c) => ({ key: c.key, width: c.width }));
  const last = ws.getColumn(COLS.length).letter;
  if (last !== "A") ws.mergeCells(`A1:${last}1`);
  ws.getCell("A1").value = `Entrega ${input.delivery.code}${input.delivery.voided ? " (anulada)" : ""}`;
  ws.getCell("A1").font = { bold: true, size: 14 };
  const info: [string, string][] = [
    ["Proceso", `${input.contract.code} · ${input.contract.name}`],
    ["Cliente", input.contract.client],
    ["Fecha de entrega", input.delivery.date],
    ["Lista", input.delivery.list],
    ["Recibe", input.delivery.receivedBy ?? "—"],
  ];
  // Con pocas columnas no se combinan celdas (no cabe etiqueta y valor): se escribe «Etiqueta: valor» en la primera.
  const wide = COLS.length >= 4;
  info.forEach(([label, value], i) => {
    const row = ws.getRow(2 + i);
    row.getCell(1).font = { bold: true };
    if (wide) {
      row.getCell(1).value = label;
      ws.mergeCells(`A${2 + i}:B${2 + i}`);
      ws.mergeCells(`C${2 + i}:${last}${2 + i}`);
      row.getCell(3).value = value;
    } else {
      row.getCell(1).value = `${label}: ${value}`;
    }
  });
  const head = ws.getRow(headRow);
  COLS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.title;
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };
    cell.alignment = { vertical: "middle", horizontal: c.right ? "right" : "left", wrapText: true };
  });
  head.height = 22;

  const value = (l: DeliveryExcelLine, k: DeliveryColumnKey): string | number | null => {
    switch (k) {
      case "n": return l.n;
      case "date": return l.date;
      case "part": return l.partNumber;
      case "desc": return l.description;
      case "asset": return l.asset;
      case "products": return l.products;
      case "supplier": return l.suppliers;
      case "qty": return l.quantity;
      case "unit": return l.unit;
      case "cost": return l.costCents === null ? null : l.costCents / 100;
    }
  };
  input.lines.forEach((l, i) => {
    const r = ws.getRow(headRow + 1 + i);
    COLS.forEach((c, j) => {
      const cell = r.getCell(j + 1);
      cell.value = value(l, c.key);
      cell.alignment = { vertical: "top", wrapText: !c.right, horizontal: c.right ? "right" : "left" };
      if (c.key === "cost") cell.numFmt = USD;
    });
  });

  const first = headRow + 1;
  const end = headRow + input.lines.length;
  const total = ws.getRow(end + 2);
  total.font = { bold: true };
  const labelAt = idx("desc") || idx("part") || 1;
  total.getCell(labelAt).value = `${input.lines.length} ${input.lines.length === 1 ? "línea" : "líneas"}`;
  if (idx("qty")) {
    const L = ws.getColumn(idx("qty")).letter;
    total.getCell(idx("qty")).value = { formula: `SUM(${L}${first}:${L}${end})`, result: input.lines.reduce((s, l) => s + l.quantity, 0) };
  }
  if (idx("cost")) {
    const L = ws.getColumn(idx("cost")).letter;
    total.getCell(idx("cost")).value = { formula: `SUM(${L}${first}:${L}${end})`, result: input.lines.reduce((s, l) => s + (l.costCents ?? 0), 0) / 100 };
    total.getCell(idx("cost")).numFmt = USD;
  }
  applyExcelFont(wb);
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
