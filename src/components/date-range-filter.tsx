"use client";

import { usePathname, useRouter } from "next/navigation";
import { DatePicker, toIsoDate } from "@/components/date-picker";
import { Button } from "@/components/ui/button";

// Filtro de fechas de un listado: «desde» y «hasta» viajan en la dirección (`?desde=…&hasta=…`) junto a los demás filtros,
// y la página los lee en el servidor. Cambiar el rango vuelve a la página 1.
export function DateRangeFilter({ from, to }: { from: string; to: string }) {
  const router = useRouter();
  const path = usePathname();

  function go(next: { desde?: string; hasta?: string }) {
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    params.delete("page");
    const qs = params.toString();
    router.replace(qs ? `${path}?${qs}` : path, { scroll: false });
  }

  const preset = (monthsAgo: number) => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1);
    const end = monthsAgo === 0 ? now : new Date(now.getFullYear(), now.getMonth() - monthsAgo + 1, 0);
    go({ desde: toIsoDate(start), hasta: toIsoDate(end) });
  };

  const pick = "h-8 rounded-md border border-input bg-background text-sm font-normal shadow-none";
  return (
    <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none]">
      <div className="w-44 shrink-0">
        <DatePicker name="desde" className={pick} placeholder="Desde" value={from} onChange={(d) => go({ desde: d })} />
      </div>
      <span className="shrink-0 text-sm text-muted-foreground" aria-hidden="true">–</span>
      <div className="w-44 shrink-0">
        <DatePicker name="hasta" className={pick} placeholder="Hasta" value={to} onChange={(d) => go({ hasta: d })} />
      </div>
      <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
      <Button type="button" variant="ghost" size="sm" className="shrink-0" onClick={() => preset(0)}>Este mes</Button>
      <Button type="button" variant="ghost" size="sm" className="shrink-0" onClick={() => preset(1)}>Mes anterior</Button>
      {(from || to) && (
        <Button type="button" variant="ghost" size="sm" className="shrink-0 text-muted-foreground" onClick={() => go({ desde: "", hasta: "" })}>
          Quitar fechas
        </Button>
      )}
    </div>
  );
}
