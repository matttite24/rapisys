// Libros de Excel del reporte de cobro: el de una entrega revisada, y el consolidado de todas las entregas (hojas Resumen y
// Detalle). Cada fila lleva fecha de entrega, activo relacionado, costo, margen, valor final y utilidad.
import { applyExcelFont } from "@/lib/excel-font";
import ExcelJS from "exceljs";
import { billingRow } from "@/lib/billing";
import { ALL_BILLING_COLUMNS, ALL_CONSOLIDATED_COLUMNS, BILLING_COLUMNS, type BillingColumnKey } from "@/lib/billing-columns";

export type BillingExcelLine = {
  description: string;
  part_number: string | null;
  quantity: number;
  unit: string;
  referenceCents: number | null;
  costCents: number;
  sources: number;
  unknown: number;
  marginOverride: number | null;
  excluded: boolean;
  // Activos (vehículos o maquinaria) con los que se relaciona el producto de la línea; vacío si ninguno.
  assets?: string[];
};

export type BillingExcelInput = {
  contract: { code: string; name: string; client: string };
  delivery: { code: string; date: string; dateIso: string; list: string; receivedBy: string | null; voided: boolean };
  lines: BillingExcelLine[];
  // Columnas a exportar (en el orden del reporte); sin indicar, todas.
  columns?: BillingColumnKey[];
};

export type ConsolidatedDelivery = { code: string; date: string; dateIso: string; list: string; receivedBy: string | null; lines: BillingExcelLine[] };
export type ConsolidatedInput = {
  contract: { code: string; name: string; client: string };
  deliveries: ConsolidatedDelivery[];
  columns?: BillingColumnKey[];
};

const USD = '"$"#,##0.00';
const dollars = (cents: number) => cents / 100;
type Key = BillingColumnKey;

type DetailRow = { delivery: string; dateIso: string; line: BillingExcelLine };

export const calcOf = (l: BillingExcelLine) =>
  billingRow({ costCents: l.costCents, referenceCents: l.referenceCents, sources: l.sources, marginOverride: l.marginOverride, excluded: l.excluded });

// Resumen de una entrega: líneas que cuentan, con costo pero sin valor final, y omitidas (en Utilidad o sin nada asignado).
// `cost` es todo lo asignado a las líneas no omitidas; `countedCost` solo el de las que cuentan (base del margen y la utilidad).
export function summaryOf(lines: BillingExcelLine[]) {
  const calcs = lines.map((l) => ({ l, calc: calcOf(l) }));
  const counted = calcs.filter((x) => x.calc.counts);
  const pending = calcs.filter((x) => !x.calc.counts && !x.l.excluded && x.l.sources > 0);
  const countedCost = counted.reduce((a, x) => a + x.l.costCents, 0);
  return {
    counted: counted.length,
    pending: pending.length,
    omitted: lines.length - counted.length - pending.length,
    cost: countedCost + pending.reduce((a, x) => a + x.l.costCents, 0),
    countedCost,
    final: counted.reduce((a, x) => a + (x.calc.finalCents ?? 0), 0),
  };
}

// Por qué no entran las líneas que no cuentan: omitidas en Utilidad, sin nada asignado (sin costo) o sin precio referencial.
export function omittedWhy(lines: BillingExcelLine[]): string {
  const parts = [
    [lines.filter((l) => l.excluded).length, "omitidas en Utilidad"],
    [lines.filter((l) => !l.excluded && l.sources === 0).length, "sin costo (nada asignado)"],
  ].filter(([n]) => (n as number) > 0).map(([n, t]) => `${n} ${t}`);
  return parts.length ? `: ${parts.join(", ")}` : "";
}

// Tabla de líneas con totales (una hoja). `info` son los datos de arriba; la tabla empieza en la fila 9.
function addDetailSheet(
  wb: ExcelJS.Workbook,
  name: string,
  title: string,
  info: [string, string][],
  rows: DetailRow[],
  columns: BillingColumnKey[],
  extraNotes: string[],
  filter = false,
) {
  // Líneas con costo pero sin valor final: se listan en gris y la observación va en una última columna (solo si hay alguna).
  const calcs = rows.map((r) => ({ r, calc: calcOf(r.line) }));
  const counted = calcs.filter((x) => x.calc.counts);
  const pending = calcs.filter((x) => !x.calc.counts && !x.r.line.excluded && x.r.line.sources > 0);
  const base = BILLING_COLUMNS.filter((c) => columns.includes(c.key));
  const OBS = { key: "obs", title: "Observación", width: 30, right: false } as const;
  const COLS: readonly { key: string; title: string; width: number; right: boolean }[] = pending.length > 0 && base.length > 0 ? [...base, OBS] : base;
  const has = (k: Key) => COLS.some((c) => c.key === k);
  const idx = (k: Key) => COLS.findIndex((c) => c.key === k) + 1;
  const headRow = 2 + info.length + 1;
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: headRow }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = COLS.map((c) => ({ key: c.key, width: c.width }));
  const L = (k: Key) => ws.getColumn(idx(k)).letter;
  const lastLetter = ws.getColumn(COLS.length).letter;

  // Con pocas columnas no se combinan celdas (no cabe etiqueta y valor).
  const wide = COLS.length >= 4;
  if (lastLetter !== "A") ws.mergeCells(`A1:${lastLetter}1`);
  ws.getCell("A1").value = title;
  ws.getCell("A1").font = { bold: true, size: 14 };
  info.forEach(([label, value], i) => {
    const row = ws.getRow(2 + i);
    row.getCell(1).font = { bold: true };
    if (wide) {
      row.getCell(1).value = label;
      ws.mergeCells(`A${2 + i}:B${2 + i}`);
      ws.mergeCells(`C${2 + i}:${lastLetter}${2 + i}`);
      row.getCell(3).value = value;
    } else if (COLS.length >= 2) {
      row.getCell(1).value = label;
      row.getCell(2).value = value;
    } else {
      row.getCell(1).value = `${label}: ${value}`;
    }
  });

  const head = ws.getRow(headRow);
  COLS.forEach((col, i) => {
    const c = head.getCell(i + 1);
    c.value = col.title;
    c.font = { bold: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };
    c.alignment = { horizontal: col.right ? "right" : "left", vertical: "middle", wrapText: true };
    c.border = { bottom: { style: "thin" } };
  });

  // Se listan las líneas que cuentan (incluidas, con costo conocido y valor final) y, en gris, las que ya tienen costo pero todavía
  // no valor final (sin precio referencial ni margen ajustado). Estas últimas NO suman en los totales: se ven para que el detalle no
  // salga vacío cuando falta el precio. Las omitidas en Utilidad y las que no tienen nada asignado no se incluyen.
  const listed = calcs.filter((x) => x.calc.counts || pending.includes(x));
  // No se incluyen: las omitidas en Utilidad y las que no tienen nada asignado.
  const omitted = rows.length - listed.length;

  const first = headRow + 1;
  listed.forEach(({ r: { line: l, delivery, dateIso }, calc }, i) => {
    const rowNo = first + i;
    const waiting = !calc.counts;
    const row = ws.getRow(rowNo);
    const set = (k: Key, v: ExcelJS.CellValue) => { if (has(k)) row.getCell(idx(k)).value = v; };
    set("n", i + 1);
    set("delivery", delivery);
    // Fecha de entrega como fecha de Excel (medianoche UTC: no se corre de día por el huso horario).
    set("date", new Date(`${dateIso}T00:00:00Z`));
    set("part", l.part_number ?? "");
    set("desc", l.description);
    set("asset", l.assets && l.assets.length > 0 ? l.assets.join("; ") : "—");
    set("qty", l.quantity);
    set("unit", l.unit);
    // Sin valor final todavía, el costo igual se muestra como número (en gris): suma en el costo total.
    set("cost", dollars(l.costCents));
    // Margen: el ajustado o, si no se tocó, el real (utilidad ÷ costo).
    set("margin", waiting || calc.marginPct === null ? (waiting ? "—" : null) : calc.marginPct / 100);
    set("final", waiting ? "—" : dollars(calc.finalCents ?? 0));
    // Con costo y valor final en la hoja, la utilidad es una fórmula; si falta alguno, queda el valor.
    set("profit", waiting ? "—" : has("cost") && has("final")
      ? { formula: `${L("final")}${rowNo}-${L("cost")}${rowNo}`, result: dollars(calc.profitCents ?? 0) }
      : dollars(calc.profitCents ?? 0));
    if (waiting) {
      if (COLS.some((c) => c.key === "obs")) {
        const o = row.getCell(COLS.length);
        o.value = "Sin precio referencial: no suma en valor final ni utilidad";
        o.alignment = { wrapText: true, vertical: "top", horizontal: "left" };
      }
      row.font = { italic: true, color: { argb: "FF888888" } };
    }
    if (has("date")) row.getCell(idx("date")).numFmt = "dd/mm/yyyy";
    for (const k of ["date", "desc", "asset"] as Key[]) if (has(k)) row.getCell(idx(k)).alignment = { wrapText: true, vertical: "top", horizontal: "left" };
    for (const [k, fmt] of [["cost", USD], ["margin", "0.0%"], ["final", USD], ["profit", USD]] as [Key, string][]) if (has(k)) row.getCell(idx(k)).numFmt = fmt;
  });

  const last = first + listed.length - 1;
  const t = last + 1;
  const total = ws.getRow(t);
  // Costo: todas las líneas de la hoja (también las que aún no tienen valor final). Valor final, utilidad y margen: solo las que lo tienen.
  const sumCost = listed.reduce((s, x) => s + x.r.line.costCents, 0);
  const sumCountedCost = counted.reduce((s, x) => s + x.r.line.costCents, 0);
  const sumFinal = counted.reduce((s, x) => s + (x.calc.finalCents ?? 0), 0);
  const label = pending.length > 0
    ? `Total · ${listed.length} ${listed.length === 1 ? "línea" : "líneas"} (${pending.length} sin valor final)`
    : `Total · ${listed.length} ${listed.length === 1 ? "línea" : "líneas"}`;
  if (has("desc")) total.getCell(idx("desc")).value = label;
  else if (["n", "delivery", "date", "part", "asset"].includes(COLS[0].key)) total.getCell(1).value = label;
  if (has("cost")) total.getCell(idx("cost")).value = listed.length ? { formula: `SUM(${L("cost")}${first}:${L("cost")}${last})`, result: dollars(sumCost) } : 0;
  if (has("final")) total.getCell(idx("final")).value = counted.length ? { formula: `SUM(${L("final")}${first}:${L("final")}${last})`, result: dollars(sumFinal) } : 0;
  // Utilidad y margen del total solo cuentan las líneas con valor final; si todas lo tienen, siguen siendo fórmulas.
  const allCount = pending.length === 0;
  if (has("profit")) {
    total.getCell(idx("profit")).value = allCount && has("cost") && has("final")
      ? { formula: `${L("final")}${t}-${L("cost")}${t}`, result: dollars(sumFinal - sumCost) }
      : dollars(sumFinal - sumCountedCost);
  }
  if (has("margin")) {
    const result = sumCountedCost > 0 ? (sumFinal - sumCountedCost) / sumCountedCost : 0;
    total.getCell(idx("margin")).value = allCount && has("cost") && has("profit")
      ? { formula: `IF(${L("cost")}${t}>0,${L("profit")}${t}/${L("cost")}${t},0)`, result }
      : result;
  }
  for (let c = 1; c <= COLS.length; c++) {
    const cell = total.getCell(c);
    cell.font = { bold: true };
    cell.border = { top: { style: "medium" } };
  }
  for (const k of ["cost", "final", "profit"] as Key[]) if (has(k)) total.getCell(idx(k)).numFmt = USD;
  if (has("margin")) total.getCell(idx("margin")).numFmt = "0.0%";
  // Filtros de Excel sobre el encabezado (útil en el consolidado, con muchas líneas).
  if (filter && listed.length > 0) ws.autoFilter = { from: { row: headRow, column: 1 }, to: { row: last, column: COLS.length } };

  const notes = [
    "Costo total = lo realmente pagado por lo asignado a la línea, con IVA. Margen aplicado = utilidad ÷ costo total. Utilidad generada = valor final − costo total.",
    "Activo = vehículo o maquinaria con el que se relaciona el producto de la línea (se define en el item de la bodega).",
    omitted > 0 ? `${omitted} ${omitted === 1 ? "línea no se incluye" : "líneas no se incluyen"} en este reporte${omittedWhy(rows.map((r) => r.line))}.` : "",
    pending.length > 0 ? `${pending.length} ${pending.length === 1 ? "línea en gris tiene" : "líneas en gris tienen"} costo pero todavía no valor final (sin precio referencial ni margen ajustado): su costo suma en el costo total, pero no en valor final, utilidad ni margen.` : "",
    // Sin ninguna línea que cuente, la tabla queda vacía: se dice por qué para no parecer un error del archivo.
    counted.length === 0 && rows.length > 0 ? "Ninguna línea tiene costo y valor final calculados todavía. Revisa las líneas en Utilidad: asigna lo que falta y el precio referencial." : "",
    ...extraNotes,
  ].filter(Boolean);
  notes.forEach((text, i) => {
    const r = t + 2 + i;
    if (lastLetter !== "A") ws.mergeCells(`A${r}:${lastLetter}${r}`);
    const c = ws.getCell(`A${r}`);
    c.value = text;
    c.font = { italic: true, color: { argb: "FF666666" } };
    c.alignment = { wrapText: true };
  });
}

function newWorkbook() {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Rapisys";
  wb.created = new Date();
  return wb;
}

// Reporte de entrega de UNA entrega ya revisada.
export async function buildBillingWorkbook({ contract, delivery, lines, columns = ALL_BILLING_COLUMNS }: BillingExcelInput): Promise<Buffer> {
  const wb = newWorkbook();
  addDetailSheet(
    wb,
    "Reporte de entrega",
    "Reporte de entrega — utilidad de la entrega",
    [
      ["Contrato", `${contract.name} (${contract.code})`],
      ["Cliente", contract.client],
      ["Entrega", delivery.code],
      ["Fecha de entrega", delivery.date],
      ["Lista", delivery.list],
      ["Recibe", delivery.receivedBy ?? "—"],
    ],
    lines.map((line) => ({ delivery: delivery.code, dateIso: delivery.dateIso, line })),
    columns,
    delivery.voided ? ["Esta entrega está ANULADA."] : [],
  );
  applyExcelFont(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// Consolidado de TODAS las entregas (sin las anuladas): hoja «Resumen» (una fila por entrega) y hoja «Detalle» (todas las líneas).
export async function buildConsolidatedWorkbook({ contract, deliveries, columns }: ConsolidatedInput): Promise<Buffer> {
  const wb = newWorkbook();
  const sel = columns && columns.length ? columns : ALL_CONSOLIDATED_COLUMNS;

  // --- Resumen ---
  const ws = wb.addWorksheet("Resumen", { views: [{ state: "frozen", ySplit: 6 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [
    { width: 12 }, { width: 16 }, { width: 34 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 18 }, { width: 14 }, { width: 18 }, { width: 18 },
  ];
  ws.mergeCells("A1:J1");
  ws.getCell("A1").value = "Reporte de entregas consolidado — todas las entregas";
  ws.getCell("A1").font = { bold: true, size: 14 };
  ws.getCell("A2").value = "Contrato";
  ws.getCell("A2").font = { bold: true };
  ws.mergeCells("B2:J2");
  ws.getCell("B2").value = `${contract.name} (${contract.code})`;
  ws.getCell("A3").value = "Cliente";
  ws.getCell("A3").font = { bold: true };
  ws.mergeCells("B3:J3");
  ws.getCell("B3").value = contract.client;
  const headers = ["Entrega", "Fecha de entrega", "Lista", "Líneas incluidas", "Sin valor final", "Líneas omitidas", "Costo total (c/IVA)", "Margen aplicado", "Valor final", "Utilidad generada"];
  const head = ws.getRow(6);
  headers.forEach((h, i) => {
    const c = head.getCell(i + 1);
    c.value = h;
    c.font = { bold: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };
    c.alignment = { horizontal: i >= 3 ? "right" : "left", vertical: "middle", wrapText: true };
    c.border = { bottom: { style: "thin" } };
  });
  let sumCost = 0;
  let sumCounted = 0;
  let sumFinal = 0;
  let sumLines = 0;
  let sumPending = 0;
  let sumOmitted = 0;
  deliveries.forEach((d, i) => {
    const s2 = summaryOf(d.lines);
    sumCost += s2.cost; sumCounted += s2.countedCost; sumFinal += s2.final; sumLines += s2.counted; sumPending += s2.pending; sumOmitted += s2.omitted;
    const r = 7 + i;
    const row = ws.getRow(r);
    row.getCell(1).value = d.code;
    row.getCell(2).value = new Date(`${d.dateIso}T00:00:00Z`);
    row.getCell(2).numFmt = "dd/mm/yyyy";
    row.getCell(2).alignment = { horizontal: "left" };
    row.getCell(3).value = d.list;
    row.getCell(4).value = s2.counted;
    row.getCell(5).value = s2.pending;
    row.getCell(6).value = s2.omitted;
    row.getCell(7).value = dollars(s2.cost);
    row.getCell(8).value = s2.countedCost > 0 ? (s2.final - s2.countedCost) / s2.countedCost : 0;
    row.getCell(9).value = dollars(s2.final);
    row.getCell(10).value = dollars(s2.final - s2.countedCost);
    row.getCell(7).numFmt = USD; row.getCell(8).numFmt = "0.0%"; row.getCell(9).numFmt = USD; row.getCell(10).numFmt = USD;
  });
  const lastRow = 6 + deliveries.length;
  const t = lastRow + 1;
  const total = ws.getRow(t);
  total.getCell(1).value = `Total · ${deliveries.length} ${deliveries.length === 1 ? "entrega" : "entregas"}`;
  const sumOf = (col: string, result: number) => (deliveries.length ? { formula: `SUM(${col}7:${col}${lastRow})`, result } : 0);
  total.getCell(4).value = sumOf("D", sumLines);
  total.getCell(5).value = sumOf("E", sumPending);
  total.getCell(6).value = sumOf("F", sumOmitted);
  total.getCell(7).value = sumOf("G", dollars(sumCost));
  total.getCell(8).value = sumCounted > 0 ? (sumFinal - sumCounted) / sumCounted : 0;
  total.getCell(9).value = sumOf("I", dollars(sumFinal));
  total.getCell(10).value = sumOf("J", dollars(sumFinal - sumCounted));
  for (let c = 1; c <= 10; c++) { total.getCell(c).font = { bold: true }; total.getCell(c).border = { top: { style: "medium" } }; }
  total.getCell(7).numFmt = USD; total.getCell(8).numFmt = "0.0%"; total.getCell(9).numFmt = USD; total.getCell(10).numFmt = USD;
  ws.mergeCells(`A${t + 2}:J${t + 2}`);
  ws.getCell(`A${t + 2}`).value = "Solo entregas vigentes (sin anuladas). El costo total suma todo lo asignado a las líneas no omitidas. Valor final, margen y utilidad solo cuentan las líneas incluidas; las «sin valor final» tienen costo pero aún no precio referencial ni margen ajustado en Utilidad. El detalle de líneas está en la hoja «Detalle».";
  ws.getCell(`A${t + 2}`).font = { italic: true, color: { argb: "FF666666" } };
  ws.getCell(`A${t + 2}`).alignment = { wrapText: true };

  // --- Detalle: todas las líneas de todas las entregas ---
  addDetailSheet(
    wb,
    "Detalle",
    "Reporte de entregas consolidado — detalle de líneas",
    [
      ["Contrato", `${contract.name} (${contract.code})`],
      ["Cliente", contract.client],
      ["Entregas", `${deliveries.length}`],
    ],
    deliveries.flatMap((d) => d.lines.map((line) => ({ delivery: d.code, dateIso: d.dateIso, line }))),
    sel,
    [],
    true,
  );
  applyExcelFont(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type ItemsExcelRow = { dateIso: string; delivery: string; description: string; assets: string[]; costCents: number | null };

// Lista de items de todas las entregas (hoja única): fecha, entrega, item, activo y costo con IVA, más el total.
export async function buildItemsWorkbook({ contract, rows }: { contract: { code: string; name: string; client: string }; rows: ItemsExcelRow[] }): Promise<Buffer> {
  const wb = newWorkbook();
  const ws = wb.addWorksheet("Consolidado", { views: [{ state: "frozen", ySplit: 5 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 14 }, { width: 12 }, { width: 50 }, { width: 36 }, { width: 18 }];
  ws.mergeCells("A1:E1");
  ws.getCell("A1").value = "Consolidado de items — todas las entregas";
  ws.getCell("A1").font = { bold: true, size: 14 };
  ws.getCell("A2").value = "Contrato";
  ws.getCell("A2").font = { bold: true };
  ws.mergeCells("B2:E2");
  ws.getCell("B2").value = `${contract.name} (${contract.code})`;
  ws.getCell("A3").value = "Cliente";
  ws.getCell("A3").font = { bold: true };
  ws.mergeCells("B3:E3");
  ws.getCell("B3").value = contract.client;
  const head = ws.getRow(5);
  ["Fecha", "Entrega", "Item", "Activo", "Costo (c/IVA)"].forEach((h, i) => {
    const c = head.getCell(i + 1);
    c.value = h;
    c.font = { bold: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };
    c.alignment = { horizontal: i === 4 ? "right" : "left", vertical: "middle" };
    c.border = { bottom: { style: "thin" } };
  });
  let total = 0;
  rows.forEach((r, i) => {
    const row = ws.getRow(6 + i);
    row.getCell(1).value = new Date(`${r.dateIso}T12:00:00`);
    row.getCell(1).numFmt = "dd/mm/yyyy";
    row.getCell(2).value = r.delivery;
    row.getCell(3).value = r.description;
    row.getCell(4).value = r.assets.join(", ") || "—";
    if (r.costCents !== null) {
      row.getCell(5).value = dollars(r.costCents);
      row.getCell(5).numFmt = USD;
      total += r.costCents;
    } else row.getCell(5).value = "—";
    row.getCell(5).alignment = { horizontal: "right" };
  });
  const end = ws.getRow(6 + rows.length);
  end.getCell(4).value = "Total";
  end.getCell(5).value = dollars(total);
  end.getCell(5).numFmt = USD;
  end.eachCell((c) => { c.font = { bold: true }; c.border = { top: { style: "thin" } }; });
  applyExcelFont(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
