"use client";

import Link from "next/link";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon, SearchList01Icon, SidebarLeftIcon } from "@hugeicons/core-free-icons";
import { OrgLogo } from "@/components/org-switcher-menu";
import { contractSection, contractSubsection } from "@/components/nav-config";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useActiveModule, useCurrentNavItem } from "@/components/app-shell-nav";
import { cn } from "@/lib/utils";

// Una miga es un enlace discreto con fondo al pasar el cursor; la última (la pantalla actual) va en negrita y no es enlace.
const CRUMB = "rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground";

function Crumb({ href, children, current }: { href?: string; children: React.ReactNode; current?: boolean }) {
  return (
    <li className={cn("flex min-w-0 items-center", current ? "shrink" : "shrink-0")}>
      <HugeiconsIcon icon={ArrowRight01Icon} className="mx-0.5 size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
      {current || !href ? (
        <span aria-current={current ? "page" : undefined} className="truncate px-2 py-1 font-medium text-foreground">{children}</span>
      ) : (
        <Link href={href} className={CRUMB}>{children}</Link>
      )}
    </li>
  );
}

// Migas de la pantalla: módulo > sección > pantalla. Dentro de un proceso arrancan en «Procesos». `crumb` es la última miga que
// pone la pantalla (el código de una entrega…); sin ella, el nombre genérico de la ruta.
export function Breadcrumbs({ crumb }: { crumb?: React.ReactNode }) {
  const { active, path, to } = useActiveModule();
  const currentItem = useCurrentNavItem();
  // Gastos cuelga de Pagos.
  const section = contractSection(path.replace(/^(\/contratos\/[^/]+)\/gastos(?=\/|$)/, "$1/pagos"));
  // La pantalla de bienvenida no lleva migas.
  if (path === "/") return null;
  const sub = crumb ?? contractSubsection(path);
  const base = path.match(/^\/contratos\/[0-9a-f-]{36}/i)?.[0] ?? "";
  let items: React.ReactNode;
  if (section) {
    items = (
      <>
        <Crumb href={to("/contratos")}>Procesos</Crumb>
        {sub ? (
          <>
            <Crumb href={to(`${base}${section.slug ? `/${section.slug}` : ""}`)}>{section.title}</Crumb>
            <Crumb current>{sub}</Crumb>
          </>
        ) : (
          <Crumb current>{section.title}</Crumb>
        )}
      </>
    );
  } else {
    // Fuera de un proceso: el módulo y, si la hay, la opción que se está viendo (Todos, En ejecución, Crédito…).
    // En los módulos con pestañas (Ajustes) la opción activa ya se ve en el segmented control: no se repite en las migas.
    const leaf = crumb ?? (!active.tabs && currentItem && currentItem.title !== active.title ? currentItem.title : null);
    items = leaf ? (
      <>
        <Crumb href={to(active.href)}>{active.title}</Crumb>
        <Crumb current>{leaf}</Crumb>
      </>
    ) : (
      <Crumb current>{active.title}</Crumb>
    );
  }
  return <ol className="flex min-w-0 items-center text-sm">{items}</ol>;
}

// Encabezado principal, fuera del contenido y sin fondo: el ícono de la app (plegar la barra lateral), la organización y las migas.
// El ícono queda sobre la columna de íconos de la barra lateral.
export function TopBar({
  expanded,
  onToggle,
  mod,
  orgSwitcher,
  crumb,
  onSearch,
  home = false,
}: {
  expanded: boolean;
  onToggle: () => void;
  // Texto del atajo (⌘ o Ctrl).
  mod: string;
  orgSwitcher: React.ReactNode;
  crumb?: React.ReactNode;
  // Abre la búsqueda global (Ctrl/⌘ + K).
  onSearch: () => void;
  // Pantalla de bienvenida: ya tiene su propio buscador grande, así que el botón del encabezado se oculta.
  home?: boolean;
}) {
  return (
    <div className="hidden h-13 shrink-0 items-center gap-1 px-2.5 pt-2.5 pb-1.5 md:flex print:hidden">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={expanded}
              aria-label={expanded ? "Contraer la barra lateral" : "Expandir la barra lateral"}
              className="group/logo relative grid size-9 shrink-0 place-items-center rounded-lg bg-brand text-brand-foreground transition-[filter] outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring"
            />
          }
        >
          <span aria-hidden className="size-5 transition-opacity group-hover/logo:opacity-0 group-focus-visible/logo:opacity-0 [&>span]:size-full [&_svg]:size-5"><OrgLogo /></span>
          <HugeiconsIcon icon={SidebarLeftIcon} aria-hidden className="absolute size-5 opacity-0 transition-opacity group-hover/logo:opacity-100 group-focus-visible/logo:opacity-100" />
        </TooltipTrigger>
        <TooltipContent side="bottom">{expanded ? "Contraer" : "Expandir"} ({mod} B)</TooltipContent>
      </Tooltip>
      <div className="ml-1 h-8 shrink-0 [&_p:last-child]:hidden [&_button]:gap-1.5 [&_button]:rounded-md [&_button]:px-2 [&_button]:text-sm [&_button]:font-semibold [&_button]:hover:bg-foreground/[0.07]">{orgSwitcher}</div>
      <nav aria-label="Migas" className="min-w-0 flex-1">
        <Breadcrumbs crumb={crumb} />
      </nav>
      {!home && (
      <>
      {/* Búsqueda global: no es un campo, es un botón con su ícono, la palabra «Buscador» y el atajo al lado (así no se confunde con los buscadores de cada pantalla). */}
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={onSearch}
              aria-label="Buscar en todo el sistema (búsqueda global)"
              className="ml-auto flex h-8 shrink-0 items-center gap-2 rounded-lg pr-1.5 pl-2 text-muted-foreground transition-colors outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          }
        >
          <HugeiconsIcon icon={SearchList01Icon} aria-hidden className="size-5" />
          <span className="text-sm font-medium max-lg:hidden">Buscador</span>
          <Kbd soft className="max-lg:hidden">{mod} K</Kbd>
        </TooltipTrigger>
        <TooltipContent side="bottom">Buscar en todo el sistema</TooltipContent>
      </Tooltip>
      </>
      )}
    </div>
  );
}
