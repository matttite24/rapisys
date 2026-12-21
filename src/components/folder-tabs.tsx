"use client";

import { Suspense, use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Cancel01Icon, StarIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { TabCount } from "@/components/count-tabs";
import { cn } from "@/lib/utils";

// `closable: false` deja esa pestaña sin x aunque la fila tenga `onClose` (por ejemplo, la lista que siempre está).
// `count` puede llegar como promesa: la pestaña se pinta ya y el número aparece cuando llega (no hace esperar a la fila).
export type FolderTab = { key: string; label: string; count?: number | Promise<number>; icon?: IconSvgElement; disabled?: boolean; closable?: boolean };

// Pestañas tipo carpeta (las listas del proceso, los pasos de una pantalla): sobre una franja gris, la activa sube al color del
// contenido y se une a él; las demás van sin fondo y se tiñen al pasar el cursor. Al elegir una (o abrir la
// pantalla) se desplaza a la vista. Teclado: flechas, Inicio y Fin cambian de pestaña (solo la activa entra con Tab).
export function FolderTabs({
  tabs,
  activeKey,
  onSelect,
  onClose,
  closeHint = "Quitar de la barra (sigue en Todas las listas)",
  onReorder,
  favorites,
  onFavorite,
  label,
  leading,
  trailing,
  compact,
  sticky = true,
}: {
  tabs: FolderTab[];
  activeKey: string | null | undefined;
  onSelect: (key: string) => void;
  // Si se da, cada pestaña lleva una x que la quita de la fila (no borra nada: el que llama decide dónde sigue disponible).
  onClose?: (key: string) => void;
  // Texto de ayuda de la x (por defecto, el de las listas del proceso).
  closeHint?: string;
  // Si se da, las pestañas se pueden reordenar: arrastrándolas con el ratón, o con Alt + flechas estando en ella. Recibe la que
  // se mueve y la pestaña cuyo lugar toma.
  onReorder?: (key: string, target: string) => void;
  // Si se da, cada pestaña lleva una estrella para marcarla como favorita (las de `favorites` la muestran siempre).
  favorites?: ReadonlySet<string>;
  onFavorite?: (key: string) => void;
  label: string;
  // Lo que va antes de las pestañas (por ejemplo, el botón que abre todas las listas).
  leading?: React.ReactNode;
  // Lo que va a la derecha de la fila (por ejemplo, una acción de la lista): se queda a la vista aunque haya muchas pestañas.
  trailing?: React.ReactNode;
  // Menos relleno por pestaña, para filas angostas (el panel lateral).
  compact?: boolean;
  // Fija la fila arriba al hacer scroll (por defecto sí). Con `false` se va con el contenido.
  sticky?: boolean;
}) {
  const active = tabs.some((t) => t.key === activeKey) ? activeKey : tabs[0]?.key;
  const listRef = useRef<HTMLDivElement>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  // Orden provisional mientras se arrastra: las demás pestañas se abren para dejar el hueco; al soltar se guarda.
  const [preview, setPreview] = useState<string[] | null>(null);
  // Mientras se arrastra, las pestañas se ven en el orden provisional.
  const shown = preview ? preview.flatMap((k) => tabs.find((t) => t.key === k) ?? []) : tabs;
  // Lo último que llegó por props, para que los oyentes del arrastre (que viven fuera de React) no usen datos viejos.
  const latest = useRef({ tabs, onReorder });
  useEffect(() => {
    latest.current = { tabs, onReorder };
  });
  const justDragged = useRef(false);
  const drag = useRef<{ key: string; grab: number; x: number; applied: number; order: string[] } | null>(null);

  const tabEls = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-tab-key]") ?? []);

  // La pestaña arrastrada sigue al cursor: se desplaza lo que haga falta desde el lugar que ocupa ahora en la fila.
  function placeDragged() {
    const d = drag.current;
    const el = d && tabEls().find((x) => x.dataset.tabKey === d.key);
    if (!d || !el) return;
    const natural = el.getBoundingClientRect().left - d.applied;
    d.applied = d.x - d.grab - natural;
    el.style.transform = `translateX(${d.applied}px)`;
  }
  // Al cambiar el orden provisional, el lugar de la pestaña cambia: se vuelve a colocar bajo el cursor.
  useLayoutEffect(() => {
    if (preview) placeDragged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  // Reordenar con el ratón: se agarra la pestaña y se arrastra; las otras se apartan al pasar el centro de la arrastrada, y al
  // soltar queda donde se dejó (Esc cancela). No usa el arrastre nativo del navegador, que no muestra nada hasta soltar.
  function startDrag(e: React.PointerEvent, key: string) {
    if (!onReorder || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("[data-tab-close]")) return;
    const x0 = e.clientX;
    const own = e.currentTarget.getBoundingClientRect();
    let started = false;

    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", esc);
      const d = drag.current;
      drag.current = null;
      if (!started || !d) return;
      document.body.style.userSelect = "";
      tabEls().find((x) => x.dataset.tabKey === key)?.style.removeProperty("transform");
      const { tabs: now, onReorder: reorder } = latest.current;
      const to = d.order.indexOf(key);
      const from = now.findIndex((t) => t.key === key);
      if (commit && reorder && to >= 0 && from >= 0 && to !== from) reorder(key, now[to].key);
      setPreview(null);
      setDragKey(null);
      // El clic que sigue a soltar no debe abrir la pestaña.
      justDragged.current = true;
      setTimeout(() => { justDragged.current = false; }, 80);
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") finish(false); };
    const move = (ev: PointerEvent) => {
      if (!started) {
        if (Math.abs(ev.clientX - x0) < 6) return;
        started = true;
        drag.current = { key, grab: x0 - own.left, x: ev.clientX, applied: 0, order: latest.current.tabs.map((t) => t.key) };
        document.body.style.userSelect = "none";
        setDragKey(key);
        setPreview(drag.current.order);
      }
      const d = drag.current;
      if (!d) return;
      d.x = ev.clientX;
      placeDragged();
      // Dónde cae: tantas posiciones como pestañas con el centro a la izquierda del centro de la arrastrada.
      const dragEl = tabEls().find((x) => x.dataset.tabKey === key);
      if (!dragEl) return;
      const dr = dragEl.getBoundingClientRect();
      const center = dr.left + dr.width / 2;
      const idx = tabEls().filter((el) => el.dataset.tabKey !== key && (() => { const r = el.getBoundingClientRect(); return r.left + r.width / 2 < center; })()).length;
      const others = d.order.filter((k) => k !== key);
      const next = [...others.slice(0, idx), key, ...others.slice(idx)];
      if (next.join("\u0000") !== d.order.join("\u0000")) {
        d.order = next;
        setPreview(next);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", esc);
  }

  // Con muchas pestañas la activa puede quedar fuera de la fila: se trae a la vista.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [active]);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const i = tabs.findIndex((t) => t.key === active);
    // Alt + flechas: la pestaña activa cambia de lugar con su vecina.
    if (onReorder && e.altKey && (e.key === "ArrowRight" || e.key === "ArrowLeft") && i >= 0) {
      const neighbor = tabs[i + (e.key === "ArrowRight" ? 1 : -1)];
      e.preventDefault();
      if (neighbor) onReorder(tabs[i].key, neighbor.key);
      return;
    }
    const next =
      e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i - 1 + tabs.length) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
    if (next < 0 || tabs.length === 0) return;
    e.preventDefault();
    onSelect(tabs[next].key);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }

  return (
    <div className={cn("relative flex h-12 items-end gap-2 bg-layer-2 px-3 pt-2", sticky && "sticky top-0 z-20")}>
      {/* Línea de la base: la pestaña activa la tapa y se une al contenido. */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border" />
      {leading}
      <div
        ref={listRef}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="flex h-full min-w-0 flex-1 items-end gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {shown.map((t) => {
          const on = t.key === active;
          return (
            <div
              key={t.key}
              data-tab-key={t.key}
              onPointerDown={(e) => startDrag(e, t.key)}
              onDragStart={(e) => e.preventDefault()}
              className={cn(
                "group/tab relative flex max-w-64 shrink-0",
                on ? "z-10 h-full" : "mb-px h-[calc(100%-0.25rem)]",
                // La pestaña que se arrastra: levantada, y el cursor de agarre.
                // Sobre las demás y con fondo propio: las pestañas inactivas no tienen fondo y, arrastrada una, su texto se encimaría con el de las otras.
                onReorder && "select-none",
                dragKey === t.key && "z-30 cursor-grabbing drop-shadow-lg [&>button]:border-border! [&>button]:bg-background! [&>button]:text-foreground!",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={on}
                tabIndex={on ? 0 : -1}
                disabled={t.disabled}
                onClick={() => { if (!justDragged.current) onSelect(t.key); }}
                className={cn(
                  "relative flex h-full min-w-0 items-center gap-2 rounded-t-xl border border-b-0 text-sm disabled:opacity-50",
                  compact ? "px-3" : "px-4",
                  onClose && (compact ? "pr-8" : "pr-9"),
                  onFavorite && (onClose ? "pr-15" : "pr-9"),
                  " transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  on
                    ? // La activa sube al color del contenido y se une a él.
                      "border-border bg-background font-semibold text-foreground"
                    : // Las demás quedan sin fondo; solo se tiñen al pasar el cursor.
                      "border-transparent font-medium text-muted-foreground hover:bg-foreground/[0.1] hover:text-foreground",
                )}
              >
                {t.icon && <HugeiconsIcon icon={t.icon} strokeWidth={on ? 2.25 : 1.5} className={cn("size-4 shrink-0", !on && "text-muted-foreground/60")} aria-hidden />}
                <span className="truncate">{t.label}</span>
                {t.count !== undefined && <CountOf count={t.count} active={on} />}
              </button>
              {onFavorite && (
                <button
                  type="button"
                  data-tab-close
                  tabIndex={on ? 0 : -1}
                  aria-pressed={!!favorites?.has(t.key)}
                  aria-label={favorites?.has(t.key) ? `Quitar «${t.label}» de favoritas` : `Marcar «${t.label}» como favorita`}
                  title={favorites?.has(t.key) ? "Quitar de favoritas" : "Favorita: siempre en primer lugar"}
                  onClick={() => onFavorite(t.key)}
                  className={cn(
                    "absolute top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-md transition-opacity hover:bg-foreground/10",
                    onClose && t.closable !== false ? "right-7" : "right-1.5",
                    favorites?.has(t.key)
                      ? "text-amber-500"
                      : cn("text-muted-foreground hover:text-foreground", on ? "opacity-70 hover:opacity-100" : "opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100"),
                  )}
                >
                  <HugeiconsIcon icon={StarIcon} className={cn("size-3.5", favorites?.has(t.key) && "[&_path]:fill-current")} aria-hidden />
                </button>
              )}
              {onClose && t.closable !== false && (
                <button
                  type="button"
                  data-tab-close
                  tabIndex={-1}
                  aria-label={`Quitar «${t.label}» de la barra`}
                  title={closeHint}
                  onClick={() => onClose(t.key)}
                  className={cn(
                    "absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-foreground/10 hover:text-foreground",
                    on ? "opacity-70 hover:opacity-100" : "opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100",
                  )}
                >
                  <HugeiconsIcon icon={Cancel01Icon} className="size-3.5" aria-hidden />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {trailing && <div className="flex h-full shrink-0 items-center pb-px">{trailing}</div>}
    </div>
  );
}

// Contador de la pestaña: inmediato si es un número; si es una promesa, aparece al resolverse (sin esqueleto ni salto de la fila).
function CountOf({ count, active }: { count: number | Promise<number>; active: boolean }) {
  if (typeof count === "number") return <TabCount n={count} active={active} />;
  return (
    <Suspense fallback={null}>
      <AwaitCount count={count} active={active} />
    </Suspense>
  );
}

function AwaitCount({ count, active }: { count: Promise<number>; active: boolean }) {
  return <TabCount n={use(count)} active={active} />;
}
