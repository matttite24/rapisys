"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useId, useRef } from "react";
import { ArrowLeft01Icon, ArrowRight01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { PageFigure, PagePaginationState } from "@/components/page-shortcuts";
import { PAGE_SIZE, pageCount } from "@/lib/pagination";
import { cn } from "@/lib/utils";

// Barra de contexto del móvil. Escritorio tiene una barra inferior (cifras, paginación y atajos) y acciones en el encabezado;
// el móvil no tiene barra, así que las acciones se comprimían a íconos y las cifras y la paginación quedaban sueltas. Aquí se
// juntan, abajo y al alcance del pulgar: a la izquierda la cifra de la pantalla, en el centro la paginación y a la derecha las
// acciones (las principales con texto; el resto, en «⋯»).

export type MobileAction = {
  id: string;
  label: string;
  icon?: IconSvgElement;
  href?: string;
  // Botón que envía un formulario de la página (por su id), aunque esté fuera de él.
  formId?: string;
  download?: boolean;
  disabled?: boolean;
  title?: string;
  // Se ve siempre en la barra (con texto); si no, va en el menú «⋯».
  inline?: boolean;
  // No registrar la acción (por ejemplo, sin permiso): los hooks no pueden ser condicionales.
  hidden?: boolean;
  // Estilo del botón de la barra: principal (color de la marca) o discreto.
  primary?: boolean;
  run?: () => void;
};

type Register = (action: MobileAction) => () => void;
export const MobileActionsContext = createContext<Register>(() => () => {});

// Registra una acción de la pantalla en la barra mientras está montada. Los textos y destinos que cambian la vuelven a registrar;
// el clic siempre usa la última función recibida.
export function useMobileAction(action: Omit<MobileAction, "id" | "run"> & { onClick?: () => void }) {
  const register = useContext(MobileActionsContext);
  const id = useId();
  const latest = useRef(action);
  // Se actualiza antes de registrar, para que el clic use siempre la última función.
  useEffect(() => {
    latest.current = action;
  });
  const sig = [action.label, action.href, action.formId, action.download, action.disabled, action.title, action.inline, action.primary, action.hidden, Boolean(action.onClick)].join("|");
  useEffect(() => {
    const a = latest.current;
    if (a.hidden) return;
    return register({ id, label: a.label, icon: a.icon, href: a.href, formId: a.formId, download: a.download, disabled: a.disabled, title: a.title, inline: a.inline, primary: a.primary, run: () => latest.current.onClick?.() });
  }, [sig, id, register]);
}

// Las acciones son botones normales (principal en amarillo, el resto discretos) dentro de la barra flotante.
const cell = (primary?: boolean) =>
  cn(buttonVariants({ variant: primary ? "brand" : "outline" }), "h-11 shrink-0 gap-2 px-4 shadow-float", !primary && "bg-background hover:bg-background hover:brightness-95");

function Action({ a }: { a: MobileAction }) {
  const content = (
    <>
      {a.icon && <HugeiconsIcon icon={a.icon} className="size-5" />}
      <span className="max-w-32 truncate">{a.label}</span>
    </>
  );
  if (a.href && !a.disabled) {
    return a.download ? (
      <a href={a.href} download data-slot="button" className={cell(a.primary)} title={a.title}>{content}</a>
    ) : (
      <Link href={a.href} data-slot="button" className={cell(a.primary)}>{content}</Link>
    );
  }
  if (a.formId) {
    return <Button type="submit" form={a.formId} variant={a.primary ? "brand" : "outline"} className={cell(a.primary)} disabled={a.disabled}>{content}</Button>;
  }
  return <Button type="button" variant={a.primary ? "brand" : "outline"} className={cell(a.primary)} disabled={a.disabled} title={a.title} onClick={a.run}>{content}</Button>;
}

function Figures({ figures }: { figures: PageFigure[] }) {
  const first = figures[0];
  const more = figures.length - 1;
  const text = (f: PageFigure) => (
    <>
      {f.label && <span className="text-xs text-muted-foreground">{f.label}</span>}
      <span className={cn("num text-sm font-semibold", f.tone === "warn" ? "text-destructive" : "text-foreground")}>{f.value}</span>
    </>
  );
  if (!more) {
    return <div className="flex min-w-0 shrink items-center gap-1.5 px-3">{text(first)}</div>;
  }
  // Con varias cifras se ve la primera y el resto se abre al tocar.
  return (
    <Popover>
      <PopoverTrigger render={<button type="button" className="flex min-w-0 shrink items-center gap-1.5 rounded-lg px-3 py-2 text-left transition-colors hover:bg-foreground/[0.07]" aria-label="Ver todas las cifras" />}>
        {text(first)}
        <span className="num text-xs text-muted-foreground">+{more}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-64 gap-2">
        <dl className="flex flex-col gap-2">
          {figures.map((f) => (
            <div key={`${f.label}:${f.value}`} className="flex items-baseline justify-between gap-3">
              <dt className="text-xs text-muted-foreground">{f.label}</dt>
              <dd className={cn("num text-sm font-semibold", f.tone === "warn" ? "text-destructive" : "text-foreground")}>
                {f.value}
                {f.note && <span className="ml-1.5 font-sans text-xs font-normal text-muted-foreground">{f.note}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

function Pagination({ p }: { p: PagePaginationState }) {
  const size = p.size ?? PAGE_SIZE;
  const pages = pageCount(p.total, size);
  if (pages <= 1 && !p.always) return null;
  const from = p.total === 0 ? 0 : (p.page - 1) * size + 1;
  const to = Math.min(p.total, p.page * size);
  const href = (page: number) => `${p.basePath}?${new URLSearchParams({ ...p.params, page: String(page) })}`;
  const arrow = (icon: IconSvgElement, target: number, enabled: boolean, label: string) =>
    enabled ? (
      <Link href={href(target)} className="grid size-10 place-items-center rounded-lg transition-colors hover:bg-foreground/[0.07]" aria-label={label}>
        <HugeiconsIcon icon={icon} className="size-5" aria-hidden />
      </Link>
    ) : (
      <span aria-hidden className="grid size-10 place-items-center text-muted-foreground/40">
        <HugeiconsIcon icon={icon} className="size-5" />
      </span>
    );
  return (
    <nav aria-label="Paginación" className="ml-auto flex shrink-0 items-center">
      {arrow(ArrowLeft01Icon, p.page - 1, p.page > 1, "Página anterior")}
      <span className="num flex items-center whitespace-nowrap px-1 text-xs text-muted-foreground">
        <span className="mr-1 font-medium text-foreground">{from}–{to}</span> de {p.total}
      </span>
      {arrow(ArrowRight01Icon, p.page + 1, p.page < pages, "Página siguiente")}
    </nav>
  );
}

// ¿Hay algo que mostrar? Sin nada, la barra no aparece y la página no deja relleno.
export const mobileBarHasContent = (figures: PageFigure[], pagination: PagePaginationState | null, actions: MobileAction[]) =>
  figures.some((f) => !f.desktopOnly) || Boolean(pagination && (pageCount(pagination.total, pagination.size ?? PAGE_SIZE) > 1 || pagination.always)) || actions.length > 0;

export function MobileBar({ figures: all, pagination, actions }: { figures: PageFigure[]; pagination: PagePaginationState | null; actions: MobileAction[] }) {
  const figures = all.filter((f) => !f.desktopOnly);
  if (!mobileBarHasContent(figures, pagination, actions)) return null;
  const inline = actions.filter((a) => a.inline);
  const menu = actions.filter((a) => !a.inline);
  return (
    <div
      data-mobile-bar
      role="group"
      aria-label="Resumen y acciones"
      className="pointer-events-none fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-[24] flex items-center gap-2 md:hidden print:hidden"
    >
      {/* Cifras y paginación, en una píldora a la izquierda (solo si hay). */}
      {(figures.length > 0 || pagination) && (
        <div className="pointer-events-auto flex h-12 min-w-0 items-center overflow-hidden rounded-2xl border bg-background/95 px-1 shadow-float backdrop-blur-xs">
          {figures.length > 0 && <Figures figures={figures} />}
          {pagination && <Pagination p={pagination} />}
        </div>
      )}
      {/* Las acciones flotan a la derecha: la discreta primero y la principal al final. */}
      <div className="pointer-events-auto ml-auto flex shrink-0 items-center gap-2">
        {menu.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="outline" size="icon" className="size-11 bg-background shadow-float hover:bg-background" aria-label="Más acciones" />}>
              <HugeiconsIcon icon={MoreHorizontalIcon} className="size-5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end" className="w-56">
              {menu.map((a) =>
                a.href && !a.disabled ? (
                  <DropdownMenuItem key={a.id} render={a.download ? <a href={a.href} download /> : <Link href={a.href} />}>
                    {a.icon && <HugeiconsIcon icon={a.icon} />}
                    {a.label}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem key={a.id} disabled={a.disabled} onClick={a.run}>
                    {a.icon && <HugeiconsIcon icon={a.icon} />}
                    {a.label}
                  </DropdownMenuItem>
                ),
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {[...inline].sort((a, b) => Number(Boolean(a.primary)) - Number(Boolean(b.primary))).map((a) => (
          <Action key={a.id} a={a} />
        ))}
      </div>
    </div>
  );
}
