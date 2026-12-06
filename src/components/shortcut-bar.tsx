"use client";

import Link from "next/link";
import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Kbd } from "@/components/ui/kbd";
import type { PageFigure, PagePaginationState, PageShortcut } from "@/components/page-shortcuts";
import { PAGE_SIZE, pageCount } from "@/lib/pagination";
import { cn } from "@/lib/utils";

// Lenguaje de la barra inferior. De izquierda a derecha:
//   datos (qué veo) · contexto (qué tengo seleccionado o filtrado) · atajos y paginación (cómo me muevo).
// Tres piezas, siempre con la misma forma: cifra, tecla y paginador.

// Cifra: etiqueta gris y valor en peso medio, en una sola línea. "warn" pasa el valor al rojo de atención.
function Figure({ f }: { f: PageFigure }) {
  return (
    <div className="flex shrink-0 items-baseline gap-2 whitespace-nowrap px-4">
      <dt className="text-xs text-muted-foreground">{f.label}</dt>
      <dd className={cn("num flex items-baseline gap-1.5 text-sm font-semibold", f.tone === "warn" ? "text-destructive" : "text-foreground")}>
        {f.value}
        {f.note && <span className="font-sans text-xs font-normal text-muted-foreground">{f.note}</span>}
      </dd>
    </div>
  );
}

// Atajo: teclas pequeñas y su nombre en gris.
function Shortcut({ s }: { s: PageShortcut }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs">
      <span className="flex gap-0.5">
        {s.keys.map((k) => (
          <Kbd key={k} soft>
            {k}
          </Kbd>
        ))}
      </span>
      <span className="hidden opacity-80 xl:inline">{s.label}</span>
    </span>
  );
}

// Paginador compacto: "1–50 de 120" y, en un grupo redondeado, flecha, "2 / 5" y flecha.
function Pager({ p }: { p: PagePaginationState }) {
  const size = p.size ?? PAGE_SIZE;
  const pages = pageCount(p.total, size);
  if (pages <= 1 && !p.always) return null;
  const from = p.total === 0 ? 0 : (p.page - 1) * size + 1;
  const to = Math.min(p.total, p.page * size);
  const href = (page: number) => `${p.basePath}?${new URLSearchParams({ ...p.params, page: String(page) })}`;
  // Flecha: enlace, o (en el primer o último tramo) el mismo botón apagado, para que el paginador no cambie de forma.
  const arrow = (icon: typeof ArrowLeft01Icon, target: number, enabled: boolean, label: string) =>
    enabled ? (
      <Link
        href={href(target)}
        title={label}
        aria-label={label}
        className="grid size-8 place-items-center text-foreground transition-colors hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
      >
        <HugeiconsIcon icon={icon} className="size-4" aria-hidden />
      </Link>
    ) : (
      <span aria-disabled className="grid size-8 place-items-center text-muted-foreground/40">
        <HugeiconsIcon icon={icon} className="size-4" aria-hidden />
      </span>
    );
  return (
    <nav aria-label="Paginación" className="flex shrink-0 items-center gap-3 px-3">
      <span className="num hidden whitespace-nowrap text-xs text-muted-foreground sm:inline">
        <span className="font-medium text-foreground">{from}–{to}</span> de {p.total}
      </span>
      <div className="flex items-center overflow-hidden rounded-lg border bg-background">
        {arrow(ArrowLeft01Icon, p.page - 1, p.page > 1, "Página anterior")}
        <span className="num min-w-14 px-2 text-center text-xs text-muted-foreground" aria-live="polite">
          <span className="font-semibold text-foreground">{p.page}</span> / {pages}
        </span>
        {arrow(ArrowRight01Icon, p.page + 1, p.page < pages, "Página siguiente")}
      </div>
    </nav>
  );
}

export function ShortcutBar({
  pageShortcuts = [],
  pageFigures = [],
  pagePagination,
  setActionsSlot,
  setContextSlot,
  newLabel,
  leading,
}: {
  pageShortcuts?: PageShortcut[];
  pageFigures?: PageFigure[];
  pagePagination?: PagePaginationState | null;
  setActionsSlot?: (node: HTMLDivElement | null) => void;
  setContextSlot?: (node: HTMLDivElement | null) => void;
  newLabel?: string | null;
  // Control al inicio de la barra (por ejemplo, volver a abrir las opciones cuando están plegadas).
  leading?: React.ReactNode;
}) {
  // El atajo de "nuevo" va primero, en todas las secciones que tienen una acción de crear.
  const shortcuts: PageShortcut[] = [...(newLabel ? [{ keys: ["Alt", "N"], label: newLabel }] : []), ...pageShortcuts];

  return (
    <div role="group" aria-label="Resumen y atajos" className="flex min-w-0 flex-1 items-stretch overflow-hidden bg-background/75 text-muted-foreground backdrop-blur-xs">
      {leading}
      {pageFigures.length > 0 && (
        <dl className="flex min-w-0 items-center divide-x overflow-hidden py-3">
          {pageFigures.map((f) => (
            <Figure key={f.label} f={f} />
          ))}
        </dl>
      )}
      {/* Contexto: lo llena la página con <PageFooterContext>. Vacío, no ocupa nada. */}
      <div ref={setContextSlot} className="flex min-w-0 flex-1 items-center gap-3 px-4 text-sm text-foreground empty:hidden" />
      <div className="ml-auto flex shrink-0 items-center divide-x">
        {shortcuts.length > 0 && (
          <div className="flex items-center gap-4 px-4">
            {shortcuts.map((s) => (
              <Shortcut key={s.label} s={s} />
            ))}
          </div>
        )}
        <div ref={setActionsSlot} className="flex items-center gap-2 px-3 empty:hidden" />
        {pagePagination && <Pager p={pagePagination} />}
      </div>
    </div>
  );
}
