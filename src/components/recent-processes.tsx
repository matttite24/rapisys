import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";
import { StatusChip } from "@/components/status-chip";
import { loadRecentProcesses } from "@/lib/home-data";

// Procesos con movimiento reciente, para retomar donde se quedó. Cada fila abre el proceso.
export async function RecentProcesses({ org }: { org: string }) {
  const rows = await loadRecentProcesses(org);
  if (!rows.length) {
    return (
      <p className="mx-auto max-w-xl px-4 text-center text-sm text-muted-foreground">
        Todavía no hay procesos. Crea el primero desde Procesos.
      </p>
    );
  }
  return (
    <section aria-label="Procesos recientes" className="mx-auto flex w-full max-w-2xl flex-col gap-1 px-4">
      <div className="flex items-baseline justify-between px-3 pb-1">
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Recientes</h2>
        <Link href={`/${org}/contratos`} className="text-xs text-muted-foreground transition-colors hover:text-foreground">Ver todos</Link>
      </div>
      {/* Filas planas sobre el fondo, sin caja ni borde: así no se parecen al campo de búsqueda; solo se marcan al pasar el cursor. */}
      <ul className="flex flex-col gap-0.5">
        {rows.map((p) => (
          <li key={p.id}>
            <Link href={`/${org}/contratos/${p.id}`} className="flex items-center gap-4 rounded-lg px-3 py-2.5 outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-baseline gap-2">
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{p.code}</span>
                  <span className="truncate text-sm font-medium">{p.name}</span>
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {[p.client, p.last].filter(Boolean).join(" · ")}
                </span>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <StatusChip status={p.status} kind={p.kind} />
                <span className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(p.at), { addSuffix: true, locale: es })}</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
