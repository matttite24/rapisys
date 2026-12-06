"use client";

import { RefreshButton } from "@/components/refresh-button";
import { CellHeader } from "@/components/cell-header";
import { Breadcrumbs } from "@/components/top-bar";
import { type PageFigure, type PagePaginationState, type PageShortcut } from "@/components/page-shortcuts";
import { Skeleton } from "@/components/ui/skeleton";
import { ShortcutBar } from "@/components/shortcut-bar";
import { useRightPanelOpen } from "@/components/use-side-panel";
import { useActiveModule, useCurrentNavItem } from "@/components/app-shell-nav";

export function SectionHeader({
  leading,
  setSlot,
  setSearchSlot,
  title,
  crumb,
  info,
  children,
}: {
  leading: React.ReactNode;
  setSlot: (el: HTMLElement | null) => void;
  setSearchSlot: (el: HTMLElement | null) => void;
  title: React.ReactNode;
  // Última miga que pone la pantalla (el código de una entrega…); sin ella, el nombre genérico de la ruta.
  crumb?: React.ReactNode;
  // Bajo el título de un proceso en escritorio: tipo y monto.
  info?: React.ReactNode;
  // Debajo del título, dentro del mismo encabezado y con una sola línea de base: las pestañas del proceso.
  children?: React.ReactNode;
}) {
  const { active, path } = useActiveModule();
  const currentItem = useCurrentNavItem();
  // Las migas viven en la barra superior; en móvil, que no la tiene, se ven aquí debajo del título.
  const showProcess = /^\/contratos\/[0-9a-f-]{36}/i.test(path);
  // Fuera de un proceso: la opción que se está viendo (Todos, En ejecución, Crédito…) o, sin coincidencia, el módulo.
  const sectionTitle = currentItem?.title ?? active.title;
  return (
    // Por encima de las filas fijas de las pantallas (buscadores y pestañas, z-20) para que su sombra siempre se vea, y por
    // debajo de las columnas laterales y los cajones (z-30 y más).
    <div className="relative z-[25] shrink-0 border-b print:hidden">
    <CellHeader
      className="border-b-0"
      title={showProcess ? (title ?? <Skeleton className="h-4 w-56" />) : (title ?? sectionTitle)}
      subtitle={
        showProcess ? (
          <>
            <span className="md:hidden"><Breadcrumbs crumb={crumb} /></span>
            <span className="hidden md:block">{info ?? <Skeleton className="h-3 w-44" />}</span>
          </>
        ) : undefined
      }
      leading={leading}
      center={<div ref={setSearchSlot} className="peer/c flex min-w-0 flex-[0_1_36rem] justify-center empty:hidden" />}
      action={<div ref={setSlot} className="flex items-center gap-2" />}
    />
    {children}
    </div>
  );
}

// Pie de la tarjeta de contenido: cifras, atajos y paginación de la pantalla. Flota sobre su borde inferior.
export function Footer({
  setActionsSlot,
  setContextSlot,
  newLabel,
  pageShortcuts,
  pageFigures,
  pagePagination,
}: {
  setActionsSlot: (node: HTMLDivElement | null) => void;
  setContextSlot: (node: HTMLDivElement | null) => void;
  newLabel: string | null;
  pageShortcuts: PageShortcut[];
  pageFigures: PageFigure[];
  pagePagination: PagePaginationState | null;
}) {
  // Con la columna de asignar abierta la tarjeta de contenido se estrecha: se ocultan las cifras para que quepan los atajos.
  const rightOpen = useRightPanelOpen();
  return (
    <div data-layout-footer className="absolute inset-x-0 bottom-0 z-[24] hidden h-(--footer-height) print:hidden md:flex">
      <div className="relative flex min-w-0 flex-1 border-t">
        <ShortcutBar pageShortcuts={pageShortcuts} pageFigures={rightOpen ? [] : pageFigures} pagePagination={pagePagination} setActionsSlot={setActionsSlot} setContextSlot={setContextSlot} newLabel={newLabel} leading={<RefreshButton />} />
      </div>
    </div>
  );
}
