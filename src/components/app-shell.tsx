"use client";

import { ListFilterNavigationProvider } from "@/components/list-filter-navigation";
import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { HugeiconsIcon } from "@hugeicons/react";
import { Menu01Icon } from "@hugeicons/core-free-icons";
import { NavBadgesContext, NavBadgesSetContext } from "@/components/nav-badges";
import { usePanelOpen } from "@/components/use-panel-open";
import { useNarrowScreen, useRightPanelOpen } from "@/components/use-side-panel";
import { HeaderCrumbContext, HeaderSearchSlotContext, HeaderSlotContext, HeaderTitleContext } from "@/components/header-action";
import { PanelCardContext, PanelTopContext, type PanelCardParts } from "@/components/panel-slots";
import { useModKey, PageFiguresContext, FooterActionsContext, FooterContextContext, PageNewActionContext, PagePaginationContext, PageShortcutsContext, type PageFigure, type PagePaginationState, type PageShortcut } from "@/components/page-shortcuts";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { OrgContext } from "@/components/app-shell-nav";
import { Sidebar } from "@/components/app-sidebar";
import { SectionTabs } from "@/components/section-tabs";
import { MobileNav } from "@/components/mobile-nav";
import { MobileActionsContext, MobileBar, mobileBarHasContent, type MobileAction } from "@/components/mobile-bar";
import { Footer, SectionHeader } from "@/components/app-footer";
import { TopBar } from "@/components/top-bar";
import { CommandPalette, OpenSearchContext } from "@/components/command-palette";

export function AppShell({
  org,
  account,
  orgSwitcher,
  children,
}: {
  org: string;
  account: React.ReactNode;
  orgSwitcher: React.ReactNode;
  children: React.ReactNode;
}) {
  const mod = useModKey();
  // La pantalla de bienvenida va directo sobre el fondo: sin la tarjeta, el encabezado de sección ni el pie.
  const home = usePathname() === `/${org}`;
  const [panelPref, setPanelPref] = usePanelOpen();
  // La barra lateral se pliega sola en pantallas angostas o con la columna derecha abierta; el usuario puede abrirla mientras dure ese estado.
  const narrow = useNarrowScreen();
  const rightOpen = useRightPanelOpen();
  const auto = narrow || rightOpen;
  const [prevAuto, setPrevAuto] = useState(auto);
  const [forced, setForced] = useState(false);
  if (auto !== prevAuto) {
    setPrevAuto(auto);
    setForced(false);
  }
  const panelOpen = auto ? forced : panelPref;
  const setPanelOpen = (v: boolean | ((p: boolean) => boolean)) => {
    const next = typeof v === "function" ? v(panelOpen) : v;
    if (auto) setForced(next);
    else setPanelPref(next);
  };
  // Atajo para plegar o abrir la barra lateral: Ctrl/⌘ + B.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyB" || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setPanelOpen((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null);
  const [title, setTitle] = useState<React.ReactNode>(null);
  const [crumb, setCrumb] = useState<React.ReactNode>(null);
  const [panelTop, setPanelTop] = useState<React.ReactNode>(null);
  const [panelCard, setPanelCard] = useState<PanelCardParts | null>(null);
  // Acciones de la pantalla para la barra de contexto del móvil (cada pantalla las registra al montarse).
  const [mobileActions, setMobileActions] = useState<MobileAction[]>([]);
  const registerMobileAction = useCallback((action: MobileAction) => {
    setMobileActions((list) => [...list, action]);
    return () => setMobileActions((list) => list.filter((a) => a.id !== action.id));
  }, []);
  const [pageShortcuts, setPageShortcuts] = useState<PageShortcut[]>([]);
  const [pageFigures, setPageFigures] = useState<PageFigure[]>([]);
  const [pagePagination, setPagePagination] = useState<PagePaginationState | null>(null);
  const [footerActionsSlot, setFooterActionsSlot] = useState<HTMLDivElement | null>(null);
  const [footerContextSlot, setFooterContextSlot] = useState<HTMLDivElement | null>(null);
  const [newLabel, setNewLabel] = useState<string | null>(null);
  const [navBadges, setNavBadges] = useState<Record<string, number>>({});

  return (
    <ListFilterNavigationProvider>
    <OrgContext.Provider value={org}>
      <HeaderSlotContext.Provider value={slot}>
      <HeaderSearchSlotContext.Provider value={searchSlot}>
      <HeaderTitleContext.Provider value={setTitle}>
      <HeaderCrumbContext.Provider value={setCrumb}>
      <PanelTopContext.Provider value={setPanelTop}>
      <PanelCardContext.Provider value={setPanelCard}>
      <MobileActionsContext.Provider value={registerMobileAction}>
      <PageShortcutsContext.Provider value={setPageShortcuts}>
      <PageFiguresContext.Provider value={setPageFigures}>
      <PagePaginationContext.Provider value={setPagePagination}>
      <FooterActionsContext.Provider value={footerActionsSlot}>
      <FooterContextContext.Provider value={footerContextSlot}>
      <PageNewActionContext.Provider value={setNewLabel}>
      <NavBadgesSetContext.Provider value={setNavBadges}>
      <NavBadgesContext.Provider value={navBadges}>
      <OpenSearchContext.Provider value={() => setSearchOpen(true)}>
      {/* Con una columna lateral fija abierta (--assign-w), toda la interfaz, encabezado incluido, se empuja a la izquierda. */}
      <div className="fixed inset-0 flex flex-col bg-layer-2 lg:pr-(--assign-w,0rem) lg:transition-[padding] lg:duration-200 lg:ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:lg:transition-none print:static print:block print:bg-transparent">
      <TopBar expanded={panelOpen} onToggle={() => setPanelOpen((v) => !v)} mod={mod} orgSwitcher={orgSwitcher} crumb={crumb} onSearch={() => setSearchOpen(true)} home={home} />
      <CommandPalette org={org} open={searchOpen} onOpenChange={setSearchOpen} />
      <div className="flex h-0 min-h-0 flex-1 gap-1 md:pr-3 md:pb-3 print:block print:h-auto print:p-0">
        {/* Escritorio: barra lateral principal, sobre el lienzo, que se pliega a íconos y lleva las subsecciones de cada módulo. */}
        <Sidebar expanded={panelOpen} account={account} />

        {/* Contenido: una tarjeta con el encabezado, las partes del proceso abierto y la página. El pie (cifras, atajos y
            paginación) flota sobre su borde inferior. */}
        <div className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden print:overflow-visible print:rounded-none print:border-0", home ? "bg-transparent" : "bg-background md:rounded-xl md:border")}>
          <div className={home ? "md:hidden" : "contents"}>
          <SectionHeader
            setSlot={setSlot}
            setSearchSlot={setSearchSlot}
            title={title}
            info={panelCard?.head}
            icon={panelCard?.icon}
            leading={
              <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 md:hidden"
                    aria-label="Abrir menú"
                  />
                }
              >
                <HugeiconsIcon icon={Menu01Icon} className="size-5" />
              </SheetTrigger>
              <SheetContent
                side="left"
                showCloseButton={false}
                className="w-[82vw]! max-w-80! gap-0 p-0"
              >
                <SheetTitle className="sr-only">Menú</SheetTitle>
                <MobileNav
                  account={account}
                  orgSwitcher={orgSwitcher}
                  panelTop={panelTop}
                  card={panelCard}
                  onNavigate={() => setMobileOpen(false)}
                />
              </SheetContent>
            </Sheet>
            }
          >
            <SectionTabs trailing={panelCard?.tail} />
          </SectionHeader>
          </div>
          <main
            className={cn(
              "flex-1 overflow-y-auto print:overflow-visible",
              !home && "md:pb-(--footer-height)",
              // Deja el final del contenido por encima de la barra de contexto del móvil.
              mobileBarHasContent(pageFigures, pagePagination, mobileActions) && "max-md:pb-[calc(5rem+env(safe-area-inset-bottom))]",
            )}
          >
            {children}
          </main>
          {!home && <Footer
            setActionsSlot={setFooterActionsSlot}
            setContextSlot={setFooterContextSlot}
            newLabel={newLabel}
            pageShortcuts={pageShortcuts}
            pageFigures={pageFigures}
            pagePagination={pagePagination}
          />}
        </div>
      </div>
      <MobileBar figures={pageFigures} pagination={pagePagination} actions={mobileActions} />
      </div>
      </OpenSearchContext.Provider>
      </NavBadgesContext.Provider>
      </NavBadgesSetContext.Provider>
      </PageNewActionContext.Provider>
      </FooterContextContext.Provider>
      </FooterActionsContext.Provider>
      </PagePaginationContext.Provider>
      </PageFiguresContext.Provider>
      </PageShortcutsContext.Provider>
      </MobileActionsContext.Provider>
      </PanelCardContext.Provider>
      </PanelTopContext.Provider>
      </HeaderCrumbContext.Provider>
      </HeaderTitleContext.Provider>
      </HeaderSearchSlotContext.Provider>
      </HeaderSlotContext.Provider>
    </OrgContext.Provider>
    </ListFilterNavigationProvider>
  );
}

