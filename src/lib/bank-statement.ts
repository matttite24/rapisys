// Estado de cuenta del banco → líneas para importar y conciliar. Solo lógica pura (sin red ni DOM): la lectura del archivo está en
// bank-statement-file.ts. Formato probado: el «Estado de cuenta» que exporta Banco Pichincha (tabla HTML con extensión .xls), con
// un encabezado de datos de la cuenta y luego FECHA | OFIC. | N.DOC. | DESCRIPCION | DEBITO | CREDITO | SALDO.
import type { EntryDirection } from "@/lib/bank-entries";

export type StatementLine = {
  // Posición en el archivo (para mostrarla y para distinguir líneas iguales).
  index: number;
  date: string; // AAAA-MM-DD
  office: string;
  doc: string;
  description: string;
  direction: EntryDirection;
  amount_cents: number;
  balance_cents: number | null;
};

export type Statement = {
  account: string;
  cutDate: string;
  openingCents: number | null;
  closingCents: number | null;
  lines: StatementLine[];
  // Saldo anterior + créditos − débitos = saldo actual (null si el archivo no trae los saldos).
  balanced: boolean | null;
  error?: string;
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const iso = (y: number, m: number, d: number): string | null => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};

// Fecha del estado: «06-11-2026», «06/11/2026», «2026-11-06» o «12-oct.» (sin año: el del corte; si el mes es posterior al del
// corte, es del año anterior, como un estado de enero con movimientos de diciembre).
export function parseStatementDate(raw: string, cut?: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (m) return iso(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[-/ .]+([a-záéíóú]{3,})\.?(?:[-/ .]+(\d{2,4}))?$/i.exec(s);
  if (m) {
    const month = MONTHS.indexOf(norm(m[2]).slice(0, 3)) + 1;
    if (!month) return null;
    let year = m[3] ? Number(m[3]) : NaN;
    if (year < 100) year += 2000;
    if (Number.isNaN(year)) {
      const cutY = cut ? Number(cut.slice(0, 4)) : new Date().getUTCFullYear();
      const cutM = cut ? Number(cut.slice(5, 7)) : 12;
      year = month > cutM ? cutY - 1 : cutY;
    }
    return iso(year, month, Number(m[1]));
  }
  return null;
}

// «1338.99», «1.338,99», «1,338.99», «$ 10.50» → centavos. null si no es un monto.
export function parseAmount(raw: string): number | null {
  const s = raw.replace(/[\s$]/g, "");
  if (!/^-?[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const neg = s.startsWith("-");
  const body = s.replace("-", "");
  const lastDot = body.lastIndexOf(".");
  const lastComma = body.lastIndexOf(",");
  const dec = Math.max(lastDot, lastComma);
  let digits: string;
  let frac = "";
  if (dec >= 0 && body.length - dec - 1 <= 2 && body.length - dec - 1 > 0) {
    digits = body.slice(0, dec).replace(/[.,]/g, "");
    frac = body.slice(dec + 1);
  } else {
    digits = body.replace(/[.,]/g, "");
  }
  const cents = Number(digits || "0") * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return neg ? -cents : cents;
}

const findCol = (header: string[], ...names: RegExp[]) => header.findIndex((h) => names.some((re) => re.test(norm(h))));

// Valor que sigue a una etiqueta del encabezado («Cuenta:» → número de cuenta).
function after(rows: string[][], label: RegExp): string {
  for (const row of rows) {
    const i = row.findIndex((c) => label.test(norm(c)));
    if (i >= 0) {
      const v = row.slice(i + 1).find((c) => c.trim() !== "");
      if (v) return v.trim();
    }
  }
  return "";
}

export function parseStatement(grid: string[][]): Statement {
  const empty: Statement = { account: "", cutDate: "", openingCents: null, closingCents: null, lines: [], balanced: null };
  const rows = grid.map((r) => r.map((c) => c.replace(/\s+/g, " ").trim()));
  const h = rows.findIndex((r) => {
    const n = r.map(norm);
    return n.includes("fecha") && n.some((c) => c.startsWith("descripcion") || c === "detalle") && n.some((c) => /^(debito|debitos|credito|creditos|monto|valor)$/.test(c));
  });
  if (h < 0) return { ...empty, error: "No encontré la tabla de movimientos (columnas Fecha, Descripción, Débito y Crédito). ¿Es el estado de cuenta del banco?" };

  const head = rows.slice(0, h);
  const account = after(head, /^cuenta$/);
  const cutRaw = after(head, /^fecha este corte$/);
  const cutDate = parseStatementDate(cutRaw) ?? "";
  const opening = after(head, /^saldo anterior$/);
  const closing = after(head, /^saldo actual$/);

  const header = rows[h];
  const cDate = findCol(header, /^fecha$/);
  const cOffice = findCol(header, /^ofic/);
  const cDoc = findCol(header, /^n doc$/, /^ndoc$/, /^documento$/, /^n documento$/, /^referencia$/);
  const cDesc = findCol(header, /^descripcion/, /^detalle$/);
  const cDebit = findCol(header, /^debitos?$/);
  const cCredit = findCol(header, /^creditos?$/);
  const cAmount = findCol(header, /^(monto|valor)$/);
  const cBalance = findCol(header, /^saldo$/);

  const lines: StatementLine[] = [];
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.some(Boolean)) continue;
    const date = parseStatementDate(r[cDate] ?? "", cutDate || undefined);
    let debit = cDebit >= 0 ? parseAmount(r[cDebit] ?? "") : null;
    let credit = cCredit >= 0 ? parseAmount(r[cCredit] ?? "") : null;
    if (cAmount >= 0 && debit === null && credit === null) {
      const v = parseAmount(r[cAmount] ?? "");
      if (v !== null && v < 0) debit = -v;
      else if (v !== null) credit = v;
    }
    const out = debit ?? 0;
    const inn = credit ?? 0;
    // Filas de totales o de texto suelto después de la tabla no son movimientos.
    if (!date || (out === 0 && inn === 0)) continue;
    // Un mismo renglón con débito y crédito a la vez no es un movimiento válido de este formato.
    if (out > 0 && inn > 0) return { ...empty, error: `La fila ${i + 1} trae débito y crédito a la vez. No puedo leerla con seguridad.` };
    lines.push({
      index: lines.length + 1,
      date,
      office: cOffice >= 0 ? (r[cOffice] ?? "") : "",
      doc: cDoc >= 0 ? (r[cDoc] ?? "") : "",
      description: (cDesc >= 0 ? (r[cDesc] ?? "") : "").trim(),
      direction: inn > 0 ? "in" : "out",
      amount_cents: inn > 0 ? inn : out,
      balance_cents: cBalance >= 0 ? parseAmount(r[cBalance] ?? "") : null,
    });
  }
  if (lines.length === 0) return { ...empty, account, cutDate, error: "El archivo no trae movimientos." };

  const openingCents = opening ? parseAmount(opening) : null;
  const closingCents = closing ? parseAmount(closing) : null;
  const net = lines.reduce((s, l) => s + (l.direction === "in" ? l.amount_cents : -l.amount_cents), 0);
  const balanced = openingCents !== null && closingCents !== null ? openingCents + net === closingCents : null;
  return { account, cutDate, openingCents, closingCents, lines, balanced };
}

// ¿El número de cuenta del archivo es el de la cuenta elegida? Compara solo los dígitos.
export function sameAccount(fileAccount: string, accountNumber: string): boolean | null {
  const a = fileAccount.replace(/\D/g, "");
  const b = accountNumber.replace(/\D/g, "");
  if (!a || !b) return null;
  return a === b || a.endsWith(b) || b.endsWith(a);
}

// Lo que el sistema ya tiene en la cuenta (de bank_account_ledger_range).
export type LedgerRow = { kind: string; id: string; on_date: string; concept: string; reference: string; reconciled_at: string | null; delta_cents: number };
export type LineMatch = { kind: string; id: string; on_date: string; concept: string; reconciled: boolean };

// Días de diferencia que se toleran entre la fecha del banco y la del sistema (el pago se registra un día antes o después).
export const MATCH_DAYS = 3;

// Empareja cada línea del banco con un movimiento del sistema del mismo monto y sentido, y fecha cercana. Cada movimiento del
// sistema se usa una sola vez (dos transferencias iguales el mismo día son dos líneas distintas). Primero se emparejan las que
// tienen el mismo número de documento y la misma fecha; luego por cercanía de fecha, en orden. Devuelve un arreglo paralelo a `lines`.
export function matchLines(lines: StatementLine[], ledger: LedgerRow[]): (LineMatch | null)[] {
  const used = new Set<string>();
  const result: (LineMatch | null)[] = lines.map(() => null);
  const dayDiff = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
  const take = (li: number, row: LedgerRow) => {
    used.add(`${row.kind}:${row.id}`);
    result[li] = { kind: row.kind, id: row.id, on_date: row.on_date, concept: row.concept, reconciled: !!row.reconciled_at };
  };
  const candidates = (l: StatementLine) => {
    const delta = l.direction === "in" ? l.amount_cents : -l.amount_cents;
    return ledger.filter((r) => Number(r.delta_cents) === delta && !used.has(`${r.kind}:${r.id}`) && dayDiff(r.on_date, l.date) <= MATCH_DAYS);
  };
  // 1) Mismo documento y misma fecha (es lo que dejó una importación anterior).
  lines.forEach((l, li) => {
    if (!l.doc) return;
    const hit = candidates(l).find((r) => r.reference === l.doc && r.on_date === l.date);
    if (hit) take(li, hit);
  });
  // 2) El más cercano en fecha (a igual distancia, el primero registrado).
  lines.forEach((l, li) => {
    if (result[li]) return;
    const hit = candidates(l).sort((a, b) => dayDiff(a.on_date, l.date) - dayDiff(b.on_date, l.date))[0];
    if (hit) take(li, hit);
  });
  return result;
}

// Rango de fechas del ledger que hay que pedir para emparejar (con la tolerancia de días).
export function ledgerRange(lines: StatementLine[]): { from: string; to: string } | null {
  if (lines.length === 0) return null;
  const dates = lines.map((l) => l.date).sort();
  const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  return { from: shift(dates[0], -MATCH_DAYS), to: shift(dates[dates.length - 1], MATCH_DAYS) };
}
