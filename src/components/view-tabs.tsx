"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FolderTabs } from "@/components/folder-tabs";
import { NavPending, PendingSwap, useNavRun } from "@/components/filter-pending";
import { TableSkeleton } from "@/components/table-skeleton";

export type ViewTab = { key: string; label: string; count?: number | Promise<number> };

// Pestañas de una pantalla con varias vistas (Entregas, Compras): la vista viaja en la dirección (?vista=), el servidor entrega solo la
// activa, y al cambiar se quitan los filtros de la otra (búsqueda, fechas y página). La primera vista es la de entrada y no lleva ?vista=.
// La pestaña activa se lee de la dirección en el navegador: la fila no depende de los datos y se pinta de inmediato, fija, mientras la
// vista carga debajo (los contadores pueden llegar como promesas).
export function ViewTabs({ label, views, children }: { label: string; views: ViewTab[]; children: React.ReactNode }) {
  return (
    <NavPending>
      <Inner label={label} views={views}>{children}</Inner>
    </NavPending>
  );
}

function Inner({ label, views, children }: { label: string; views: ViewTab[]; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const vista = useSearchParams().get("vista");
  const active = views.some((v) => v.key === vista) ? (vista as string) : views[0].key;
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
