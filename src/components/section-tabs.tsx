"use client";

import { ListFilterLink as Link } from "@/components/list-filter-navigation";
import { useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Pending } from "@/components/nav-pending";
import { cn } from "@/lib/utils";
import { useActiveModule, useContractNav } from "@/components/app-shell-nav";

// Segmented control de las subsecciones: las partes de un proceso abierto (Detalle, Listas, Compras, Abastecimiento…) o,
// en los módulos que lo piden (`tabs`, como Ajustes), sus opciones en lugar de subsecciones en la barra lateral.
// A la derecha lleva el estado y el plazo del proceso. En pantallas angostas se desplaza.
export function SectionTabs({ trailing }: { trailing?: React.ReactNode }) {
  const { path, active, to } = useActiveModule();
  const contract = useContractNav();
  // Al tocar una parte se marca ya, sin esperar a que cambie la ruta: así la anterior y la nueva no se funden mientras carga la
  // pantalla. Se suelta cuando la ruta cambia.
  const [target, setTarget] = useState<string | null>(null);
  const [seenPath, setSeenPath] = useState(path);
  if (seenPath !== path) {
    setSeenPath(path);
    setTarget(null);
  }
  // En pantallas angostas la pestaña activa puede quedar fuera de la vista: se centra al abrir y al cambiar.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [path, target]);
  const groups = contract?.groups ?? (active.tabs ? active.groups : null);
  if (!groups) return null;
  // La pantalla de Gastos cuelga de Pagos: allí también se marca esa parte.
  const here = path.replace(/^(\/contratos\/[^/]+)\/gastos(?=\/|$)/, "$1/pagos");
  const items = groups.flatMap((g) => g.items);
  // La parte activa es la de ruta más larga que contiene la actual.
  const current = target ?? items.filter((i) => here === i.href || here.startsWith(i.href + "/")).sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <div className="flex shrink-0 items-center gap-4 px-4 pb-3 print:hidden">
      <nav ref={navRef} aria-label={contract ? "Partes del proceso" : `Opciones de ${active.title}`} className="min-w-0 flex-1 snap-x overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ul className="inline-flex gap-1 rounded-xl bg-muted p-1">
          {items.map((item) => {
            const on = current === item.href;
            return (
              <li key={item.href} className="snap-center">
                <Link
                  href={to(item.href)}
                  aria-current={on ? "page" : undefined}
                  onClick={(e) => {
                    // Con Cmd/Ctrl/Shift o clic medio se abre aparte y esta pantalla no cambia.
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) setTarget(item.href);
                  }}
                  className={cn(
                    "flex h-9 items-center gap-2 rounded-lg px-4 text-sm whitespace-nowrap max-md:h-11 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none",
                    on
                      ? "bg-background font-semibold text-foreground shadow-raised"
                      : "font-medium text-muted-foreground transition-colors hover:text-foreground",
                  )}
                >
                  <Pending className="flex items-center gap-2">
                    {item.icon && <HugeiconsIcon icon={item.icon} strokeWidth={on ? 2.25 : 1.5} className={cn("size-4", on ? "text-foreground" : "text-muted-foreground/60")} aria-hidden />}
                    {item.title}
                  </Pending>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {trailing && <div className="hidden shrink-0 lg:block">{trailing}</div>}
    </div>
  );
}
