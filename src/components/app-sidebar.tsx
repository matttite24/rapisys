"use client";

import { useMemo, useState } from "react";
import { ListFilterLink as Link } from "@/components/list-filter-navigation";
import { useSearchParams } from "next/navigation";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { Pending } from "@/components/nav-pending";
import { modules, type NavModule } from "@/components/nav-config";
import { SidebarModeContext } from "@/components/sidebar-mode";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { activeNavigationHref } from "@/lib/contract-filters";
import { cn } from "@/lib/utils";
import { useActiveModule } from "@/components/app-shell-nav";

const EASE = "ease-[cubic-bezier(0.2,0,0,1)]";
// Los íconos van a 18 px del borde (centrados en la columna plegada de 3,5 rem); las filas miden lo mismo plegada o no.
const ROW = "flex items-center gap-3 rounded-lg px-2 text-sm font-medium";
const IDLE = "text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground has-[[data-navigation-pending]]:bg-foreground/[0.07] has-[[data-navigation-pending]]:text-foreground";
const ON = "bg-foreground/[0.09] font-semibold text-foreground";

// Barra lateral principal, directo sobre el lienzo. El contenido sigue el ancho de la barra mientras se anima: las filas se
// estrechan hasta el ícono (así su fondo y su tooltip quedan pegados a él, no a un ancho recortado) y las etiquetas se desvanecen.
// Los módulos se despliegan por separado: abrir uno no cierra los demás. La cuenta y el tema van juntos al pie.
export function SidebarContent({
  expanded,
  account,
  onNavigate,
  touch = false,
}: {
  expanded: boolean;
  // Para tocar con el dedo (cajón del móvil): filas y botones más altos y texto más grande.
  touch?: boolean;
  account: React.ReactNode;
  // Al elegir un destino (en el cajón del móvil se cierra el menú).
  onNavigate?: () => void;
}) {
  const { path, active: routeActive, to } = useActiveModule();
  const search = useSearchParams();
  // Al tocar un enlace de otro módulo se marca ya, sin esperar a que cambie la ruta: así el módulo viejo y el nuevo no se
  // funden mientras carga la pantalla. Se suelta cuando la ruta cambia.
  const [target, setTarget] = useState<string | null>(null);
  const [seenPath, setSeenPath] = useState(path);
  if (seenPath !== path) {
    setSeenPath(path);
    setTarget(null);
  }
  const active = modules.find((m) => m.href === target) ?? routeActive;
  // Módulos desplegados. El de la pantalla abierta se despliega al llegar a él y se queda así hasta que se pliegue a mano.
  const [open, setOpen] = useState<Record<string, boolean>>({ [active.href]: true });
  // Plegada, un módulo con subsecciones muestra un menú flotante con ellas al pasar el cursor o tocarlo.
  const [flyout, setFlyout] = useState<string | null>(null);
  const [seen, setSeen] = useState(active.href);
  if (seen !== active.href) {
    setSeen(active.href);
    setOpen((o) => ({ ...o, [active.href]: true }));
  }
  const items = routeActive.groups.flatMap((g) => g.items);
  const current = activeNavigationHref(path, items.map((i) => i.href), search);
  const main = modules.filter((m) => !m.bottom);
  const bottom = modules.filter((m) => m.bottom);
  const fade = cn("transition-opacity duration-150", !expanded && "opacity-0");

  const moduleItem = (m: NavModule) => {
    const isActive = m === active;
    // La subsección marcada solo cuenta si la ruta ya es la de ese módulo.
    const onRoute = m === routeActive;
    const label = m.label ?? m.title;
    const subs = m.groups.flatMap((g) => g.items);
    const hasSubs = subs.length > 1 && !m.tabs;
    const isOpen = expanded && hasSubs && Boolean(open[m.href]);
    const moduleLink = (
      <Link
        href={to(m.groups[0].items[0].href)}
        aria-label={expanded ? undefined : label}
        aria-current={onRoute && !subs.some((s) => s.href === current) ? "page" : undefined}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          onNavigate?.();
          setTarget(m.href);
          setFlyout(null);
          if (hasSubs) setOpen((o) => ({ ...o, [m.href]: true }));
        }}
        className={cn(ROW, touch ? "min-h-12 text-base" : "min-h-9", "w-full", expanded && hasSubs && (touch ? "pr-12" : "pr-9"), isActive ? ON : IDLE)}
      />
    );
    const moduleLabel = (
      <Pending className="flex min-w-0 items-center gap-3">
        <HugeiconsIcon icon={m.icon} strokeWidth={isActive ? 2 : 1.5} className="size-5 shrink-0" />
        <span className={cn("truncate whitespace-nowrap", fade)}>{label}</span>
      </Pending>
    );
    return (
      <li key={m.href} className="flex flex-col gap-0.5">
        <div className="relative">
          {hasSubs ? (
            <Popover open={!expanded && flyout === m.href} onOpenChange={(next) => setFlyout(next && !expanded ? m.href : null)}>
              <PopoverTrigger nativeButton={false} openOnHover delay={80} closeDelay={160} render={moduleLink}>
                {moduleLabel}
              </PopoverTrigger>
              <PopoverContent side="right" align="start" sideOffset={10} className="w-56 gap-0.5 rounded-xl p-1.5">
                <p className="truncate px-2.5 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">{label}</p>
                {subs.map((s) => {
                  const on = onRoute && current === s.href;
                  return (
                    <Link
                      key={s.href}
                      href={to(s.href)}
                      aria-current={on ? "page" : undefined}
                      onClick={(e) => {
                        onNavigate?.();
                        setFlyout(null);
                        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) setTarget(m.href);
                      }}
                      className={cn(
                        "relative flex items-center rounded-md pr-3 pl-7 text-sm transition-colors",
                        touch ? "min-h-11" : "min-h-9",
                        on ? "font-semibold text-foreground" : IDLE,
                      )}
                    >
                      {on && <span aria-hidden className="absolute top-1/2 left-3 size-1.5 -translate-y-1/2 rounded-full bg-foreground" />}
                      <span className="truncate">{s.title}</span>
                    </Link>
                  );
                })}
              </PopoverContent>
            </Popover>
          ) : (
            <Tooltip disabled={expanded}>
              <TooltipTrigger render={moduleLink}>{moduleLabel}</TooltipTrigger>
              <TooltipContent side="right">{label}</TooltipContent>
            </Tooltip>
          )}
          {hasSubs && (
            <button
              type="button"
              inert={!expanded}
              aria-expanded={isOpen}
              aria-label={`${isOpen ? "Ocultar" : "Mostrar"} las opciones de ${label}`}
              onClick={() => setOpen((o) => ({ ...o, [m.href]: !o[m.href] }))}
              className={cn(
                "absolute top-0.5 right-0.5 grid place-items-center rounded-md text-muted-foreground transition-[opacity,background-color,color] duration-150 hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                touch ? "size-11" : "size-8",
                !expanded && "pointer-events-none opacity-0",
              )}
            >
              <HugeiconsIcon icon={ArrowDown01Icon} className={cn("size-4 transition-transform duration-200", EASE, !isOpen && "-rotate-90")} />
            </button>
          )}
        </div>
        {hasSubs && (
          // El alto se anima de 0 al contenido (filas de la cuadrícula) y el texto se desvanece.
          <div
            inert={!isOpen}
            className={cn("grid transition-[grid-template-rows,opacity] duration-200", EASE, isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}
          >
            <ul className="flex min-h-0 flex-col gap-0.5 overflow-hidden">
              {subs.map((s) => {
                const on = onRoute && current === s.href;
                return (
                  <li key={s.href}>
                    <Link
                      href={to(s.href)}
                      aria-current={on ? "page" : undefined}
                      onClick={(e) => {
                        onNavigate?.();
                        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) setTarget(m.href);
                      }}
                      className={cn(
                        "relative flex items-center rounded-md pr-3 pl-10 text-sm transition-colors",
                        touch ? "min-h-11 text-base" : "min-h-8",
                        on ? "font-semibold text-foreground" : IDLE,
                      )}
                    >
                      {/* Punto de selección, alineado con el ícono del módulo. */}
                      {on && <span aria-hidden className="absolute top-1/2 left-[0.9375rem] size-1.5 -translate-y-1/2 rounded-full bg-foreground" />}
                      <Pending className="flex min-w-0 items-center">
                        <span className="truncate whitespace-nowrap">{s.title}</span>
                      </Pending>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </li>
    );
  };

  const mode = useMemo(() => ({ expanded, touch }), [expanded, touch]);
  return (
    <SidebarModeContext.Provider value={mode}>
      <div className="flex h-full w-full flex-col">
        <nav aria-label="Módulos" className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 pb-2", touch && "px-3")}>
          <ul className="flex flex-col gap-0.5">{main.map(moduleItem)}</ul>
          <ul className="mt-auto flex flex-col gap-1 pt-2">{bottom.map(moduleItem)}</ul>
        </nav>

        {/* Cuenta y tema en una sola fila. */}
        <div className="shrink-0 px-2.5 pt-1">{account}</div>
      </div>
    </SidebarModeContext.Provider>
  );
}

// Barra lateral de escritorio, directo sobre el lienzo.
export function Sidebar({ expanded, account }: { expanded: boolean; account: React.ReactNode }) {
  return (
    <aside
      aria-label="Navegación principal"
      data-collapsed={!expanded}
      className={cn(
        "group/sidebar hidden shrink-0 overflow-hidden transition-[width] duration-200 motion-reduce:transition-none md:block print:hidden",
        EASE,
        expanded ? "w-60" : "w-14",
      )}
    >
      <SidebarContent expanded={expanded} account={account} />
    </aside>
  );
}
