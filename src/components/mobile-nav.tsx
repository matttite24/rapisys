"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { SidebarContent } from "@/components/app-sidebar";
import { OrgLogo } from "@/components/org-switcher-menu";
import type { PanelCardParts } from "@/components/panel-slots";
import { SheetClose } from "@/components/ui/sheet";
import { useContractNav } from "@/components/app-shell-nav";

// Menú del móvil: el mismo de la barra lateral del escritorio, abierto en un cajón. Arriba, cerrar y la organización; si la
// pantalla trae algo propio (el estado del proceso, la cuenta bancaria…), debajo; y luego los módulos con sus subsecciones y la
// cuenta con el tema.
export function MobileNav({
  account,
  orgSwitcher,
  panelTop,
  card,
  onNavigate,
}: {
  account: React.ReactNode;
  orgSwitcher: React.ReactNode;
  panelTop: React.ReactNode;
  // Tarjeta de la pantalla abierta (la cuenta bancaria…), la misma que escritorio muestra bajo el título de las opciones.
  card?: PanelCardParts | null;
  onNavigate: () => void;
}) {
  const contract = useContractNav();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 p-3">
        {/* Ícono de la app y organización; cerrar a la derecha. */}
        <div aria-hidden className="grid size-11 shrink-0 place-items-center rounded-lg bg-brand text-brand-foreground [&>span]:size-6 [&_svg]:size-6">
          <OrgLogo />
        </div>
        <div className="h-11 min-w-0 flex-1 [&_button]:rounded-lg [&_button]:px-2 [&_button]:hover:bg-foreground/[0.07]">{orgSwitcher}</div>
        <SheetClose
          aria-label="Cerrar menú"
          className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
        </SheetClose>
      </div>
      {panelTop && <div className="mx-3 mb-2 shrink-0 overflow-hidden rounded-xl bg-muted/40">{panelTop}</div>}
      {!contract && card?.body && <div className="mx-3 mb-2 shrink-0 overflow-hidden rounded-xl bg-muted/40">{card.body}</div>}
      <div className="min-h-0 flex-1">
        <SidebarContent expanded touch account={account} onNavigate={onNavigate} />
      </div>
    </div>
  );
}
