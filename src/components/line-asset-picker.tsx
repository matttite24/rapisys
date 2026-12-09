"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Cancel01Icon, Car01Icon, Search01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { claimRightPanel, setRightPanelOpen, useOnRightPanelClaimed, useRightPanelOpen } from "@/components/use-side-panel";
import { searchAssets, type AssetResult } from "@/lib/contract-list-actions";
import { setLineAssets } from "@/lib/supply-actions";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { cn } from "@/lib/utils";

export type LineAsset = { id: string; name: string };

// Activos de una línea del proceso (uno por unidad, hasta su cantidad): la celda muestra los asignados y, al tocarla, abre una columna fija a la derecha (como la de
// asignar productos, que empuja la interfaz) con el buscador del catálogo para cambiarlo o quitarlo. Mide lo mismo que esa
// columna: si está abierta, la cubre sin mover nada. Sin permiso (proceso cerrado) solo se ve el nombre.
export function LineAssetPicker({
  org,
  contractId,
  lineId,
  line,
  description,
  assets,
  quantity,
  canAct,
}: {
  org: string;
  contractId: string;
  lineId: string;
  // «línea 3», para los lectores de pantalla.
  line: string;
  // Nombre de la línea, para el encabezado de la barra lateral.
  description: string;
  assets: LineAsset[];
  // Cantidad de la línea: cuántos activos admite (uno por unidad).
  quantity: number;
  canAct: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pending, start] = useTransition();
  // El nombre elegido se ve al instante; el servidor confirma y refresca.
  const [local, setLocal] = useState<LineAsset[] | undefined>(undefined);
  const current = local === undefined ? assets : local;
  const max = Math.max(1, Math.floor(quantity));
  const full = current.length >= max;
  const latest = useRef(current);
  latest.current = current;
  const { results, loading, error, run, clear } = useDebouncedSearch((text: string) => searchAssets(org, text));
  // La columna entra y sale animando su ancho: `mounted` la mantiene en pantalla mientras sale y `shown` la abre un instante después.
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState(false);
  // Si otra columna lateral ya estaba abierta al abrir esta, al cerrarla se deja como estaba.
  const rightOpen = useRightPanelOpen();
  const wasOpen = useRef(false);

  // Si se abre la columna de Abastecimiento, esta se cierra y le deja el espacio como lo puso ella.
  useOnRightPanelClaimed("asset", () => {
    if (!open) return;
    wasOpen.current = true;
    onOpenChange(false);
  });

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      // La de Abastecimiento, si estaba abierta, se cierra al avisar: la columna queda como libre para esta.
      claimRightPanel("asset");
      wasOpen.current = false;
      setMounted(true);
      run("", 0);
    } else {
      setQ("");
      clear();
    }
  }

  // Abre y cierra con animación, y empuja la interfaz el mismo ancho que la columna de asignar.
  useEffect(() => {
    if (!mounted) return;
    const root = document.documentElement;
    if (open) {
      setRightPanelOpen(true);
      root.style.setProperty("--assign-w", "32rem");
      const id = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(id);
    }
    if (!wasOpen.current) root.style.setProperty("--assign-w", "0rem");
    const t = setTimeout(() => {
      setMounted(false);
      setShown(false);
      if (!wasOpen.current) setRightPanelOpen(false);
    }, 200);
    return () => clearTimeout(t);
  }, [open, mounted, rightOpen]);

  // Esc cierra esta columna y no llega a la de asignar (que también lo escucha).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onOpenChange(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Agrega o quita un activo de la línea; la columna sigue abierta para elegir el siguiente.
  function save(next: LineAsset[]) {
    const prev = latest.current;
    latest.current = next;
    setLocal(next);
    start(async () => {
      const res = await setLineAssets(org, contractId, lineId, next.map((a) => a.id));
      if (res?.error) {
        latest.current = prev;
        setLocal(prev);
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }
  function toggle(a: AssetResult) {
    const cur = latest.current;
    if (cur.some((x) => x.id === a.id)) return save(cur.filter((x) => x.id !== a.id));
    if (cur.length >= max) return toast.error(max === 1 ? "La línea es de una unidad: quita el activo para poner otro." : `La línea es de ${max} unidades: ya tiene ${max} activos.`);
    save([...cur, { id: a.id, name: a.name }]);
  }

  const names = current.map((a) => a.name);
  const label = names.length ? (
    <span className="flex flex-col break-words">
      {names.map((n, i) => (
        <span key={i}>{n}</span>
      ))}
      {canAct && max > 1 && !full && <span className="text-xs text-muted-foreground/70">+ Agregar ({current.length}/{max})</span>}
    </span>
  ) : (
    <span className="text-muted-foreground/60">{canAct ? "Asignar" : "—"}</span>
  );
  if (!canAct) return <span className="text-sm">{label}</span>;

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(true);
        }}
        aria-haspopup="dialog"
        aria-label={names.length ? `Activos de la ${line}: ${names.join(", ")}. Cambiar` : `Asignar activo a la ${line}`}
        className={cn(
          "min-h-7 max-w-full rounded-md px-1.5 py-0.5 text-left text-sm transition-colors hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          pending && "opacity-60",
        )}
      >
        {label}
      </button>
      {mounted &&
        createPortal(
          <aside
            aria-label="Activo de la línea"
            style={{ "--panel-w": shown && open ? "32rem" : "0rem" } as React.CSSProperties}
            // Lo que pasa aquí no debe llegar a la fila de la tabla (tocarla abre el panel de la línea).
            onClick={(e) => e.stopPropagation()}
            className="max-lg:fixed max-lg:inset-0 max-lg:z-50 max-lg:animate-in max-lg:fade-in-0 lg:fixed lg:top-0 lg:right-0 lg:bottom-0 lg:z-40 lg:flex lg:w-(--panel-w) lg:overflow-hidden lg:transition-[width] lg:duration-200 lg:ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:lg:transition-none"
          >
            <div className="flex h-full min-h-0 w-full flex-col gap-2 max-lg:bg-layer-2 max-lg:p-3 lg:ml-auto lg:w-[32rem] lg:shrink-0 lg:gap-0 lg:pr-3 lg:pb-3">
              {/* Encabezado suelto sobre el lienzo; el resto va en una sola tarjeta, como la de la página. */}
              <div className="flex h-10 shrink-0 items-center justify-between gap-3 pl-1 lg:h-13 lg:pt-2.5 lg:pb-1.5">
                <span className="flex items-center gap-2 text-base font-semibold">
                  <HugeiconsIcon icon={Car01Icon} className="size-5" aria-hidden />
                  {max > 1 ? "Activos de la línea" : "Activo de la línea"}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  aria-label="Cerrar"
                  className="grid size-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
                </button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
              <p className="line-clamp-2 shrink-0 border-b px-4 py-3 text-sm text-muted-foreground">{description}</p>
              {max > 1 && (
                <div className="shrink-0 border-b px-4 py-3 text-sm">
                  <p className="text-xs text-muted-foreground">
                    {current.length} de {max} unidades con activo{full ? " · completo" : ""}
                  </p>
                  {current.length > 0 && (
                    <ul aria-label="Asignados" className="mt-2 flex flex-wrap gap-1.5">
                      {current.map((a) => (
                        <li key={a.id} className="inline-flex max-w-full items-center gap-1 rounded-md bg-foreground/[0.07] py-0.5 pr-0.5 pl-2 text-xs">
                          <span className="truncate">{a.name}</span>
                          <button
                            type="button"
                            onClick={() => save(current.filter((x) => x.id !== a.id))}
                            aria-label={`Quitar ${a.name}`}
                            className="grid size-5 place-items-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                          >
                            <HugeiconsIcon icon={Cancel01Icon} className="size-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <label className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
                <HugeiconsIcon icon={Search01Icon} className="size-4 text-muted-foreground" />
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    run(e.target.value);
                  }}
                  placeholder="Buscar activo por nombre, marca, modelo o serie"
                  aria-label="Buscar activo"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </label>
              <ul aria-label="Activos" className="min-h-0 flex-1 divide-y overflow-y-auto">
                {error && <li role="alert" className="p-4 text-sm text-destructive">{error}</li>}
                {!error && loading && <li className="p-4 text-sm text-muted-foreground">Buscando…</li>}
                {!error && !loading && results?.length === 0 && <li className="p-4 text-sm text-muted-foreground">Ningún activo coincide.</li>}
                {results?.map((a) => {
                  const on = current.some((x) => x.id === a.id);
                  return (
                    <li key={a.id}>
                      <button
                        type="button"
                        aria-current={on ? "true" : undefined}
                        onClick={() => {
                          if (max > 1) return toggle(a);
                          save([{ id: a.id, name: a.name }]);
                          onOpenChange(false);
                        }}
                        className={cn("flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent", on && "bg-foreground/[0.06]", !on && full && max > 1 && "opacity-50")}
                      >
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className={cn("text-sm", on ? "font-semibold" : "font-medium")}>{a.name}</span>
                          {[a.brand, a.model, a.serial].some(Boolean) && (
                            <span className="font-mono text-xs text-muted-foreground">{[a.brand, a.model, a.serial].filter(Boolean).join(" · ")}</span>
                          )}
                        </span>
                        {on && <HugeiconsIcon icon={Tick02Icon} className="size-4 shrink-0" aria-hidden />}
                      </button>
                    </li>
                  );
                })}
                {results && results.length >= 12 && <li className="p-4 text-xs text-muted-foreground">Se muestran los primeros 12. Afina la búsqueda.</li>}
              </ul>
              {current.length > 0 && (
                <div className="shrink-0 border-t p-3">
                  <button
                    type="button"
                    onClick={() => save([])}
                    className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg text-sm text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
                    {max > 1 ? "Quitar todos los activos" : "Quitar el activo de esta línea"}
                  </button>
                </div>
              )}
              </div>
            </div>
          </aside>,
          document.body,
        )}
    </>
  );
}
