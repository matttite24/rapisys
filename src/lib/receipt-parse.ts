// Datos de un comprobante de transferencia bancaria a partir del texto que lee el OCR. Pensado para los comprobantes de las
// apps de los bancos (monto grande con «$», «El 04 de diciembre de 2026», «N. de comprobante…», «Cuenta origen…», «Motivo…»).
// No inventa: lo que no se encuentra queda sin valor y la persona lo escribe.
export type ReceiptData = {
  amountCents?: number;
  // YYYY-MM-DD
  date?: string;
  reference?: string;
  // Cuenta de origen, solo dígitos.
  accountDigits?: string;
  payee?: string;
  reason?: string;
};

const MONTHS: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};

const fold = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// «1.234,56» o «1,234.50» o «255,49»: el último separador seguido de dos dígitos es el decimal.
function toCents(raw: string): number | undefined {
  const m = raw.match(/^(\d{1,3}(?:[.,]\d{3})*|\d+)[.,](\d{2})$/);
  if (!m) return undefined;
  const whole = m[1].replace(/[.,]/g, "");
  const cents = Number(whole) * 100 + Number(m[2]);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : undefined;
}

const clean = (v: string) => v.replace(/[…]|\.{3}$/g, "").replace(/\s+/g, " ").trim();

// El OCR confunde cifras con letras (O/o→0, l/I/|→1, S→5, B→8): se corrigen dentro de un número.
const digitsOf = (v: string) => v.replace(/[Oo]/g, "0").replace(/[lI|]/g, "1").replace(/S/g, "5").replace(/B/g, "8").replace(/\D/g, "");
const runs = (v: string) =>
  [...v.matchAll(/[\dOolI|SB][\dOolI|SB ]{4,}[\dOolI|SB]/g)].map((m) => digitsOf(m[0])).filter((d) => d.length >= 6 && d.length <= 12);

export function parseReceipt(text: string): ReceiptData {
  const out: ReceiptData = {};
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const all = lines.join("\n");
  const flat = fold(all);

  // Monto: el primero con «$» (o una S/5 que el OCR confunde con él) y dos decimales.
  const money = all.match(/[$S5]\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{2}|\d+[.,]\d{2})(?!\d)/);
  if (money) out.amountCents = toCents(money[1]);

  // Fecha: «04 de diciembre de 2026».
  const d = flat.match(/(\d{1,2})\s+de\s+([a-z]+)\s+(?:de\s+)?(\d{4})/);
  if (d && MONTHS[d[2]]) {
    const day = Number(d[1]);
    if (day >= 1 && day <= 31) out.date = `${d[3]}-${String(MONTHS[d[2]]).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  // Cuenta de origen: dígitos con espacios.
  const origin = flat.match(/cuenta\s+origen\s*[:.]?\s*([\d\s]{6,})/);
  if (origin) {
    const digits = origin[1].replace(/\D/g, "");
    if (digits.length >= 6) out.accountDigits = digits;
  }

  // N.º de comprobante: junto a la palabra (aunque el OCR la cambie) o en el renglón de abajo.
  const at = lines.findIndex((l) => /compro/i.test(fold(l)));
  if (at >= 0) out.reference = runs(lines[at].replace(/^.*?compro\w*/i, ""))[0] ?? runs(lines[at + 1] ?? "")[0];
  // Sin el número junto a la palabra (el OCR a veces lee las etiquetas y los valores en columnas separadas): entre los números sueltos de
  // 6 a 10 cifras, uno de 10 es la cuenta de origen (si no se pudo leer con su etiqueta) y el comprobante es el único que queda.
  if (!out.reference) {
    const nums = [...new Set(lines.filter((l) => !/destino/i.test(fold(l))).flatMap((l) => runs(l)))].filter((n) => n.length <= 10);
    if (!out.accountDigits && nums.length > 1) {
      const acc = nums.find((n) => n.length === 10);
      if (acc) out.accountDigits = acc;
    }
    const loose = nums.filter((n) => n !== out.accountDigits);
    if (loose.length === 1) out.reference = loose[0];
  }

  // Motivo.
  const reasonLine = lines.find((l) => /^motivo\b/i.test(fold(l)));
  if (reasonLine) {
    const r = clean(reasonLine.replace(/^motivo\s*[:\-]?\s*/i, ""));
    if (r) out.reason = r;
  }

  // Destinatario: el renglón «A Nombre…» que va antes de la fecha.
  const dateAt = lines.findIndex((l) => /\d{1,2}\s+de\s+[a-záéíóú]+\s+(?:de\s+)?\d{4}/i.test(l));
  const upTo = dateAt >= 0 ? lines.slice(0, dateAt) : lines.slice(0, 6);
  const payee = [...upTo].reverse().find((l) => /^a\s+\S/i.test(l));
  if (payee) {
    const p = clean(payee.replace(/^a\s+/i, ""));
    if (p.length >= 3) out.payee = p;
  }
  return out;
}

// La cuenta de Bancos que corresponde a la de origen del comprobante, si es una sola. Se busca el número completo y, si no, los últimos 4 dígitos.
export function matchBank(digits: string | undefined, banks: { id: string; label: string }[]): string | undefined {
  if (!digits) return undefined;
  const nums = banks.map((b) => ({ id: b.id, d: b.label.replace(/\D/g, "") }));
  const full = nums.filter((b) => b.d && (b.d.includes(digits) || digits.includes(b.d)));
  if (full.length === 1) return full[0].id;
  const tail = digits.slice(-4);
  const some = nums.filter((b) => b.d.endsWith(tail));
  return some.length === 1 ? some[0].id : undefined;
}
