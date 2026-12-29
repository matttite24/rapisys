// PDF de un reporte, armado en el servidor con pdfmake a partir del mismo documento (ReportDoc) que alimentan el Excel y la página de
// impresión: lo que dice el PDF es lo que dice el Excel. Sin navegador ni Chromium: pdfmake dibuja el archivo directamente.
import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import * as pdfmakeNs from "pdfmake";
import type { Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import type { ReportDoc } from "@/lib/report-docs";
import { isNumericCol, showCell } from "@/lib/report-cells";
import type { Cell, TableCol, TableSheet } from "@/lib/table-excel";

// pdfmake publica una instancia (CommonJS): según cómo se cargue, llega directa o bajo `default`.
const pdfmake = ((pdfmakeNs as unknown as { default?: typeof pdfmakeNs }).default ?? pdfmakeNs) as typeof pdfmakeNs;

// Roboto (licencia Apache) cubre acentos, ñ y signos, y se incrusta solo con las letras usadas. Va copiada en assets/fonts/Roboto (no
// se lee de node_modules: en Vercel, con pnpm, esa carpeta no existe dentro de la función). Se lee al generar el primer PDF (no al
// cargar el módulo: si falta, el error queda en la ruta y no tumba el servidor) y se entrega a pdfmake como bytes.
const FONT_FILES = {
  normal: "Roboto-Regular.ttf",
  bold: "Roboto-Medium.ttf",
  italics: "Roboto-Italic.ttf",
  bolditalics: "Roboto-MediumItalic.ttf",
} as const;

let ready: Promise<void> | null = null;

async function loadFonts(): Promise<void> {
  try {
    const entries = await Promise.all(
      Object.entries(FONT_FILES).map(
        async ([style, file]) => [style, await readFile(path.join(process.cwd(), "assets/fonts/Roboto", file))] as const,
      ),
    );
    pdfmake.setFonts({ Roboto: Object.fromEntries(entries) as unknown as Record<keyof typeof FONT_FILES, string> });
  } catch (e) {
    throw new Error(`No se encontraron las fuentes del PDF: ${String(e)}`);
  }
  // El documento solo lleva texto nuestro: nada de imágenes ni archivos externos.
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy(() => false);
}

function ensureFonts(): Promise<void> {
  ready ??= loadFonts().catch((e) => {
    ready = null; // que el siguiente intento vuelva a buscarlas
    throw e;
  });
  return ready;
}

const INK = "#111111";
const MUTED = "#777777";
const RULE = "#BBBBBB";
const HEAD_FILL = "#EDEDED";
const PAD = 3;

const isNumeric = isNumericCol;

// Fila de totales: la dada por el reporte o la suma de las columnas marcadas con `total` (igual que el Excel y la página).
function totalsOf(s: TableSheet): Cell[] | null {
  if (s.totals) return s.totals;
  if (!s.cols.some((c) => c.total)) return null;
  return s.cols.map((c, i) => (i === 0 ? (s.totalLabel ?? "Total") : c.total ? s.rows.reduce<number>((a, r) => a + (typeof r[i] === "number" ? (r[i] as number) : 0), 0) : null));
}

// Anchos en puntos, en proporción a los del Excel, para que la tabla ocupe exactamente el ancho útil de la página.
function widthsOf(cols: TableCol[], usable: number): number[] {
  const total = cols.reduce((a, c) => a + c.width, 0) || 1;
  // Sin rayas verticales: el ancho útil menos el relleno de cada celda.
  const content = usable - cols.length * PAD * 2;
  return cols.map((c) => Math.max(18, (c.width / total) * content));
}

function sheetTable(s: TableSheet, usable: number): Content {
  const muted = new Set(s.muted ?? []);
  const strong = new Set(s.strong ?? []);
  const totals = totalsOf(s);
  const head: TableCell[] = s.cols.map((c) => ({ text: c.title, bold: true, fontSize: 7.5, fillColor: HEAD_FILL, alignment: isNumeric(c) ? "right" : "left" }));
  const body: TableCell[][] = s.rows.map((row, r) =>
    s.cols.map((c, i) => ({
      text: showCell(row[i] ?? null, c.fmt),
      alignment: isNumeric(c) ? "right" : "left",
      ...(c.fmt === "text" ? { fontSize: 7.5 } : {}),
      ...(muted.has(r) ? { italics: true, color: MUTED } : {}),
      ...(strong.has(r) ? { bold: true, fillColor: HEAD_FILL } : {}),
    })),
  );
  const foot: TableCell[][] = totals
    ? [s.cols.map((c, i) => ({ text: showCell(totals[i] ?? null, typeof totals[i] === "number" ? c.fmt : undefined), bold: true, alignment: isNumeric(c) && typeof totals[i] === "number" ? "right" : "left" }))]
    : [];
  const last = 1 + body.length + foot.length;
  return {
    table: { headerRows: 1, dontBreakRows: true, widths: widthsOf(s.cols, usable), body: [head, ...body, ...foot] },
    layout: {
      // Raya gruesa arriba y abajo del encabezado y antes de los totales; rayas finas entre filas; sin rayas verticales.
      hLineWidth: (i) => (i === 0 || i === 1 || i === last || (totals && i === last - 1) ? 1 : 0.4),
      hLineColor: (i) => (i === 0 || i === 1 || i === last || (totals && i === last - 1) ? INK : RULE),
      vLineWidth: () => 0,
      paddingLeft: () => PAD,
      paddingRight: () => PAD,
      paddingTop: () => 2.5,
      paddingBottom: () => 2.5,
    },
  };
}

export function reportDefinition(doc: ReportDoc, orgName: string, generatedOn: string): TDocumentDefinitions {
  // Con muchas columnas la hoja va apaisada, igual que la página de impresión.
  const landscape = doc.sheets.some((s) => s.cols.length > 6);
  const margins: [number, number, number, number] = [28, 28, 28, 34];
  const usable = (landscape ? 841.89 : 595.28) - margins[0] - margins[2];

  const infoRows: TableCell[][] = doc.info.map(([k, v]): TableCell[] => [
    { text: k.toUpperCase(), fontSize: 6.5, color: MUTED, bold: true, margin: [0, 1.5, 0, 0] as [number, number, number, number] },
    { text: v },
  ]);

  const content: Content[] = [
    {
      columns: [
        { stack: [{ text: orgName.toUpperCase(), fontSize: 7, color: MUTED, bold: true }, { text: doc.title, fontSize: 15, bold: true, margin: [0, 2, 0, 0] }] },
        { text: `Generado el ${generatedOn}`, width: "auto", fontSize: 7.5, color: MUTED, alignment: "right" },
      ],
    },
    { canvas: [{ type: "line", x1: 0, y1: 0, x2: usable, y2: 0, lineWidth: 1.2, lineColor: INK }], margin: [0, 6, 0, 6] },
  ];
  if (doc.warning) {
    content.push({ table: { widths: ["*"], body: [[{ text: doc.warning, bold: true, margin: [4, 3, 4, 3] }]] }, layout: { hLineWidth: () => 1.2, vLineWidth: () => 1.2 }, margin: [0, 0, 0, 6] });
  }
  if (infoRows.length) {
    content.push({ table: { widths: [70, "*"], body: infoRows }, layout: "noBorders", margin: [0, 0, 0, 4] });
  }

  doc.sheets.forEach((s, i) => {
    content.push({ text: s.title, fontSize: 11, bold: true, margin: [0, i === 0 ? 8 : 0, 0, 5], ...(i > 0 ? { pageBreak: "before" as const } : {}) });
    content.push(s.rows.length === 0 ? { text: s.empty ?? "Sin datos.", italics: true, color: MUTED, margin: [0, 4, 0, 4] } : sheetTable(s, usable));
    if (s.notes?.length) content.push({ stack: s.notes.map((n) => ({ text: n, margin: [0, 0, 0, 1.5] })), fontSize: 7, color: MUTED, margin: [0, 6, 0, 0], unbreakable: true });
  });

  return {
    pageSize: "A4",
    pageOrientation: landscape ? "landscape" : "portrait",
    pageMargins: margins,
    info: { title: doc.title, author: orgName || "Rapisys", creator: "Rapisys" },
    defaultStyle: { font: "Roboto", fontSize: 8, color: INK, lineHeight: 1.15 },
    footer: (page, pages) => ({
      margin: [margins[0], 10, margins[2], 0],
      fontSize: 7,
      color: MUTED,
      columns: [{ text: `${doc.title}${orgName ? ` · ${orgName}` : ""}` }, { text: `Página ${page} de ${pages}`, alignment: "right", width: "auto" }],
    }),
    content,
  };
}

export async function buildReportPdf(doc: ReportDoc, orgName: string, generatedOn: string): Promise<Buffer> {
  await ensureFonts();
  return pdfmake.createPdf(reportDefinition(doc, orgName, generatedOn)).getBuffer();
}
