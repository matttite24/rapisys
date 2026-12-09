"use client";

import { useEffect, useRef } from "react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { TabCount } from "@/components/count-tabs";
import { cn } from "@/lib/utils";

export type FolderTab = { key: string; label: string; count?: number; icon?: IconSvgElement; disabled?: boolean };

// Pestañas tipo carpeta (las listas del proceso, los pasos de una pantalla): sobre una franja gris, la activa sube al color del
// contenido y se une a él; las demás van sin fondo y se tiñen al pasar el cursor. Al elegir una (o abrir la
// pantalla) se desplaza a la vista. Teclado: flechas, Inicio y Fin cambian de pestaña (solo la activa entra con Tab).
export function FolderTabs({
  tabs,
  activeKey,
  onSelect,
  onClose,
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

  // Con muchas pestañas la activa puede quedar fuera de la fila: se trae a la vista.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [active]);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const i = tabs.findIndex((t) => t.key === active);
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
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <div
              key={t.key}
              className={cn("group/tab relative flex max-w-64 shrink-0", on ? "z-10 h-full" : "mb-px h-[calc(100%-0.25rem)]")}
            >
              <button
                type="button"
                role="tab"
                aria-selected={on}
                tabIndex={on ? 0 : -1}
                disabled={t.disabled}
                onClick={() => onSelect(t.key)}
                className={cn(
                  "relative flex h-full min-w-0 items-center gap-2 rounded-t-xl border border-b-0 text-sm disabled:opacity-50",
                  compact ? "px-3" : "px-4",
                  onClose && (compact ? "pr-8" : "pr-9"),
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
                {t.count !== undefined && <TabCount n={t.count} active={on} />}
              </button>
              {onClose && (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`Quitar «${t.label}» de la barra`}
                  title="Quitar de la barra (sigue en Todas las listas)"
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
