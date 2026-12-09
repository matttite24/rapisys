"use client";

import { usePathname, useRouter } from "next/navigation";
import { DatePicker, toIsoDate } from "@/components/date-picker";
import { useNavRun } from "@/components/filter-pending";
import { Button } from "@/components/ui/button";

// Filtro de fechas de un listado: «desde» y «hasta» viajan en la dirección (`?desde=…&hasta=…`) junto a los demás filtros,
// y la página los lee en el servidor. Cambiar el rango vuelve a la página 1.
export function DateRangeFilter({ from, to }: { from: string; to: string }) {
  const router = useRouter();
  const path = usePathname();
  const run = useNavRun();

  function go(next: { desde?: string; hasta?: string; rango?: string }) {
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    // Con fechas elegidas ya no hace falta «todo»; al quitarlas, `rango=todo` recuerda que la persona quiere ver todo el historial
    // (sin él, la pantalla vuelve a abrir el mes en curso).
    if (next.desde || next.hasta) params.delete("rango");
    params.delete("page");
    const qs = params.toString();
    run(() => router.replace(qs ? `${path}?${qs}` : path, { scroll: false }));
  }

  // Rango de cada atajo: el mes completo (también el actual, para no dejar fuera lo fechado más adelante) o el año en curso.
  const range = (months: number | "year") => {
    const now = new Date();
    if (months === "year") return { desde: toIsoDate(new Date(now.getFullYear(), 0, 1)), hasta: toIsoDate(new Date(now.getFullYear(), 11, 31)) };
    return {
      desde: toIsoDate(new Date(now.getFullYear(), now.getMonth() - months, 1)),
      hasta: toIsoDate(new Date(now.getFullYear(), now.getMonth() - months + 1, 0)),
    };
  };
  const PRESETS: { label: string; months: number | "year" }[] = [
    { label: "Este mes", months: 0 },
    { label: "Mes anterior", months: 1 },
    { label: "Este año", months: "year" },
  ];

  const pick = "h-8 rounded-md border border-input bg-background text-sm font-normal shadow-none";
  return (
    <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none]">
      {PRESETS.map((p) => {
        const r = range(p.months);
        const on = from === r.desde && to === r.hasta;
        return (
          <Button
            key={p.months}
            type="button"
            variant={on ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={on}
            className={on ? "shrink-0 font-semibold" : "shrink-0"}
            onClick={() => go(r)}
          >
            {p.label}
          </Button>
        );
      })}
      <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
      <div className="w-44 shrink-0">
        <DatePicker name="desde" className={pick} placeholder="Desde" value={from} onChange={(d) => go({ desde: d })} />
      </div>
      <span className="shrink-0 text-sm text-muted-foreground" aria-hidden="true">–</span>
      <div className="w-44 shrink-0">
        <DatePicker name="hasta" className={pick} placeholder="Hasta" value={to} onChange={(d) => go({ hasta: d })} />
      </div>
      {(from || to) && (
        <Button type="button" variant="ghost" size="sm" className="shrink-0 text-muted-foreground" onClick={() => go({ desde: "", hasta: "", rango: "todo" })}>
          Quitar fechas
        </Button>
      )}
    </div>
  );
}
