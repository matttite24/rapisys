import type { ReportDoc } from "@/lib/report-docs";
import type { Cell, TableCol, TableSheet } from "@/lib/table-excel";
import { formatCents } from "@/lib/money";
import { cn } from "@/lib/utils";

const num = new Intl.NumberFormat("es-EC", { maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("es-EC", { maximumFractionDigits: 0 });

// Valor de una celda tal como se lee en el papel: dinero con su signo, porcentajes con un decimal, cantidades sin ceros de más.
export function showCell(v: Cell, fmt: TableCol["fmt"]): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string") return v;
  switch (fmt) {
    case "usd": return formatCents(v);
    case "pct": return `${num.format(Math.round(v * 10) / 10)} %`;
    case "int": return int.format(v);
    case "qty": return num.format(v);
    default: return String(v);
  }
}

const isNumeric = (c: TableCol) => c.fmt !== undefined && c.fmt !== "text";

// Fila de totales: la dada por el reporte o, si no, la suma de las columnas marcadas con `total`.
function totalsOf(s: TableSheet): Cell[] | null {
  if (s.totals) return s.totals;
  if (!s.cols.some((c) => c.total)) return null;
  return s.cols.map((c, i) => (i === 0 ? (s.totalLabel ?? "Total") : c.total ? s.rows.reduce<number>((a, r) => a + (typeof r[i] === "number" ? (r[i] as number) : 0), 0) : null));
}

function SheetTable({ sheet }: { sheet: TableSheet }) {
  const widths = sheet.cols.reduce((a, c) => a + c.width, 0);
  const muted = new Set(sheet.muted ?? []);
  const totals = sheet.rows.length ? totalsOf(sheet) : null;
  return (
    <div className="overflow-x-auto print:overflow-visible">
      {/* Anchos fijos en proporción a los del Excel: en la hoja la tabla cabe al ancho y el texto largo se parte en renglones. */}
      <table className="w-full min-w-[720px] table-fixed border-collapse text-[0.8125rem] print:min-w-0 print:text-[8.5pt]">
        <colgroup>
          {sheet.cols.map((c, i) => <col key={i} style={{ width: `${(c.width / widths) * 100}%` }} />)}
        </colgroup>
        <thead>
          <tr className="border-y-2 border-foreground">
            {sheet.cols.map((c, i) => (
              <th key={i} scope="col" className={cn("px-1.5 py-1.5 align-bottom text-xs font-semibold print:text-[7.5pt]", isNumeric(c) ? "text-right" : "text-left")}>{c.title}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((row, r) => (
            <tr key={r} className={cn("border-b break-inside-avoid", muted.has(r) && "text-muted-foreground italic")}>
              {sheet.cols.map((c, i) => (
                <td key={i} className={cn("px-1.5 py-1 align-top break-words whitespace-pre-line", isNumeric(c) && "num text-right whitespace-nowrap", c.fmt === "text" && "font-mono text-xs print:text-[7.5pt]")}>
                  {showCell(row[i] ?? null, c.fmt)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {totals && (
          <tfoot>
            <tr className="border-t-2 border-foreground font-semibold break-inside-avoid">
              {sheet.cols.map((c, i) => (
                <td key={i} className={cn("px-1.5 py-1.5 align-top", isNumeric(c) && typeof totals[i] === "number" && "num text-right whitespace-nowrap")}>
                  {showCell(totals[i] ?? null, typeof totals[i] === "number" ? c.fmt : undefined)}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

// Documento de un reporte, listo para imprimir o guardar como PDF con el diálogo del navegador. Cada hoja del Excel es una sección;
// desde la segunda, cada una empieza en una página nueva. El encabezado de la tabla se repite en cada página.
export function ReportDocument({ doc, orgName, generatedOn }: { doc: ReportDoc; orgName: string; generatedOn: string }) {
  // Con muchas columnas la hoja va apaisada.
  const landscape = doc.sheets.some((s) => s.cols.length > 6);
  return (
    <>
      <style>{`@page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 10mm; }`}</style>
      <article className={cn("mx-auto bg-background px-6 py-8 text-sm print:max-w-none print:p-0 print:text-[9pt]", landscape ? "max-w-[297mm]" : "max-w-[210mm]")}>
        <header className="flex items-start justify-between gap-6 border-b-2 border-foreground pb-3">
          <div className="min-w-0">
            <p className="caps-md text-muted-foreground">{orgName}</p>
            <h1 className="pt-1 text-xl font-semibold tracking-tight print:text-[14pt]">{doc.title}</h1>
          </div>
          <p className="shrink-0 text-right text-xs text-muted-foreground">Generado el {generatedOn}</p>
        </header>

        {doc.warning && (
          <p role="status" className="mt-4 border-2 border-foreground px-3 py-2 font-semibold">{doc.warning}</p>
        )}

        <dl className="grid grid-cols-2 gap-x-8 gap-y-2 border-b py-3 sm:grid-cols-3">
          {doc.info.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="caps text-muted-foreground">{k}</dt>
              <dd className="break-words">{v}</dd>
            </div>
          ))}
        </dl>

        {doc.sheets.map((s, i) => (
          <section key={s.name} aria-labelledby={`hoja-${i}`} className={cn("mt-6", i > 0 && "print:break-before-page print:mt-0")}>
            <h2 id={`hoja-${i}`} className="mb-2 text-base font-semibold print:text-[11pt]">{s.title}</h2>
            {s.rows.length === 0 ? (
              <p className="border-y py-4 text-muted-foreground italic">{s.empty ?? "Sin datos."}</p>
            ) : (
              <SheetTable sheet={s} />
            )}
            {(s.notes ?? []).length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-muted-foreground break-inside-avoid print:text-[7.5pt]">
                {s.notes!.map((n) => <li key={n}>{n}</li>)}
              </ul>
            )}
          </section>
        ))}
      </article>
    </>
  );
}
