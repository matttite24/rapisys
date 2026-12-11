"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { FolderTabs } from "@/components/folder-tabs";
import { NavPending, PendingSwap, useNavRun } from "@/components/filter-pending";
import { FiguresSkeleton, TableSkeleton } from "@/components/table-skeleton";
import { PageFigures, type PageFigure } from "@/components/page-shortcuts";

// `count` va solo cuando es barato de calcular: la pestaña de remanentes lo muestra únicamente al abrirla.
export type ProfitTab = { key: string; label: string; count?: number };

// Pestañas de la revisión, con forma de carpeta. La pestaña viaja en la dirección (?pestana=) y el servidor entrega solo
// el contenido de la activa: cambiarla pide únicamente esa pestaña. Cada entrega se abre desde la Lista de entregas.
export function ProfitTabs(props: Parameters<typeof ProfitTabsInner>[0]) {
  // El cambio de pestaña pide solo esa pestaña al servidor: mientras llega, se ve el esqueleto en lugar del contenido anterior.
  return (
    <NavPending>
      <ProfitTabsInner {...props} />
    </NavPending>
  );
}

function ProfitTabsInner({
  tabs,
  activeKey,
  top,
  toolbar,
  figures,
  children,
}: {
  tabs: ProfitTab[];
  activeKey: string;
  top?: React.ReactNode;
  // Fila bajo las pestañas: qué información contiene la pestaña activa y sus acciones (por ejemplo «Exportar»), porque cada una tiene las suyas.
  toolbar?: { title: string; description: string; actions?: React.ReactNode };
  figures: PageFigure[];
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const run = useNavRun();
  // La pestaña tocada se marca de inmediato, sin esperar al servidor; se suelta cuando llega la nueva.
  const [target, setTarget] = useState<string | null>(null);
  const [seen, setSeen] = useState(activeKey);
  if (seen !== activeKey) {
    setSeen(activeKey);
    setTarget(null);
  }
  function select(key: string) {
    if (key === (target ?? activeKey)) return;
    setTarget(key);
    run(() => router.replace(`${pathname}?pestana=${encodeURIComponent(key)}`, { scroll: false }));
  }
  const current = tabs.find((t) => t.key === (target ?? activeKey)) ?? tabs[0];

  return (
    <>
      <FolderTabs
        label="Revisión por gastos y entregas"
        tabs={tabs.map((t) => ({ key: t.key, label: t.label, count: t.count }))}
        activeKey={current?.key}
        onSelect={select}
      />
      {/* Las cifras del pie no se desmontan mientras carga: así el pie no parpadea. */}
      <PageFigures figures={figures} />
      <PendingSwap fallback={<><FiguresSkeleton count={Math.min(4, Math.max(2, figures.length))} /><TableSkeleton rows={8} cols={6} /></>}>
        {toolbar && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
            <div className="min-w-0 flex-1 basis-64">
              <h2 className="text-sm font-semibold">{toolbar.title}</h2>
              <p className="text-sm text-muted-foreground">{toolbar.description}</p>
            </div>
            {toolbar.actions && <div role="toolbar" aria-label="Acciones de la pestaña" className="flex shrink-0 items-center gap-2">{toolbar.actions}</div>}
          </div>
        )}
        {top}
        <div>{children}</div>
      </PendingSwap>
    </>
  );
}
