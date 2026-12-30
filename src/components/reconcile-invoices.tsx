"use client";

import { SelectableRow } from "@/components/selectable-row";
import { FreightMark } from "@/components/freight-mark";
import { PanelLoading } from "@/components/panel-loading";
import { useEffect, useRef, useState } from "react";
import { AiMagicIcon, ArrowRight01Icon, Exchange01Icon, Invoice01Icon, CheckListIcon, Wrench01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { Reconcile } from "@/components/use-reconcile";
import { STATE } from "@/components/supply-progress";
import { Button } from "@/components/ui/button";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import type { InvoiceLine } from "@/lib/reconcile-actions";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { cn } from "@/lib/utils";
import { matchesSearch } from "@/lib/search";
import { Target, covered, lineMatches, normCode } from "@/components/reconcile-shared";
import { PanelError, SearchRow } from "@/components/reconcile-parts";
import { ItemEditButton } from "@/components/item-edit-drawer";
import { useEnterToAssign } from "@/components/use-enter-to-assign";
import { GroupBar } from "@/components/reconcile-group-bar";
import { AssignTo } from "@/components/reconcile-assign";

export function InvoiceMode({ rc, target, partNumber, listId }: { rc: Reconcile; target: Target; partNumber: string; listId?: string }) {
  useEnterToAssign(rc, target);
  const [filter, setFilter] = useState("");
  const [showCovered, setShowCovered] = useState(false);
  // Lista de facturas: por defecto solo las que aún tienen unidades disponibles.
  const [onlyAvailable, setOnlyAvailable] = useState(true);
  // Buscador de la lista de facturas: por proveedor o número.
  const [invoiceQ, setInvoiceQ] = useState("");
  const root = useRef<HTMLDivElement>(null);
  // Asignar una factura completa crea líneas en la lista: se pide confirmar para evitar un toque accidental.
  const [ask, setAsk] = useState<{ invoiceId?: string; number: string } | null>(null);
  const confirmAll = (
    <AlertDialog open={!!ask && !!listId} onOpenChange={(o) => !o && setAsk(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Asignar toda la factura {ask?.number} a la lista?</AlertDialogTitle>
          <AlertDialogDescription>
            Se crea una línea en la lista por cada producto de la factura que aún tenga unidades libres, y se asignan todas juntas. Puedes deshacerlo desde el aviso que aparece al terminar.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              const a = ask;
              setAsk(null);
              if (a && listId) void rc.addAll(listId, a.invoiceId);
            }}
          >
            Sí, asignar toda la factura
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  const invoice = rc.invoices?.find((i) => i.id === rc.invoiceId) ?? null;
  // El campo responde al instante; la lista (hasta cientos de líneas) se refiltra cuando se deja de escribir.
  const term = useDebouncedValue(filter).trim();
  const matching = (rc.lines ?? []).filter((l) => lineMatches(l, term));
  // Tres grupos: las que coinciden con el número de parte de la línea abierta, el resto por asignar, y las ya cubiertas
  // (plegadas). El teclado recorre las filas en el mismo orden en que se ven.
  const sameCode = (l: InvoiceLine) => !!partNumber && [l.code, l.sku, ...l.partNumbers].some((c) => c && normCode(c) === normCode(partNumber));
  // Los servicios de la factura van en su propio grupo, aparte de los productos.
  const suggested = matching.filter((l) => !covered(l) && !l.isService && sameCode(l));
  const others = matching.filter((l) => !covered(l) && !l.isService && !sameCode(l));
  const services = matching.filter((l) => !covered(l) && l.isService);
  const coveredLines = matching.filter(covered);
  const visible = [...suggested, ...others, ...services, ...(showCovered ? coveredLines : [])];
  const serviceCount = (rc.lines ?? []).filter((l) => l.isService).length;
  const itemCount = (rc.lines?.length ?? 0) - serviceCount;

  const pickedId = rc.picked?.id;
  useEffect(() => {
    if (pickedId) document.getElementById(`rc-line-${pickedId}`)?.scrollIntoView({ block: "nearest" });
  }, [pickedId]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || !rc.invoiceId || rc.review) {
      if (rc.review && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        rc.cancelReview();
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const at = visible.findIndex((l) => l.id === rc.picked?.id);
      const next = e.key === "ArrowDown" ? visible[at + 1] ?? (at < 0 ? visible[0] : undefined) : visible[at - 1];
      if (next) rc.pick(next);
    } else if (e.key === "Escape" && rc.picked) {
      e.preventDefault();
      e.stopPropagation();
      rc.pick(null);
    }
  }

  // Sin factura elegida: la lista completa, para elegir sin buscar.
  if (!rc.invoiceId) {
    const shownInvoices = (rc.invoices ?? []).filter((i) => (!onlyAvailable || i.available > 0) && matchesSearch([i.supplier, i.number], invoiceQ));
    return (
      rc.invoiceError ? <PanelError message={rc.invoiceError} onRetry={() => void rc.loadInvoices(true)} /> :
      rc.invoices === null ? <PanelLoading label="Cargando facturas" /> :
      <>
      {confirmAll}
      {rc.invoices.length > 0 && (
        <SearchRow label="Buscar factura" placeholder="Proveedor o número de factura" value={invoiceQ} onChange={setInvoiceQ} autoFocus />
      )}
      {rc.invoices.length > 0 && (
        <AvailableSwitch
          on={onlyAvailable}
          onChange={setOnlyAvailable}
          shown={rc.invoices.filter((i) => i.available > 0).length}
          total={rc.invoices.length}
          label="Mostrar solo las facturas con ítems disponibles"
        />
      )}
      <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
        {rc.invoices.length === 0 ? (
          <li className="px-4 py-4 text-sm text-muted-foreground">Este proceso aún no tiene facturas completas.</li>
        ) : onlyAvailable && !rc.invoices.some((i) => i.available > 0) ? (
          <li className="px-4 py-4 text-sm text-muted-foreground">Ninguna factura tiene ítems disponibles. Desactiva «Solo con disponibles» para ver todas.</li>
        ) : shownInvoices.length === 0 ? (
          <li className="px-4 py-4 text-sm text-muted-foreground">
            Ninguna factura coincide con «{invoiceQ.trim()}».{onlyAvailable && " Desactiva «Solo con disponibles» para buscar también en las agotadas."}
          </li>
        ) : (
          shownInvoices.map((i) => (
            <li key={i.id} className={cn("flex items-center gap-2 pr-3 hover:bg-accent/60", i.available === 0 && "text-muted-foreground")}>
              <button type="button" className="flex min-w-0 flex-1 flex-col gap-0.5 py-3 pl-4 text-left" onClick={() => void rc.chooseInvoice(i.id)}>
                <span className={cn("truncate text-sm font-medium", i.available === 0 && "font-normal")}>{i.supplier || "Sin proveedor"}</span>
                <span className="truncate font-mono text-xs text-muted-foreground">{i.number} · {formatIso(i.date)}</span>
                {i.freight && <FreightMark kind={i.freight} className="mt-0.5 self-start" />}
                <span className="num mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span aria-hidden className={cn("size-2 shrink-0 rounded-full", i.available > 0 ? STATE.in_stock.dot : STATE.pending.dot)} />
                  <span className={cn("font-medium", i.available > 0 && "text-foreground")}>
                    {i.available} {i.available === 1 ? "disponible" : "disponibles"}
                  </span>
                  <span aria-hidden>·</span>
                  <span>{i.assigned} {i.assigned === 1 ? "asignado" : "asignados"}</span>
                  <span aria-hidden>·</span>
                  <span>{i.items} {i.items === 1 ? "ítem" : "ítems"}</span>
                </span>
              </button>
              {listId && i.available > 0 && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-8 shrink-0"
                        aria-label={`Asignar toda la factura ${i.number} a la lista`}
                        disabled={rc.busy}
                        onClick={() => setAsk({ invoiceId: i.id, number: i.number })}
                      />
                    }
                  >
                    <HugeiconsIcon icon={CheckListIcon} className="size-4.5" />
                  </TooltipTrigger>
                  <TooltipContent>Asignar toda la factura a la lista</TooltipContent>
                </Tooltip>
              )}
            </li>
          ))
        )}
      </ul>
      </>
    );
  }

  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col">
      {confirmAll}
      {/* Mismo alto que la fila de datos del activo de la izquierda (3,5 rem). */}
      <div className="flex h-14 shrink-0 items-center gap-3 border-b bg-surface-strong px-4">
        <HugeiconsIcon icon={Invoice01Icon} aria-hidden className="size-6 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{invoice?.supplier || "Sin proveedor"}</span>
          <span className="truncate font-mono text-xs text-muted-foreground">
            {invoice?.number} · {rc.lines === null ? "…" : itemCount} {itemCount === 1 ? "ítem" : "ítems"}
            {serviceCount > 0 && <> · {serviceCount} {serviceCount === 1 ? "servicio" : "servicios"}</>}
          </span>
        </div>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="outline"
                size="icon"
                className="size-8 shrink-0"
                aria-label="Cambiar de factura"
                onClick={() => {
                  setFilter("");
                  void rc.chooseInvoice("");
                }}
              />
            }
          >
            <HugeiconsIcon icon={Exchange01Icon} className="size-4" />
          </TooltipTrigger>
          <TooltipContent>Cambiar de factura</TooltipContent>
        </Tooltip>
      </div>
      {rc.review ? (
        <ReviewList rc={rc} />
      ) : (
        <>
          <SearchRow label="Buscar en la factura" placeholder="Código o nombre" value={filter} onChange={setFilter} autoFocus>
            {rc.lines && listId && rc.lines.some((l) => l.free > 0) && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-8"
                      aria-label="Asignar toda la factura a la lista"
                      disabled={rc.busy}
                      onClick={() => setAsk({ number: invoice?.number ?? "" })}
                    />
                  }
                >
                  <HugeiconsIcon icon={CheckListIcon} className="size-5" />
                </TooltipTrigger>
                <TooltipContent>Asignar toda la factura a la lista: crea una línea por producto y las cubre todas juntas</TooltipContent>
              </Tooltip>
            )}
            {rc.lines && rc.lines.some((l) => l.free > 0) && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 text-foreground hover:text-foreground"
                      aria-label="Cubrir coincidencias automáticamente"
                      disabled={rc.proposing}
                      onClick={() => void rc.propose()}
                    />
                  }
                >
                  <HugeiconsIcon icon={AiMagicIcon} className={cn("size-5", rc.proposing && "animate-pulse")} />
                </TooltipTrigger>
                <TooltipContent>Cubrir automáticamente: cruza esta factura con el proceso por número de parte y te deja revisar antes de asignar</TooltipContent>
              </Tooltip>
            )}
          </SearchRow>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {rc.invoiceLinesError ? (
              <PanelError message={rc.invoiceLinesError} onRetry={() => void rc.chooseInvoice(rc.invoiceId)} />
            ) : rc.lines === null ? (
              <PanelLoading label="Cargando productos de la factura" />
            ) : matching.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted-foreground">Ninguna línea coincide.</p>
            ) : (
              <>
                {suggested.length > 0 && (
                  <>
                    <GroupBar label="Coinciden con esta línea" count={suggested.length} accent />
                    <ul className="divide-y">
                      {suggested.map((l) => (
                        <LineRow key={l.id} rc={rc} line={l} target={target} />
                      ))}
                    </ul>
                  </>
                )}
                {others.length > 0 && (
                  <>
                    <GroupBar label="De la factura" count={others.length} />
                    <ul className="divide-y">
                      {others.map((l) => (
                        <LineRow key={l.id} rc={rc} line={l} target={target} />
                      ))}
                    </ul>
                  </>
                )}
                {services.length > 0 && (
                  <>
                    <GroupBar label="Servicios de la factura" count={services.length} />
                    <ul className="divide-y">
                      {services.map((l) => (
                        <LineRow key={l.id} rc={rc} line={l} target={target} />
                      ))}
                    </ul>
                  </>
                )}
                {coveredLines.length > 0 && (
                  <>
                    <button
                      type="button"
                      aria-expanded={showCovered}
                      onClick={() => setShowCovered((v) => !v)}
                      className="flex h-10 w-full items-center gap-2 border-y bg-surface-strong/60 px-4 text-left caps text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <HugeiconsIcon icon={ArrowRight01Icon} aria-hidden className={cn("size-3.5 transition-transform", showCovered && "rotate-90")} />
                      {coveredLines.length} {coveredLines.length === 1 ? "cubierta" : "cubiertas"}
                    </button>
                    {showCovered && (
                      <ul className="divide-y">
                        {coveredLines.map((l) => (
                          <LineRow key={l.id} rc={rc} line={l} target={target} />
                        ))}
                      </ul>
                    )}
                  </>
                )}
                {suggested.length + others.length + services.length === 0 && coveredLines.length > 0 && (
                  <p className="px-4 py-4 text-sm text-muted-foreground">Toda la factura está cubierta.</p>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// Interruptor «Solo con disponibles» de las listas del panel (facturas, servicios), con cuántos hay de cuántos.
function AvailableSwitch({ on, onChange, shown, total, label }: { on: boolean; onChange: (v: boolean) => void; shown?: number; total?: number; label: string }) {
  return (
    <label className="flex shrink-0 cursor-pointer items-center justify-between gap-3 border-b px-4 py-1.5 text-xs text-muted-foreground">
      <span>
        Solo con disponibles{shown !== undefined && total !== undefined && <span className="num"> ({shown} de {total})</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={() => onChange(!on)}
        className={cn("relative block h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", on ? "bg-foreground" : "bg-foreground/25")}
      >
        <span aria-hidden className={cn("absolute top-0.5 left-0.5 size-4 rounded-full bg-background shadow transition-transform", on && "translate-x-4")} />
      </button>
    </label>
  );
}

// Servicios disponibles de todas las facturas del proceso (torno, reparación…), en una sola lista con su factura: se eligen y
// se asignan igual que una línea de factura.
export function ServiceMode({ rc, target }: { rc: Reconcile; target: Target }) {
  useEnterToAssign(rc, target);
  // El buscador y el interruptor los aplica el servidor (la lista llega por páginas); se pide al dejar de escribir.
  const [q, setQ] = useState(rc.servicesFilter.q);
  const term = useDebouncedValue(q).trim();
  const { onlyAvailable } = rc.servicesFilter;
  const filterServices = rc.filterServices;
  const sent = useRef(rc.servicesFilter.q);
  useEffect(() => {
    if (term === sent.current) return;
    sent.current = term;
    filterServices({ q: term, onlyAvailable });
  }, [term, onlyAvailable, filterServices]);
  const rows = rc.services ?? [];
  const pickedId = rc.picked?.id;
  useEffect(() => {
    if (pickedId) document.getElementById(`rc-line-${pickedId}`)?.scrollIntoView({ block: "nearest" });
  }, [pickedId]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const at = rows.findIndex((l) => l.id === rc.picked?.id);
      const next = e.key === "ArrowDown" ? rows[at + 1] ?? (at < 0 ? rows[0] : undefined) : rows[at - 1];
      if (next) rc.pick(next);
    } else if (e.key === "Escape" && rc.picked) {
      e.preventDefault();
      e.stopPropagation();
      rc.pick(null);
    }
  }

  return (
    <div onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col">
      <SearchRow label="Buscar servicio" placeholder="Nombre del servicio" value={q} onChange={setQ} autoFocus />
      <AvailableSwitch
        on={onlyAvailable}
        onChange={(v) => rc.filterServices({ q: term, onlyAvailable: v })}
        label="Mostrar solo los servicios con disponibilidad"
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rc.servicesError ? (
          <PanelError message={rc.servicesError} onRetry={() => void rc.loadServices(true)} />
        ) : rc.services === null ? (
          <PanelLoading label="Cargando servicios" />
        ) : rows.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted-foreground">
            {term
              ? "Ningún servicio coincide."
              : onlyAvailable
                ? "Ningún servicio tiene disponibilidad. Desactiva «Solo con disponibles» para ver todos."
                : "Las facturas de este proceso no tienen servicios."}
          </p>
        ) : (
          <div className="flex flex-col gap-3 p-3">
            <ul className="flex flex-col gap-3">
              {rows.map((l) => (
                <LineRow key={l.id} rc={rc} line={l} target={target} nameFirst />
              ))}
            </ul>
            {rc.servicesMore && (
              <Button type="button" variant="outline" className="self-center" disabled={rc.servicesMoreLoading} onClick={() => void rc.moreServices()}>
                {rc.servicesMoreLoading ? "Cargando…" : "Cargar más"}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// Revisión de lo que el sistema cruzó por número de parte: se desmarca lo que no sea y se cubre todo junto.
export function ReviewList({ rc }: { rc: Reconcile }) {
  const review = rc.review;
  if (!review) return null;
  const chosen = review.proposals.filter((p) => !review.skipped.has(p.key)).length;
  return (
    <>
      <div className="shrink-0 border-b px-4 py-3">
        <p className="text-sm">
          <span className="num font-medium">{review.proposals.length}</span> asignaciones propuestas por número de parte.
        </p>
        {review.unmatched > 0 && (
          <p className="mt-1 text-xs text-muted-foreground">
            {review.unmatched} {review.unmatched === 1 ? "línea sin coincidencia queda" : "líneas sin coincidencia quedan"} para resolver a mano.
          </p>
        )}
        <div className="mt-3 flex items-center gap-2">
          <Button size="sm" disabled={rc.busy || chosen === 0} onClick={() => void rc.applyReview()}>
            {rc.busy ? "Asignando…" : `Asignar ${chosen}`}
          </Button>
          <Button size="sm" variant="ghost" disabled={rc.busy} onClick={rc.cancelReview}>
            Cancelar
          </Button>
        </div>
      </div>
      <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
        {review.proposals.map((p) => {
          const on = !review.skipped.has(p.key);
          return (
            <li key={p.key}>
              <label className={cn("flex cursor-pointer items-start gap-3 px-4 py-2.5 hover:bg-accent/60", !on && "opacity-50")}>
                <input type="checkbox" className="mt-1 size-4 shrink-0 accent-foreground" checked={on} onChange={() => rc.toggleProposal(p.key)} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm" title={p.name}>
                    {p.name}
                  </span>
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {p.code || "—"} → Línea {p.targetN} · {p.listName} · {p.lotId ? "asigna de la bodega" : "reserva por llegar"}
                  </span>
                </span>
                <span className="num shrink-0 text-sm">{p.qty}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// Existencias de una línea de factura, con un punto del color de su origen: verde en la bodega, azul por llegar.
export function StockBadge({ line: l }: { line: InvoiceLine }) {
  if (covered(l)) return <span className="font-mono text-xs text-foreground">✓</span>;
  return (
    <span className="num flex shrink-0 items-center gap-3 font-mono text-sm">
      {l.inStock > 0 && (
        <span className="flex items-center gap-1.5" title={`${l.inStock} en la bodega`}>
          <span aria-hidden className={cn("size-2 rounded-full", STATE.in_stock.dot)} />
          {l.inStock}
        </span>
      )}
      {l.available > 0 && (
        <span className="flex items-center gap-1.5" title={`${l.available} por llegar`}>
          <span aria-hidden className={cn("size-2 rounded-full", STATE.purchased.dot)} />
          {l.available}
        </span>
      )}
    </span>
  );
}

// Línea de factura: el código manda (es lo que cruza con la línea del proceso), con sus existencias a la derecha, y la
// descripción debajo, atenuada.
// `nameFirst`: el nombre manda y el código va abajo, atenuado (la lista de servicios: ahí el código casi no dice nada).
export function LineRow({ rc, line: l, target, nameFirst }: { rc: Reconcile; line: InvoiceLine; target: Target; nameFirst?: boolean }) {
  const selected = rc.picked?.id === l.id;
  const done = covered(l);
  // Los demás números de parte del producto (y su SKU), sin repetir el código que ya va arriba.
  const others = [...new Map([l.sku, ...l.partNumbers].filter((c): c is string => !!c && normCode(c) !== normCode(l.code)).map((c) => [normCode(c), c])).values()];
  const cost = (
    // Costo unitario final (con IVA y transporte, menos el descuento al pagar); si difiere del de la factura, este va tachado.
    <span
      className="num shrink-0 text-xs text-muted-foreground"
      title={l.invoiceUnitCostCents !== undefined ? `Costo final con IVA, transporte y descuento. En la factura (con IVA): ${formatCents(l.invoiceUnitCostCents)}` : undefined}
    >
      {l.invoiceUnitCostCents !== undefined && <span className="mr-1 line-through opacity-60">{formatCents(l.invoiceUnitCostCents)}</span>}
      {formatCents(l.unitCostCents)}
    </span>
  );
  if (nameFirst) {
    // Tarjeta ancha: los nombres de servicio suelen ser largos, así que se leen completos arriba; debajo, en su propia franja, de
    // qué factura y proveedor sale, el código, el costo y cuánto queda.
    return (
      <li
        id={`rc-line-${l.id}`}
        className={cn(
          "overflow-hidden rounded-lg border bg-background transition-colors",
          selected ? "border-primary ring-1 ring-primary" : "hover:border-foreground/30",
          done && !selected && "opacity-60",
        )}
      >
        <SelectableRow selected={selected} onActivate={() => rc.pick(selected ? null : l)} className="flex w-full flex-col text-left">
          <span className="flex items-start gap-3 p-4">
            <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
              <HugeiconsIcon icon={Wrench01Icon} className="size-4.5" />
            </span>
            <span className="min-w-0 flex-1 text-[0.9375rem] leading-snug font-medium break-words">{l.name}</span>
            <ItemEditButton org={rc.org} itemId={l.itemId} label={`Editar «${l.name}»`} className="-mt-1 -mr-2 size-7 shrink-0 text-muted-foreground" />
          </span>
          <span className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-4 gap-y-1 border-t bg-surface-strong/60 px-4 py-3 text-xs">
            <span className="flex min-w-0 flex-col gap-0.5 text-muted-foreground">
              <span className="truncate text-foreground" title={l.invoice?.supplier}>{l.invoice?.supplier || "Sin proveedor"}</span>
              <span className="truncate font-mono">
                {l.invoice?.number ? `Factura ${l.invoice.number}` : ""}
                {l.code && <span className="opacity-70"> · {l.code}</span>}
              </span>
            </span>
            <span className="flex flex-col items-end gap-1">
              {cost}
              <StockBadge line={l} />
            </span>
          </span>
        </SelectableRow>
        {selected && <div className="border-t"><AssignTo rc={rc} target={target} /></div>}
      </li>
    );
  }
  return (
    <li id={`rc-line-${l.id}`} className={cn(selected && "bg-accent/60", done && !selected && "opacity-60")}>
      <SelectableRow
        selected={selected}
        onActivate={() => rc.pick(selected ? null : l)}
        className={cn("flex w-full flex-col gap-1 px-4 py-3.5 text-left hover:bg-accent/60", selected && "shadow-[inset_4px_0_0_var(--primary)]")}
      >
        <span className="flex items-center justify-between gap-3">
          <span className={cn("flex min-w-0 items-center gap-1.5 font-mono text-sm font-medium", !l.code && "font-normal text-muted-foreground")} title={l.code}>
            {l.isService && <HugeiconsIcon icon={Wrench01Icon} aria-label="Servicio" className="size-3.5 shrink-0 text-muted-foreground" />}
            <span className="truncate">{l.isService && !l.code ? "Servicio" : l.code || "Sin código"}</span>
          </span>
          <StockBadge line={l} />
        </span>
        {others.length > 0 && (
          <span className="truncate font-mono text-xs text-muted-foreground" title={`Otros números de parte: ${others.join(" · ")}`}>
            <span className="font-sans">Otros N.º de parte:</span> {others.join(" · ")}
          </span>
        )}
        <span className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground" title={l.name}>
            <span className="truncate">{l.name}</span>
            <ItemEditButton org={rc.org} itemId={l.itemId} label={`Editar «${l.name}»`} className="size-6 shrink-0 text-muted-foreground" />
          </span>
          {cost}
        </span>
      </SelectableRow>
      {selected && <AssignTo rc={rc} target={target} />}
    </li>
  );
}
