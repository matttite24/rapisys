"use client";

import { useSupplyFilter } from "@/components/use-supply-filter";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { claimRightPanel, setRightPanelOpen, useMobileScreen, useOnRightPanelClaimed } from "@/components/use-side-panel";
import { useMobileAction } from "@/components/mobile-bar";
import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { HugeiconsIcon } from "@hugeicons/react";
import { ListInfo } from "@/components/contract-list-info";
import { ListTabs } from "@/components/contract-list-tabs";
import type { ListView } from "@/components/contract-lists-model";
import { InlineSearch } from "@/components/inline-search";
import { PageSection } from "@/components/page-section";
import { DeliveryActions } from "@/components/delivery-sheet";
import { ReconcilePanel } from "@/components/reconcile-panel";
import { HeaderSlot } from "@/components/header-action";
import { PageFigures, PageFooterActions, PagePagination, type PageFigure } from "@/components/page-shortcuts";
import { useReconcile, type OptimisticAssign } from "@/components/use-reconcile";
import { STATE, type SupplyState } from "@/components/supply-progress";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LINES_PAGE_SIZE } from "@/lib/contracts";
import { formatCents } from "@/lib/money";
import { removeLine } from "@/lib/contract-actions";
import { toast } from "sonner";
import type { LineAsset } from "@/components/line-asset-picker";
import { DEFAULT_SUPPLY_COLUMNS, useSupplyColumns, type SupplyColumn } from "@/components/supply-columns";
import { SupplyList, SupplyListSkeleton } from "@/components/supply-list";
import { AddLineButton, SupplyAddLine } from "@/components/supply-add-line";
import { cn } from "@/lib/utils";

// Columnas que caben en el teléfono.
const MOBILE_COLS: Set<SupplyColumn> = new Set<SupplyColumn>(["quantity", "state"]);
import { Cancel01Icon, PackageMovingIcon } from "@hugeicons/core-free-icons";

export type SupplyLine = {
  id: string;
  listId: string;
  n: number;
  partNumber: string;
  // Código interno de la línea (segundo código); se muestra como chip.
  internalCode: string;
  // Medida, tipo u otro dato interno de la línea.
  reference: string;
  description: string;
  quantity: number;
  unit: string;
  reserved: number;
  purchased: number;
  delivered: number;
  costCents: number | null;
  // Activo asignado a la línea (null: ninguno todavía).
  asset: LineAsset;
  // Precio referencial TOTAL de la línea (sin IVA): lo que paga el proceso por ella.
  referenceCents: number | null;
  state: SupplyState;
  // Lo asignado a esta línea (productos de la bodega o reservados por llegar), en el orden en que se asignó.
  assigned: { name: string; code: string; quantity: number; kind: "bodega" | "compra"; costCents: number | null }[];
};

// La línea tal como quedará tras las asignaciones en curso (el estado se estima; el servidor lo confirma).
function applyPending(line: SupplyLine, pending: { lineId: string; patch: OptimisticAssign }[]): SupplyLine {
  const mine = pending.filter((p) => p.lineId === line.id);
  if (!mine.length) return line;
  let { reserved, purchased } = line;
  const assigned = [...line.assigned];
  for (const { patch } of mine) {
    if (patch.how === "bodega") reserved += patch.qty;
    else purchased += patch.qty;
    assigned.push({ name: patch.name, code: patch.code, quantity: patch.qty, kind: patch.how === "bodega" ? "bodega" : "compra", costCents: null });
  }
  const covered = reserved + purchased + line.delivered;
  const state: SupplyState = line.state === "delivered" ? line.state : covered >= line.quantity ? (purchased > 0 ? "purchased" : "in_stock") : "partial";
  return { ...line, reserved, purchased, assigned, state };
}

// Orden de los filtros: del ciclo de una línea, de nada asignado a entregado.
const STATE_ORDER: SupplyState[] = ["pending", "quoted", "purchased", "partial", "in_stock", "delivered"];

export type { SupplyState };

// Filtro por estado como chip: relleno cuando está activo, con borde cuando no.
const CHIP = (active: boolean) =>
  cn(
    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
    active ? "border-foreground bg-foreground text-background" : "bg-background text-muted-foreground hover:border-foreground/40 hover:text-foreground",
  );

export function SupplyBoard({
  org,
  contractId,
  lists,
  lines: serverLines,
  counts,
  activeId,
  page: serverPage,
  total: serverTotal,
  q,
  estado: serverState,
  basePath,
  canAct,
  money,
}: {
  org: string;
  contractId: string;
  lists: ListView[];
  lines: SupplyLine[];
  counts: Record<SupplyState, number>;
  activeId: string | null;
  page: number;
  total: number;
  q: string;
  estado: SupplyState | "";
  basePath: string;
  canAct: boolean;
  // Entregas ya registradas en el proceso.
  // Valor del proceso (con IVA) y costo de lo ya cubierto, para la barra de abajo.
  money: { totalCents: number; vatRate: number; coveredCents: number; unknown: number } | null;
}) {
  const router = useRouter();
  const filter = useSupplyFilter({
    lines: serverLines, total: serverTotal, page: serverPage, estado: serverState,
    counts, activeId, q, basePath,
  });
  const { lines: baseLines, total, page, estado } = filter;
  // Asignaciones en curso: la fila de la línea las muestra al instante y el servidor las confirma después.
  const [pending, setPending] = useState<{ id: number; lineId: string; patch: OptimisticAssign }[]>([]);
  const pendingId = useRef(0);
  const lines = useMemo(() => (pending.length ? baseLines.map((l) => applyPending(l, pending)) : baseLines), [baseLines, pending]);
  // Llegaron datos nuevos del servidor: ya incluyen lo asignado.
  const [seenLines, setSeenLines] = useState(serverLines);
  if (seenLines !== serverLines) {
    setSeenLines(serverLines);
    if (pending.length) setPending([]);
  }
  const [navigating, startNav] = useTransition();
  // La lista elegida se marca al instante; las líneas llegan cuando responde el servidor.
  const [shownActiveId, setShownActiveId] = useOptimistic(activeId);
  const active = lists.find((l) => l.id === shownActiveId) ?? lists[0] ?? null;
  const loaded = lists.find((l) => l.id === activeId) ?? lists[0] ?? null;
  const switching = active?.id !== loaded?.id;
  const [selectedLine, setSelectedLine] = useState<SupplyLine | null>(null);
  const selectedId = selectedLine?.id ?? null;
  // Panel de conciliación (derecha). Con una línea de factura elegida, tocar una fila de esta tabla le reserva.
  const [addOpen, setAddOpen] = useState(false);
  const rc = useReconcile(org, contractId, {
    assigning(lineId, patch) {
      const id = ++pendingId.current;
      setPending((p) => [...p, { id, lineId, patch }]);
      // Por si el servidor no devuelve datos nuevos (red caída), no se queda mostrando algo que no existe.
      const timer = setTimeout(() => setPending((p) => p.filter((x) => x.id !== id)), 15000);
      return () => { clearTimeout(timer); setPending((p) => p.filter((x) => x.id !== id)); };
    },
  });
  // Conserva el historial abierto si guardar una gestión saca la línea del filtro Pendiente.
  const focus = lines.find((l) => l.id === selectedId) ?? (selectedLine?.listId === loaded?.id ? selectedLine : null);
  const [closing, setClosing] = useState(false);
  // Sube al limpiar para que el campo de búsqueda se vacíe (no depende del texto, así no pierde el cursor al escribir).
  const [searchReset, setSearchReset] = useState(0);
  // Líneas con sus productos asignados desplegados; por defecto todas contraídas.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Columnas opcionales que la persona eligió ver (recordadas en su navegador).
  const columns = useSupplyColumns();
  // En el teléfono solo caben lo esencial: cantidad y estado (sin elegir columnas).
  const mobile = useMobileScreen();
  const cols = mobile ? MOBILE_COLS : columns.cols;
  function toggleExpanded(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  // Ancho que la columna del panel le quita a toda la interfaz (el shell lo aplica como relleno a la derecha); se anima con el panel.
  const panelShown = rc.open && !closing;
  useEffect(() => {
    document.documentElement.style.setProperty("--assign-w", panelShown ? "32rem" : "0rem");
    setRightPanelOpen(panelShown);
    return () => {
      document.documentElement.style.removeProperty("--assign-w");
      setRightPanelOpen(false);
    };
  }, [panelShown]);

  // La columna de asignar activo ocupa el mismo lugar: si se abre, esta se cierra (con aviso, por si había algo a medias).
  useEffect(() => {
    if (rc.open) claimRightPanel("reconcile");
  }, [rc.open]);
  useOnRightPanelClaimed("reconcile", () => {
    if (!rc.open) return;
    rc.hide();
    setSelectedLine(null);
    setClosing(false);
    toast.info("Se cerró el panel de Abastecimiento para asignar el activo.");
  });

  // Se deja correr la animación de salida antes de quitar el panel.
  function closePanel() {
    setClosing(true);
    setTimeout(() => {
      rc.hide();
      setSelectedLine(null);
      setClosing(false);
    }, 200);
  }
  // La línea abierta se quita desde el pie del panel.
  const [removing, startRemove] = useTransition();
  function removeFocused() {
    if (!focus) return;
    const id = focus.id;
    startRemove(async () => {
      const res = await removeLine(org, contractId, id);
      if (res?.error) return void toast.error(res.error);
      closePanel();
      router.refresh();
    });
  }
  // Abre o cierra el panel sin tocar una línea. Con el proceso en ejecución abre directo en Facturas: ahí se agregan items.
  // En el móvil «Abastecer» va en la barra de abajo, junto a «Generar entrega».
  useMobileAction({ label: "Abastecer", icon: PackageMovingIcon, onClick: () => togglePanel(), inline: true, primary: true });
  function togglePanel() {
    if (panelShown) return closePanel();
    rc.unpick();
    setSelectedLine(null);
    rc.show();
    if (canAct) rc.setSource("facturas");
  }

  function go(next: { lista?: string; q?: string; estado?: string; page?: number }) {
    const sp = new URLSearchParams();
    sp.set("lista", next.lista ?? loaded?.id ?? "");
    const nq = next.q ?? q;
    const ne = next.estado ?? estado;
    if (nq) sp.set("q", nq);
    if (ne) sp.set("estado", ne);
    if (next.page && next.page > 1) sp.set("page", String(next.page));
    const href = `${basePath}?${sp}`;
    const sameList = (next.lista ?? loaded?.id) === loaded?.id;
    if (sameList && nq === q && !next.page && filter.select(ne as SupplyState | "", href)) return;
    startNav(() => {
      if (next.lista) setShownActiveId(next.lista);
      router.push(href, { scroll: false });
    });
  }

  if (lists.length === 0) {
    return (
      <PageSection label="Sin listas">
        <p className="max-w-xl text-muted-foreground">
          Este proceso aún no tiene listas de referencia. Crea una en <strong className="text-foreground">Listas</strong>{" "}
          para empezar a abastecer.
        </p>
      </PageSection>
    );
  }

  const listCounts: Record<string, number> = {};
  for (const l of lists) listCounts[l.id] = l.count;
  // La próxima línea por atender: la primera a la que aún le falta cubrir algo.
  const totalLines = counts.pending + counts.quoted + counts.partial + counts.purchased + counts.in_stock + counts.delivered;

  // Valor del proceso sin IVA contra el costo de lo cubierto: cuánto falta por cubrir.
  const figures: PageFigure[] = [];
  if (money) {
    const net = Math.round((money.totalCents * 100) / (100 + money.vatRate));
    const left = net - money.coveredCents;
    figures.push(
      { desktopOnly: true, label: "Contrato", value: formatCents(money.totalCents) },
      { desktopOnly: true, label: "Sin IVA", value: formatCents(net) },
      { desktopOnly: true, label: "Cubierto", value: formatCents(money.coveredCents), note: money.unknown > 0 ? `+${money.unknown} sin costo` : undefined },
      left >= 0 ? { desktopOnly: true, label: "Falta", value: formatCents(left), tone: "warn" } : { desktopOnly: true, label: "Excede", value: formatCents(-left), tone: "warn" },
    );
  }

  // La página ocupa todo el alto: solo el contenido de la tabla se desplaza; pestañas, datos del activo, buscador, filtros y
  // cabecera de columnas se quedan quietos.
  return (
    // En escritorio el tablero llega hasta el borde inferior, por debajo del pie translúcido: el relleno inferior de la página
    // (la altura del pie) se cubre con un alto mayor y un margen negativo igual, y la lista deja ese mismo espacio libre al
    // final. Así las filas pasan bajo la barra (se ven desenfocadas, como en las demás secciones) y la página no se desplaza.
    <div className="h-full md:-mb-(--footer-height) md:h-[calc(100%+var(--footer-height))]">
    <div className="flex h-full min-w-0 flex-col">
      <PageFigures figures={figures} />
      <PagePagination
        basePath={basePath}
        page={page}
        total={total}
        size={LINES_PAGE_SIZE}
        params={{ lista: loaded?.id ?? "", ...(q ? { q } : {}), ...(estado ? { estado } : {}) }}
      />
      {/* Abastecer, en el encabezado: abre el panel sin elegir una línea (con el proceso en ejecución, desde ahí se agregan
          items). Se oculta con un fundido mientras el panel ocupa esa parte del encabezado. */}
      <HeaderSlot>
        <div
          inert={panelShown}
          className={cn(
            "flex items-center transition-opacity max-md:hidden ease-out motion-reduce:transition-none",
            panelShown ? "pointer-events-none opacity-0 duration-75" : "opacity-100 delay-200 duration-150",
          )}
        >
          <Button type="button" variant="brand" className="gap-2 px-4" aria-pressed={panelShown} onClick={togglePanel}>
            <HugeiconsIcon icon={PackageMovingIcon} className="size-4" />
            Abastecer
          </Button>
        </div>
      </HeaderSlot>
      <PageFooterActions desktopOnly>
        <span aria-live="polite" className="whitespace-nowrap text-sm text-muted-foreground">
          <span className="num">{q || estado ? `${total} de ${totalLines}` : totalLines}</span> líneas
        </span>
      </PageFooterActions>
      <ListTabs
        lists={lists}
        counts={listCounts}
        activeId={active?.id ?? null}
        onSelect={(id) => go({ lista: id, q: "", estado: "" })}
        trailing={
          loaded && (
            <DeliveryActions
              org={org}
              contractId={contractId}
              listId={loaded.id}
              listName={loaded.name}
              canAct={canAct}
              ready={counts.in_stock}
              hidden={panelShown}
            />
          )
        }
      />
      {loaded && (
        <ListInfo
          key={loaded.id}
          org={org}
          contractId={contractId}
          list={loaded}
          lineCount={loaded.count}
          canEdit={false}
          editing={false}
          onEdit={() => {}}
        />
      )}

      <section className="flex min-h-0 flex-1 flex-col">
        {/* Móvil: las cifras del contrato, en una fila que se desplaza (en la barra de abajo no caben junto a las acciones). */}
        {figures.length > 0 && (
          <dl className="flex shrink-0 items-baseline gap-5 overflow-x-auto px-4 py-2 text-xs [scrollbar-width:none] md:hidden [&::-webkit-scrollbar]:hidden">
            {figures.map((f) => (
              <div key={f.label} className="flex shrink-0 items-baseline gap-1.5">
                <dt className="text-muted-foreground">{f.label}</dt>
                <dd className={cn("num text-sm font-semibold", f.tone === "warn" ? "text-destructive" : "text-foreground")}>{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {/* Búsqueda (un botón que se abre en la fila) y filtros por estado, con su recuento (de líneas). */}
        <div className="flex shrink-0 items-center gap-2 px-6 py-2">
          {/* La clave no incluye el texto: si cambiara al buscar, el campo se recrearía y perdería el cursor a cada pausa. */}
          <InlineSearch
            key={`${loaded?.id}:${searchReset}`}
            q={q}
            onSearch={(next) => go({ q: next })}
            label="Buscar en la lista"
            placeholder="Buscar línea…"
          />
          <div role="group" aria-label="Filtrar por estado" className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto [scrollbar-width:none]">
          <button type="button" aria-pressed={estado === ""} onClick={() => go({ estado: "" })} className={CHIP(estado === "")}>
            Todas
            <span className="num text-xs opacity-70">{totalLines}</span>
          </button>
          {STATE_ORDER.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={estado === s}
              onClick={() => go({ estado: estado === s ? "" : s })}
              className={cn(CHIP(estado === s), counts[s] === 0 && estado !== s && "opacity-60")}
            >
              <span aria-hidden className={cn("size-2 rounded-full", STATE[s].dot)} />
              {STATE[s].label}
              <span className="num text-xs opacity-70">{counts[s]}</span>
            </button>
          ))}
          </div>
          {lines.some((l) => l.assigned.length > 0) && (
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0 max-md:hidden"
              onClick={() => {
                const withProducts = lines.filter((l) => l.assigned.length > 0).map((l) => l.id);
                const allOpen = withProducts.every((id) => expanded.has(id));
                setExpanded(allOpen ? new Set() : new Set(withProducts));
              }}
            >
              {lines.filter((l) => l.assigned.length > 0).every((l) => expanded.has(l.id)) ? "Contraer" : "Expandir"}
            </Button>
          )}
          {(q || estado) && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
              aria-label="Limpiar filtros"
              title="Limpiar filtros"
              onClick={() => {
                setSearchReset((n) => n + 1);
                go({ q: "", estado: "" });
              }}
            >
              <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
            </Button>
          )}
          {canAct && loaded && (
            <AddLineButton open={addOpen} onToggle={() => setAddOpen((v) => !v)} listName={loaded.name} />
          )}
        </div>

        {canAct && loaded && addOpen && <SupplyAddLine org={org} contractId={contractId} listId={loaded.id} />}


        {/* Las consultas al servidor muestran la estructura de la tabla; los filtros locales son inmediatos. */}
        {switching || navigating ? (
          <SupplyTableSkeleton cols={cols} rows={Math.min(8, Math.max(3, switching ? (active?.count ?? 5) : lines.length))} />
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col">
            {lines.length === 0 ? (
              q || estado ? (
                <EmptyState image={NO_RESULTS_IMAGE}>Ninguna línea coincide con el filtro.</EmptyState>
              ) : (
                <p className="p-6 text-muted-foreground">Esta lista no tiene líneas.</p>
              )
            ) : (
              <SupplyList
                org={org}
                contractId={contractId}
                canAct={canAct}
                lines={lines}
                cols={cols}
                columns={mobile ? undefined : columns}
                expanded={expanded}
                selectedId={selectedId}
                onToggle={toggleExpanded}
                onSelect={(l) => {
                  if (selectedId === l.id && rc.open) return;
                  rc.unpick();
                  setSelectedLine(l);
                  rc.show();
                }}
              />
            )}
          </div>
        )}
      </section>

    </div>
    {rc.open && (
      <ReconcilePanel
        rc={rc}
        org={org}
        contractId={contractId}
        focus={focus}
        canAct={canAct}
        vatRate={money?.vatRate}
        closing={closing}
        addToListId={canAct && loaded ? loaded.id : undefined}
        onRemove={canAct ? removeFocused : undefined}
        removing={removing}
        onClose={closePanel}
      />
    )}
    </div>
  );
}

function SupplyTableSkeleton({ rows = 6, cols = DEFAULT_SUPPLY_COLUMNS }: { rows?: number; cols?: Set<SupplyColumn> }) {
  return <SupplyListSkeleton rows={rows} cols={cols} />;
}

// Estructura de la pantalla mientras llegan los datos.
export function SupplySkeleton() {
  return (
    <div role="status" aria-label="Cargando abastecimiento">
      <div className="flex h-12 items-center gap-6 border-b px-6">
        <Skeleton className="size-5" />
        {[36, 28, 32].map((w, i) => (
          <Skeleton key={i} className="h-4" style={{ width: `${w * 4}px` }} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-6 py-2">
        <Skeleton className="size-8 rounded-lg" />
        {[10, 16, 14, 14, 16].map((w, i) => (
          <Skeleton key={i} className="h-7 rounded-full" style={{ width: `${w * 0.25}rem` }} />
        ))}
      </div>
      <SupplyTableSkeleton />
    </div>
  );
}
