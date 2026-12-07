"use client";

import { ListFilterLink as Link } from "@/components/list-filter-navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  // Indicador deslizante: una sola píldora que se mueve (posición y ancho) hasta la pestaña activa. Se coloca escribiendo en el
  // elemento, sin pasar por el estado, y aparece (sin viajar desde el borde) cuando ya está en su sitio.
  const listRef = useRef<HTMLUListElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const place = () => {
    const list = listRef.current;
    const pill = pillRef.current;
    const li = list?.querySelector<HTMLElement>('[aria-current="page"]')?.closest("li");
    if (!list || !pill || !li) return pill?.style.setProperty("opacity", "0");
    // La primera colocación es directa (sin viajar desde la esquina).
    if (!list.dataset.ready) pill.style.transition = "none";
    pill.style.width = `${li.offsetWidth}px`;
    pill.style.height = `${li.offsetHeight}px`;
    pill.style.transform = `translate(${li.offsetLeft}px, ${li.offsetTop}px)`;
    if (!list.dataset.ready) requestAnimationFrame(() => { list.dataset.ready = "1"; void pill.offsetWidth; pill.style.removeProperty("transition"); pill.style.removeProperty("opacity"); });
    else pill.style.removeProperty("opacity");
  };
  useLayoutEffect(place);
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(list);
    return () => observer.disconnect();
  });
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
        <ul ref={listRef} className="group/seg relative inline-flex gap-1 rounded-xl bg-muted p-1">
          <span
            ref={pillRef}
            aria-hidden
            style={{ opacity: 0 }}
            className="pointer-events-none absolute top-0 left-0 rounded-lg bg-background shadow-raised transition-[transform,width,height] duration-250 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none"
          />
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
                    "flex h-8 items-center gap-2 rounded-lg px-4 text-sm whitespace-nowrap max-md:h-11 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none",
                    "relative transition-colors",
                    on
                      ? "bg-background font-semibold text-foreground shadow-raised group-data-ready/seg:bg-transparent group-data-ready/seg:shadow-none"
                      : "font-medium text-muted-foreground hover:text-foreground",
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
