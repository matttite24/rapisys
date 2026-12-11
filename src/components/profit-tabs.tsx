"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { FolderTabs } from "@/components/folder-tabs";
import { NavPending, PendingSwap, useNavRun } from "@/components/filter-pending";
import { FiguresSkeleton, TableSkeleton } from "@/components/table-skeleton";
import { PageFigures, type PageFigure } from "@/components/page-shortcuts";
import { useOpenTabs } from "@/components/use-open-tabs";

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
  scope,
  openable,
  top,
  toolbar,
  figures,
  children,
}: {
  // Pestañas fijas (la lista de entregas).
  tabs: ProfitTab[];
  // Pestaña abierta ahora: una fija o el id de una entrega abierta.
  activeKey: string;
  // Proceso al que pertenecen las pestañas abiertas (se recuerdan en este navegador) y las entregas que se pueden abrir como pestaña.
  scope: string;
  openable: { id: string; label: string }[];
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
    run(() => router.replace(`${pathname}?pestana=${encodeURIComponent(key)}`, { scroll: false }), { instant: true });
  }
  // Las entregas abiertas son pestañas junto a la lista, en el orden en que se abrieron; la que se abre desde la lista se suma sola.
  const fixed = new Set(tabs.map((t) => t.key));
  // Se usa la pestaña ya tocada (no la de la dirección): al cerrar la abierta, mientras la dirección todavía no cambia, no se vuelve a sumar.
  const shown = target ?? activeKey;
  const { open, close } = useOpenTabs(scope, openable.map((o) => o.id), fixed.has(shown) ? undefined : shown);
  const label = new Map(openable.map((o) => [o.id, o.label]));
  const all = [...tabs.map((t) => ({ ...t, closable: false })), ...open.map((id) => ({ key: id, label: label.get(id) ?? id, count: undefined as number | undefined, closable: true }))];
  function closeTab(key: string) {
    close(key);
    // Cerrar la que está abierta vuelve a la lista.
    if (key === shown) select(tabs[0].key);
  }

  return (
    <>
      <FolderTabs
        label="Entregas de utilidad"
        tabs={all}
        activeKey={shown}
        onSelect={select}
        onClose={open.length ? closeTab : undefined}
        closeHint="Cerrar la entrega (sigue en la lista)"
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
