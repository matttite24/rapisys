// Meses para el selector rápido de los reportes: «2026-12» → del 01 al 31 de diciembre de 2026.
const NAMES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export type MonthOption = { value: string; label: string; from: string; to: string };

const pad = (n: number) => String(n).padStart(2, "0");

export function monthOption(year: number, month0: number): MonthOption {
  const last = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  const ym = `${year}-${pad(month0 + 1)}`;
  return { value: ym, label: `${NAMES[month0][0].toUpperCase()}${NAMES[month0].slice(1)} ${year}`, from: `${ym}-01`, to: `${ym}-${pad(last)}` };
}

// Los últimos `count` meses, del actual hacia atrás (today = aaaa-mm-dd).
export function recentMonths(today: string, count = 24): MonthOption[] {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return monthOption(d.getUTCFullYear(), d.getUTCMonth());
  });
}

// Período de una factura de compra: el mes (aaaa-mm) al que se carga en los reportes.
export const monthOf = (iso: string) => iso.slice(0, 7);
export function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return monthOption(y, m - 1).label;
}
export function addMonths(ym: string, by: number): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}
// Meses que se pueden elegir para una factura: del siguiente al de su fecha hasta seis atrás, más el que ya tenga.
export function periodOptions(date: string, current = ""): string[] {
  const own = monthOf(date);
  const near = Array.from({ length: 8 }, (_, i) => addMonths(own, 1 - i));
  return [...new Set([...near, ...(current ? [current] : [])])].sort().reverse();
}
// Emitida en los primeros días del mes: puede ser lo comprado el mes anterior.
export const suggestsPrevious = (date: string) => Number(date.slice(8, 10)) <= 5;
