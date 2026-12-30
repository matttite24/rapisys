// Rango de fechas con el que abre la lista de movimientos de una cuenta. Con los años una cuenta junta miles de movimientos: abrir
// siempre el historial completo sería lento y poco útil. Por defecto se ve el mes en curso (lo que se concilia contra el estado de
// cuenta mensual del banco); lo pendiente de conciliar se ve sin límite de fechas para que nada quede olvidado en un mes viejo.
const iso = (d: Date) => d.toISOString().slice(0, 10);

// Mes completo de la fecha dada (AAAA-MM-DD), `monthsAgo` meses atrás: del día 1 al último día.
export function monthRange(today: string, monthsAgo = 0): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number);
  return { from: iso(new Date(Date.UTC(y, m - 1 - monthsAgo, 1))), to: iso(new Date(Date.UTC(y, m - monthsAgo, 0))) };
}

export type RangeInput = {
  desde: string; // ya validadas (vacías si no vienen o no son fechas)
  hasta: string;
  // «todo»: la persona pidió quitar las fechas (no es lo mismo que no haber elegido nada).
  rango: string;
  state: "" | "pending" | "done" | "unlinked" | "cheques";
  today: string;
};

// Qué fechas se aplican: las elegidas; si no hay y no pidió «todo», el mes en curso (salvo en «Sin conciliar» y «Sin vincular», que no tienen límite).
export function resolveRange(i: RangeInput): { from: string; to: string; defaulted: boolean } {
  if (i.desde || i.hasta) return { from: i.desde, to: i.hasta, defaulted: false };
  if (i.rango === "todo" || i.state === "pending" || i.state === "unlinked" || i.state === "cheques") return { from: "", to: "", defaulted: false };
  return { ...monthRange(i.today), defaulted: true };
}
