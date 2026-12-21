"use client";

import { LineQuotations } from "@/components/line-quotations";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ConfirmTap } from "@/components/confirm-tap";
import { PageShortcuts } from "@/components/page-shortcuts";
import { Cancel01Icon, Delete02Icon, PackageMovingIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { SupplyLine } from "@/components/supply-board";
import { NEW_LINE, type Reconcile } from "@/components/use-reconcile";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatCents } from "@/lib/money";
import { getLineSupply, type SourceView } from "@/lib/supply-actions";
import { cn } from "@/lib/utils";
import { Target } from "@/components/reconcile-shared";
import { PanelError } from "@/components/reconcile-parts";
import { InvoiceMode, ServiceMode } from "@/components/reconcile-invoices";
import { StockMode } from "@/components/reconcile-stock";
import { LineEditor } from "@/components/line-editor";
import { AssignedView } from "@/components/reconcile-assigned";
import { PanelRefreshButton } from "@/components/panel-refresh-button";
import { setRightPanelOpen } from "@/components/use-side-panel";

// Panel «Abastecimiento»: se abre a la derecha de la tabla al tocar una línea del proceso (esa línea es el destino).
// De arriba abajo: el nombre de la línea, la fuente (Facturas o Bodega), la factura elegida, el buscador y la lista.
// Al pie, la línea con lo ya cubierto (y Liberar) y el botón para cambiar de fuente.
export function ReconcilePanel({
  rc,
  org,
  contractId,
  focus,
  addToListId,
  onRemove,
  removing,
  vatRate,
  canAct,
  closing,
  onClose,
}: {
  rc: Reconcile;
  org: string;
  contractId: string;
  focus: SupplyLine | null;
  // Lista a la que se agregan líneas nuevas desde Facturas y Bodega (sin línea abierta).
  addToListId?: string;
  // La línea abierta se puede quitar desde el pie.
  onRemove?: () => void;
  // IVA del proceso (%), para calcular el precio con IVA de las cotizaciones.
  vatRate?: number;
  removing?: boolean;
  canAct: boolean;
  closing: boolean;
  onClose: () => void;
}) {
  const target: Target | null = focus ? { id: focus.id, open: Math.max(0, focus.quantity - focus.reserved - focus.purchased), description: focus.description } : null;
  // Sin línea abierta, lo elegido crea su propia línea en la lista.
  const addTarget: Target | null = !focus && addToListId ? { id: NEW_LINE, open: Number.MAX_SAFE_INTEGER, addToListId } : null;
  // Lo ya asignado a la línea abierta: es lo primero que muestra el panel.
  const [supply, setSupply] = useState<{ lineId: string; version: number; rows?: SourceView[]; error?: string } | null>(null);
  const [supplyRetry, setSupplyRetry] = useState(0);
  const focusId = focus?.id;
  const activeSupply = supply?.lineId === focusId && supply?.version === rc.version ? supply : null;
  const sources = activeSupply?.rows ?? null;

  // Esc cierra el panel. Si hay un producto elegido o una revisión abierta, ese Esc lo atiende la lista y no llega aquí:
  // primero se quita lo elegido y el siguiente Esc cierra. No actúa dentro de un diálogo ni si otro control ya lo usó.
  const closeRef = useRef(onClose);
  // Mientras se asigna una factura completa, el navegador avisa si se intenta cerrar o recargar la pestaña.
  const bulking = !!rc.bulk;
  useEffect(() => {
    if (!bulking) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [bulking]);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.target instanceof HTMLElement && e.target.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      e.preventDefault();
      closeRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const coveredQty = focus ? (sources?.reduce((sum, x) => sum + x.quantity, 0) ?? focus.reserved + focus.purchased) : 0;
  useEffect(() => {
    if (!focusId) return;
    let alive = true;
    void getLineSupply(focusId).then((rows) => {
      if (alive) setSupply({ lineId: focusId, version: rc.version, rows });
    }).catch(() => {
      if (alive) setSupply({ lineId: focusId, version: rc.version, error: "No se pudieron cargar los productos asignados." });
    });
    return () => { alive = false; };
  }, [focusId, rc.version, supplyRetry]);
  // En pantallas anchas la columna va fija, de la parte de arriba del contenido hasta el borde de abajo (por encima de la
  // barra de atajos, que reserva su ancho y termina antes).
  const panelRef = useRef<HTMLDivElement>(null);
  const [footerHeight, setFooterHeight] = useState<number | null>(null);
  // Al montarse empieza cerrado (ancho 0) y un instante después se abre, para que la entrada se anime.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const expanded = shown && !closing;
  // Empuja la interfaz (--assign-w) en el mismo cuadro en que el panel empieza a crecer: las dos animaciones van juntas.
  useEffect(() => {
    document.documentElement.style.setProperty("--assign-w", expanded ? "32rem" : "0rem");
    setRightPanelOpen(expanded);
  }, [expanded]);
  useEffect(() => () => {
    document.documentElement.style.removeProperty("--assign-w");
    setRightPanelOpen(false);
  }, []);
  useLayoutEffect(() => {
    const bar = document.querySelector<HTMLElement>("[data-layout-footer]");
    const update = () => {
      const panel = panelRef.current;
      if (!bar || !panel || window.innerWidth < 1024 || bar.getBoundingClientRect().height === 0) {
        setFooterHeight(null);
        return;
      }
      // Usa coordenadas reales: el borde del pie queda exactamente a la altura de la barra del layout.
      setFooterHeight(Math.max(0, panel.getBoundingClientRect().bottom - bar.getBoundingClientRect().top));
    };
    const observer = new ResizeObserver(update);
    if (bar) observer.observe(bar);
    if (panelRef.current) observer.observe(panelRef.current);
    update();
    window.addEventListener("resize", update);
    return () => { observer.disconnect(); window.removeEventListener("resize", update); };
  }, []);

  return (
    <>
    <aside
      aria-label="Abastecimiento"
      style={{ "--panel-w": expanded ? "32rem" : "0rem" } as React.CSSProperties}
      className={cn(
        // En pantallas anchas es una columna fija que crece desde el borde derecho (su ancho va de 0 a 32 rem) y empuja
        // la interfaz: la tabla y la barra de abajo se ajustan a la vez. El contenido no se redistribuye: tiene ancho fijo
        // y queda pegado a la derecha, así que se descubre de derecha a izquierda.
        "max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:animate-in max-lg:fade-in-0 lg:fixed lg:top-0 lg:right-0 lg:bottom-0 lg:z-30 lg:flex lg:w-(--panel-w) lg:overflow-hidden lg:transition-[width] lg:duration-200 lg:ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:lg:transition-none",
      )}
    >
     <div
       className="relative flex h-full min-h-0 w-full flex-col gap-2 max-lg:bg-layer-2 max-lg:p-3 lg:ml-auto lg:w-[32rem] lg:shrink-0 lg:gap-0 lg:pr-3 lg:pb-3"
     >
      <PageShortcuts shortcuts={[{ keys: ["Esc"], label: "Cerrar panel" }]} />
      {/* Encabezado suelto sobre el lienzo: título, lo cubierto de la línea (con el color de la marca de abastecimiento) y cerrar. */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 pl-1 lg:h-13 lg:pt-2.5 lg:pb-1.5">
        <span className="flex items-center gap-2 text-base font-semibold">
          <HugeiconsIcon icon={PackageMovingIcon} className="size-5" aria-hidden />
          Abastecimiento
        </span>
        <div className="flex items-center gap-2">
          {focus && (
            <span className="rounded-md bg-state-running-solid px-2 py-0.5 text-xs text-state-running-on">
              cubierto <span className="num font-semibold">{coveredQty}</span> de <span className="num font-semibold">{focus.quantity}</span>
            </span>
          )}
          <PanelRefreshButton onRefresh={rc.refresh} />
          <Button variant="ghost" size="icon" className="size-8 shrink-0 rounded-lg hover:bg-foreground/[0.08]" aria-label="Cerrar el panel" onClick={onClose}>
            <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
          </Button>
        </div>
      </div>

      {/* El contenido va en una sola tarjeta, como la de la página. */}
      <div
        ref={panelRef}
        style={{ paddingBottom: focus ? `calc(${footerHeight === null ? "var(--footer-height)" : `${footerHeight}px`} + 2rem)` : undefined }}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background"
      >
      {/* Fuente: pestañas simples, texto con subrayado en la activa. */}
      <div role="tablist" aria-label="Qué mostrar" className="flex shrink-0 gap-1 border-b px-2">
        {(
          [
            ["asignados", "Asignados", sources?.length ? sources.length : null],
            ["cotizaciones", "Cotizaciones", null],
            ["servicios", "Servicios", null],
            ["facturas", "Facturas", null],
            ["bodega", "Bodega", null],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={rc.source === key}
            disabled={!canAct && key !== "asignados" && key !== "cotizaciones"}
            onClick={() => rc.setSource(key)}
            className={cn(
              "relative flex h-11 items-center gap-1.5 px-3 text-sm whitespace-nowrap lg:h-15 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50",
              "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-foreground after:opacity-0",
              rc.source === key ? "font-semibold text-foreground after:opacity-100" : "font-medium text-muted-foreground transition-colors hover:text-foreground",
            )}
          >
            {label}
            {count !== null && <span className="num text-xs font-normal text-muted-foreground">{count}</span>}
          </button>
        ))}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" aria-busy={!!rc.bulk}>
      <AlertDialog open={!!rc.askAssign} onOpenChange={(o) => !o && rc.clearAskAssign()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Confirmas la asignación?</AlertDialogTitle>
            <AlertDialogDescription>{rc.askAssign?.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const go = rc.askAssign?.go;
                rc.clearAskAssign();
                go?.();
              }}
            >
              Sí, asignar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {rc.bulk && (
        <div role="status" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/80 backdrop-blur-[1px]">
          <span aria-hidden className="size-7 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
          <span className="text-sm">{rc.bulk.text}…</span>
          {rc.bulk.total > 0 && (
            <div className="flex w-56 flex-col gap-1.5">
              <Progress value={Math.round((rc.bulk.done / rc.bulk.total) * 100)} aria-label="Avance de la asignación" className="gap-0 [&_[data-slot=progress-track]]:h-2" />
              <span className="num text-center font-mono text-xs text-muted-foreground">
                {rc.bulk.done} de {rc.bulk.total} {rc.bulk.total === 1 ? "línea" : "líneas"}
              </span>
            </div>
          )}
          <span className="text-xs text-muted-foreground">No cierres esta ventana hasta que termine.</span>
        </div>
      )}
      {!focus && !(addTarget && canAct && (rc.source === "facturas" || rc.source === "servicios" || rc.source === "bodega")) ? (
        <p className="p-6 text-sm text-muted-foreground">
          {addTarget
            ? "Elige Facturas, Servicios o Bodega para agregar a la lista, o toca una línea de la tabla para asignarle productos."
            : "Toca una línea de la tabla para ver y asignarle productos."}
        </p>
      ) : focus && rc.source === "asignados" ? (
        activeSupply?.error ? (
          <PanelError message={activeSupply.error} onRetry={() => { setSupply(null); setSupplyRetry((n) => n + 1); }} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {canAct && <LineEditor org={org} contractId={contractId} line={focus} />}
            <AssignedView rc={rc} org={org} contractId={contractId} sources={sources} canAct={canAct} />
          </div>
        )
      ) : focus && rc.source === "cotizaciones" ? (
        <LineQuotations key={focus.id} org={org} contractId={contractId} lineId={focus.id} canAct={canAct} onSaved={rc.refresh} vatRate={vatRate} quantity={focus.quantity} internalCode={focus.internalCode} lineLabel={[focus.partNumber, focus.description].filter(Boolean).join(" — ")} />
      ) : !focus && rc.source !== "facturas" && rc.source !== "servicios" && rc.source !== "bodega" ? null : !canAct ? (
        <p className="p-6 text-sm text-muted-foreground">El abastecimiento se trabaja cuando el proceso está En ejecución.</p>
      ) : rc.source === "facturas" ? (
        <InvoiceMode rc={rc} target={(target ?? addTarget)!} partNumber={focus?.partNumber ?? ""} listId={addToListId} />
      ) : rc.source === "servicios" ? (
        <ServiceMode rc={rc} target={(target ?? addTarget)!} />
      ) : (
        <StockMode
          rc={rc}
          target={(target ?? addTarget)!}
          partNumber={focus?.partNumber ?? ""}
          line={focus ? { id: focus.id, description: focus.description, reference: focus.reference, partNumber: focus.partNumber, internalCode: focus.internalCode, unit: focus.unit } : undefined}
        />
      )}

      </div>

      {/* Presupuesto de la línea, sobre el pie: el precio referencial contra el costo de lo asignado, para no pasarse de lo que paga el proceso. */}
      {focus && (
        <div style={{ bottom: footerHeight ?? "var(--footer-height)" }} className="absolute inset-x-0 flex h-8 items-center gap-x-5 overflow-hidden border-t bg-background px-4 text-xs whitespace-nowrap" aria-live="polite">
          {focus.referenceCents === null ? (
            <span className="text-muted-foreground">Sin precio referencial: agrégalo en Listas para controlar el costo.</span>
          ) : (
            (() => {
              const ref = focus.referenceCents;
              const assigned = (sources ?? []).reduce((sum, x) => sum + (x.costCents === null ? 0 : Math.round(x.costCents * x.quantity)), 0);
              const unknown = (sources ?? []).filter((x) => x.costCents === null).length;
              const left = ref - assigned;
              return (
                <>
                  <span className="text-muted-foreground">
                    Precio ref. <span className="num font-medium text-foreground">{formatCents(ref)}</span>
                  </span>
                  <span className="text-muted-foreground">
                    Asignado <span className="num font-medium text-foreground">{formatCents(assigned)}</span>
                    {unknown > 0 && ` (+${unknown} sin costo)`}
                  </span>
                  {left >= 0 ? (
                    <span className="text-muted-foreground">
                      Disponible <span className="num font-medium text-foreground">{formatCents(left)}</span>
                    </span>
                  ) : (
                    <span role="alert" className="font-medium text-destructive">
                      Excede <span className="num">{formatCents(-left)}</span>
                    </span>
                  )}
                </>
              );
            })()
          )}
        </div>
      )}

      {/* Pie anclado al fondo y alineado con el borde superior real de la barra inferior. */}
      {focus && (
        <div style={{ height: footerHeight ?? "var(--footer-height)" }} className="absolute inset-x-0 bottom-0 flex flex-col justify-center border-t bg-surface-strong px-4">
          <span className={cn("truncate text-sm font-medium", onRemove && "pr-12")} title={focus.description}>
            {focus.description}
          </span>
          <span className={cn("truncate font-mono text-xs text-muted-foreground", onRemove && "pr-12")}>
            Línea {focus.n} · {focus.partNumber || "Sin n.º de parte"}
          </span>
            {onRemove && (
              <div className="absolute top-1/2 right-4 -translate-y-1/2">
              <ConfirmTap
                variant="ghost"
                size="icon"
                hintSide="top"
                disabled={removing}
                hint="Toca otra vez para quitar la línea"
                className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label={`Quitar la línea ${focus.n}`}
                onConfirm={onRemove}
              >
                <HugeiconsIcon icon={Delete02Icon} className="size-4.5" />
              </ConfirmTap>
              </div>
            )}
        </div>
      )}

      </div>
     </div>
    </aside>
    </>
  );
}
