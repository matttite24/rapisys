// Datos del reporte de cobro (una entrega revisada, el consolidado de todas y el de ítems) y sus cálculos por línea. El documento se
// arma en report-docs y de él salen el Excel, el PDF y la impresión con el motor único (report-export): aquí no se dibuja nada.
import { billingRow } from "@/lib/billing";
import type { BillingColumnKey } from "@/lib/billing-columns";

export type BillingExcelLine = {
  description: string;
  part_number: string | null;
  quantity: number;
  unit: string;
  referenceCents: number | null;
  costCents: number;
  sources: number;
  unknown: number;
  suppliers?: string;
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

export type ItemsExcelRow = { dateIso: string; delivery: string; description: string; assets: string[]; costCents: number | null };
