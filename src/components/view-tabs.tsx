"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { FolderTabs } from "@/components/folder-tabs";
import { NavPending, PendingSwap, useNavRun } from "@/components/filter-pending";
import { TableSkeleton } from "@/components/table-skeleton";

export type ViewTab = { key: string; label: string; count?: number };

// Pestañas de una pantalla con varias vistas (Entregas, Compras): la vista viaja en la dirección (?vista=), el servidor entrega solo la
// activa, y al cambiar se quitan los filtros de la otra (búsqueda, fechas y página). La primera vista es la de entrada y no lleva ?vista=.
export function ViewTabs({ label, views, active, children }: { label: string; views: ViewTab[]; active: string; children: React.ReactNode }) {
  return (
    <NavPending>
      <Inner label={label} views={views} active={active}>{children}</Inner>
    </NavPending>
  );
}

function Inner({ label, views, active, children }: { label: string; views: ViewTab[]; active: string; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const run = useNavRun();
  // La pestaña tocada se marca de inmediato, sin esperar al servidor; se suelta cuando llega la nueva.
  const [target, setTarget] = useState<string | null>(null);
  const [seen, setSeen] = useState(active);
  if (seen !== active) {
    setSeen(active);
    setTarget(null);
  }
  function select(key: string) {
    if (key === (target ?? active)) return;
    setTarget(key);
    run(() => router.replace(key === views[0].key ? pathname : `${pathname}?vista=${key}`, { scroll: false }), { instant: true });
  }
  return (
    <>
      <FolderTabs label={label} tabs={views} activeKey={target ?? active} onSelect={select} />
      <PendingSwap fallback={<TableSkeleton rows={8} cols={6} />}>{children}</PendingSwap>
    </>
  );
}
