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
