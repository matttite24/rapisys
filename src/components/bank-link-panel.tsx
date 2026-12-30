"use client";

import { createContext, startTransition, useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft01Icon, Cancel01Icon, Folder01Icon, Link01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { useDebounced } from "@/components/bank-link";
import { PageShortcuts } from "@/components/page-shortcuts";
import { claimRightPanel, setRightPanelOpen, useOnRightPanelClaimed } from "@/components/use-side-panel";
import { FormField } from "@/components/form-field";
import { FormError } from "@/components/form-page";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getEntryLinks, getLinkProcesses, getLinkTargets, getProcessOptions, linkEntry, setEntriesProcess, unlinkEntry } from "@/lib/bank-link-actions";
import { LINK_KIND_LABEL, type EntryLink, type LinkProcess, type LinkTarget, type ProcessOption } from "@/lib/bank-links";
import { formatIso } from "@/lib/dates";
import { getLegacyProcesses, setEntryLegacy } from "@/lib/legacy-actions";
import type { LegacyProcess } from "@/lib/legacy";
import { centsToInput, formatCents } from "@/lib/money";
import { cn } from "@/lib/utils";

// Movimiento de la cuenta con el que se está trabajando en la barra lateral.
type Active = { id: string; concept: string; who: string; date: string; amountCents: number; direction: "in" | "out" };

type PanelContext = { active: Active | null; select: (a: Active) => void; close: () => void };
const Ctx = createContext<PanelContext | null>(null);

// Envuelve el detalle de la cuenta. La barra lateral es la misma columna fija de Abastecimiento: empuja toda la interfaz a la izquierda
// (--assign-w) y se queda abierta mientras se van enlazando movimientos uno tras otro.
export function LinkPanelProvider({ org, accountId, children }: { org: string; accountId: string; children: React.ReactNode }) {
  const [active, setActive] = useState<Active | null>(null);
  const [closing, setClosing] = useState(false);
  // Se deja correr la animación de salida antes de quitar el panel.
  function close() {
    setClosing(true);
    setTimeout(() => {
      setActive(null);
      setClosing(false);
    }, 200);
  }
  // Ocupa el mismo lugar que las otras columnas laterales: si otra se abre, esta se cierra.
  useOnRightPanelClaimed("bank_link", () => {
    setActive(null);
    setClosing(false);
  });
  return (
    <Ctx.Provider value={{ active, select: (a) => { setClosing(false); setActive(a); }, close }}>
      {children}
      {active && <LinkSidebar org={org} accountId={accountId} active={active} closing={closing} onClose={close} />}
    </Ctx.Provider>
  );
}

// En la columna «Proveedor / cliente» de un movimiento: lo que ya tiene enlazado y el botón que lo abre en la barra lateral.
export function EntryLinks({
  entryId, concept, who, date, amountCents, linkedCents, label, canLink, direction, legacy,
}: {
  entryId: string; concept: string; who: string; date: string; amountCents: number; linkedCents: number; label: string | null; canLink: boolean;
  direction: "in" | "out";
  // Nombre del proceso anterior al sistema, si el movimiento es de uno (se muestra en la columna «Proceso»).
  legacy?: string;
}) {
  const panel = useContext(Ctx);
  // Con proceso anterior, el movimiento (o lo que le quedaba) ya está clasificado.
  const freeCents = legacy ? 0 : amountCents - linkedCents;
  if ((!canLink && linkedCents === 0 && !legacy) || !panel) return null;
  const on = panel.active?.id === entryId;
  return (
    <div className="mt-1.5 flex flex-col items-start gap-1.5 text-xs">
      {linkedCents > 0 && (
        <span className="text-muted-foreground" title="Enlazado con">
          {label || "Enlazado"} · <span className="num font-mono">{formatCents(linkedCents)}</span>
          {freeCents > 0 && <> · libre <span className="num font-mono">{formatCents(freeCents)}</span></>}
        </span>
      )}
      {canLink && (
        <Button
          type="button"
          size="sm"
          variant={on ? "secondary" : "outline"}
          aria-pressed={on}
          className="h-7 gap-1.5 px-2 text-xs"
          onClick={() => panel.select({ id: entryId, concept, who, date, amountCents, direction })}
        >
          <HugeiconsIcon icon={Link01Icon} className="size-3.5" aria-hidden />
          {legacy || freeCents <= 0 ? "Ver enlaces" : linkedCents > 0 ? "Enlazar más" : direction === "in" ? "Enlazar a proceso" : "Enlazar a factura o pago"}
        </Button>
      )}
    </div>
  );
}

type Loaded<T> = { key: string; rows: T[] };

function LinkSidebar({ org, accountId, active, closing, onClose }: { org: string; accountId: string; active: Active; closing: boolean; onClose: () => void }) {
  // Cada enlace o desenlace sube la versión: las listas se piden otra vez (lo cubierto cambia).
  const [version, setVersion] = useState(0);
  const [links, setLinks] = useState<(Loaded<EntryLink> & { id: string; legacy: LegacyProcess | null; process: ProcessOption | null }) | null>(null);
  const [q, setQ] = useState("");
  const dq = useDebounced(q).trim();
  // Primero el proceso; con texto en el buscador se busca en todos a la vez. El proceso se conserva entre movimientos.
  const [browsed, setProcess] = useState<LinkProcess | null>(null);
  const [processes, setProcesses] = useState<{ version: number; rows: LinkProcess[] } | null>(null);
  const [found, setFound] = useState<Loaded<LinkTarget> | null>(null);
  const [pick, setPick] = useState<{ entryId: string; target: LinkTarget; amount: string } | null>(null);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<"enlazar" | "procesos" | "enlazados">("enlazar");
  const out = active.direction === "out";
  // Procesos anteriores: se piden una vez al abrir su pestaña.
  const [legacyList, setLegacyList] = useState<LegacyProcess[] | null>(null);
  const [legacyQ, setLegacyQ] = useState("");
  // Procesos actuales, para asignarles la salida.
  const [options, setOptions] = useState<ProcessOption[] | null>(null);
  const [group, setGroup] = useState<"actuales" | "anteriores">("actuales");

  // Entra animada (ancho 0 a 32 rem) y empuja la interfaz con --assign-w, igual que la columna de Abastecimiento.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const expanded = shown && !closing;
  useEffect(() => {
    claimRightPanel("bank_link");
  }, []);
  useEffect(() => {
    document.documentElement.style.setProperty("--assign-w", closing ? "0rem" : "32rem");
    setRightPanelOpen(!closing);
    return () => {
      document.documentElement.style.removeProperty("--assign-w");
      setRightPanelOpen(false);
    };
  }, [closing]);
  // Esc cierra el panel (no dentro de un diálogo o menú, ni si otro control ya lo usó).
  const closeRef = useRef(onClose);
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

  const linksKey = `${active.id}|${version}`;
  const loadedLinks = links?.key === linksKey ? links : null;
  const linked = loadedLinks ? loadedLinks.rows.reduce((s, l) => s + l.amount_cents, 0) : 0;
  const legacy = loadedLinks?.legacy ?? null;
  const free = legacy ? 0 : Math.max(0, active.amountCents - linked);
  // El movimiento asignado a un proceso solo se enlaza con lo de ese proceso.
  const assigned = loadedLinks?.process ?? null;
  const process = assigned ? { contract_id: assigned.id, contract_code: assigned.code, contract_name: assigned.name } : browsed;
  const legacyGroup = !out || group === "anteriores";
  const showTargets = process !== null || dq !== "";
  const targetsKey = `${process?.contract_id ?? ""}|${dq}|${version}`;
  const targets = found?.key === targetsKey ? found.rows : null;
  const selected = pick && pick.entryId === active.id ? pick : null;
  // Sin valor disponible solo queda ver lo enlazado.
  const view = loadedLinks && free <= 0 ? "enlazados" : tab === "enlazar" && !out ? "procesos" : tab;

  useEffect(() => {
    let live = true;
    void getEntryLinks(active.id).then((r) => {
      if (!live) return;
      if (r.error) setError(r.error);
      else setLinks({ key: linksKey, id: active.id, rows: r.rows ?? [], legacy: r.legacy ?? null, process: r.process ?? null });
    });
    return () => { live = false; };
  }, [active.id, linksKey]);

  useEffect(() => {
    if (!out || !loadedLinks || free <= 0) return;
    let live = true;
    void getLinkProcesses(accountId).then((r) => {
      if (!live) return;
      if (r.error) setError(r.error);
      else setProcesses({ version, rows: r.rows ?? [] });
    });
    return () => { live = false; };
  }, [accountId, version, free, loadedLinks, out]);

  useEffect(() => {
    if (!out || !loadedLinks || free <= 0 || !showTargets) return;
    let live = true;
    void getLinkTargets(accountId, process?.contract_id ?? "", dq).then((r) => {
      if (!live) return;
      if (r.error) setError(r.error);
      else setFound({ key: targetsKey, rows: r.rows ?? [] });
    });
    return () => { live = false; };
  }, [accountId, process?.contract_id, dq, targetsKey, free, showTargets, loadedLinks, out]);

  const wantsLegacy = view === "procesos";
  useEffect(() => {
    if (!wantsLegacy) return;
    let live = true;
    void getLegacyProcesses(org).then((r) => {
      if (!live) return;
      if (r.error) setError(r.error);
      setLegacyList(r.rows ?? []);
    });
    return () => { live = false; };
  }, [org, wantsLegacy]);

  function assign(processId: string) {
    if (saving) return;
    setSaving(true);
    startTransition(async () => {
      const r = await setEntryLegacy(org, active.id, processId);
      setSaving(false);
      if (r.error) return void toast.error(r.error);
      toast.success(processId ? "Movimiento enlazado al proceso anterior." : "Enlace eliminado.");
      setPick(null);
      setError(undefined);
      setVersion((v) => v + 1);
    });
  }

  const wantsOptions = view === "procesos" && !legacyGroup;
  useEffect(() => {
    if (!wantsOptions) return;
    let live = true;
    void getProcessOptions(org).then((r) => {
      if (!live) return;
      if (r.error) setError(r.error);
      setOptions(r.rows ?? []);
    });
    return () => { live = false; };
  }, [org, wantsOptions]);

  function assignProcess(contractId: string) {
    if (saving) return;
    setSaving(true);
    startTransition(async () => {
      const r = await setEntriesProcess(org, [active.id], contractId);
      setSaving(false);
      if (r.error) return void toast.error(r.error);
      toast.success(contractId ? "Movimiento asignado al proceso." : "Se quitó del proceso.");
      setProcess(null);
      setPick(null);
      setError(undefined);
      setVersion((v) => v + 1);
    });
  }

  function choose(t: LinkTarget) {
    setError(undefined);
    setPick({ entryId: active.id, target: t, amount: centsToInput(Math.min(free, t.remaining_cents)) });
  }

  function save() {
    if (!selected || saving) return;
    setSaving(true);
    startTransition(async () => {
      const r = await linkEntry(org, active.id, selected.target.kind, selected.target.id, selected.amount);
      setSaving(false);
      if (r.error) return setError(r.error);
      toast.success("Movimiento enlazado.");
      setPick(null);
      setError(undefined);
      setVersion((v) => v + 1);
    });
  }

  function remove(id: string) {
    startTransition(async () => {
      const r = await unlinkEntry(org, id);
      if (r.error) return void toast.error(r.error);
      toast.success("Enlace eliminado.");
      setVersion((v) => v + 1);
    });
  }

  const linkCount = (loadedLinks?.rows.length ?? 0) + (legacy ? 1 : 0) + (assigned ? 1 : 0);
  const optionsShown = (options ?? []).filter((p) => `${p.code} ${p.name}`.toLocaleLowerCase("es").includes(legacyQ.trim().toLocaleLowerCase("es")));
  const legacyShown = (legacyList ?? []).filter((p) => p.name.toLocaleLowerCase("es").includes(legacyQ.trim().toLocaleLowerCase("es")));
  return (
    <aside
      aria-label="Enlazar movimiento bancario"
      style={{ "--panel-w": expanded ? "32rem" : "0rem" } as React.CSSProperties}
      className="max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:animate-in max-lg:fade-in-0 lg:fixed lg:top-0 lg:right-0 lg:bottom-0 lg:z-30 lg:flex lg:w-(--panel-w) lg:overflow-hidden lg:transition-[width] lg:duration-200 lg:ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:lg:transition-none"
    >
      <div className="relative flex h-full min-h-0 w-full flex-col gap-2 max-lg:bg-layer-2 max-lg:p-3 lg:ml-auto lg:w-[32rem] lg:shrink-0 lg:gap-0 lg:pr-3 lg:pb-3">
        <PageShortcuts shortcuts={[{ keys: ["Esc"], label: "Cerrar panel" }]} />
        {/* Encabezado suelto sobre el lienzo: título, lo disponible del movimiento y cerrar. */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-3 pl-1 lg:h-13 lg:pt-2.5 lg:pb-1.5">
          <span className="flex items-center gap-2 text-base font-semibold">
            <HugeiconsIcon icon={Link01Icon} className="size-5" aria-hidden />
            Enlazar movimiento
          </span>
          <div className="flex items-center gap-2">
            {loadedLinks && (
              <span className="rounded-md bg-state-running-solid px-2 py-0.5 text-xs text-state-running-on">
                disponible <span className="num font-semibold">{formatCents(free)}</span>
              </span>
            )}
            <Button variant="ghost" size="icon" className="size-8 shrink-0 rounded-lg hover:bg-foreground/[0.08]" aria-label="Cerrar el panel" onClick={onClose}>
              <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
            </Button>
          </div>
        </div>

        {/* El contenido va en una sola tarjeta, como la de la página. */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
          <div role="tablist" aria-label="Qué mostrar" className="flex shrink-0 gap-1 border-b px-2">
            {(
              [
                ["enlazar", "Facturas y pagos", null],
                ["procesos", "Procesos", null],
                ["enlazados", "Enlazados", linkCount > 0 ? linkCount : null],
              ] as const
            ).filter(([key]) => out || key !== "enlazar").map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={view === key}
                disabled={key !== "enlazados" && Boolean(loadedLinks) && free <= 0}
                onClick={() => setTab(key)}
                className={cn(
                  "relative flex h-11 items-center gap-1.5 px-3 text-sm whitespace-nowrap lg:h-15 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50",
                  "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-foreground after:opacity-0",
                  view === key ? "font-semibold text-foreground after:opacity-100" : "font-medium text-muted-foreground transition-colors hover:text-foreground",
                )}
              >
                {label}
                {count !== null && <span className="num text-xs font-normal text-muted-foreground">{count}</span>}
              </button>
            ))}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {!loadedLinks ? (
              <p className="text-sm text-muted-foreground">Cargando…</p>
            ) : view === "enlazados" ? (
              linkCount === 0 ? (
                <p className="text-sm text-muted-foreground">Este movimiento todavía no está enlazado.</p>
              ) : (
                <ul className="divide-y border">
                  {assigned && (
                    <li className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                      <span className="min-w-0 truncate">Proceso: <span className="font-mono">{assigned.code}</span> · {assigned.name}</span>
                      {/* Con enlaces, primero se quitan: el proceso es el de lo que cubre. */}
                      {loadedLinks.rows.length === 0 && <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => assignProcess("")}>Quitar</Button>}
                    </li>
                  )}
                  {legacy && (
                    <li className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                      <span className="min-w-0 truncate">Proceso anterior: {legacy.name}</span>
                      <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => assign("")}>Quitar</Button>
                    </li>
                  )}
                  {loadedLinks.rows.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                      <span className="min-w-0 truncate">{l.label}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        <span className="num font-mono text-xs">{formatCents(l.amount_cents)}</span>
                        <Button type="button" size="sm" variant="ghost" onClick={() => remove(l.id)}>Quitar</Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )
            ) : view === "procesos" ? (
              <>
                {out && (
                  <div role="group" aria-label="Procesos" className="flex shrink-0 gap-1">
                    {([["actuales", "Actuales"], ["anteriores", "Anteriores"]] as const).map(([key, label]) => (
                      <Button key={key} type="button" size="sm" variant={group === key ? "secondary" : "ghost"} aria-pressed={group === key} onClick={() => { setGroup(key); setLegacyQ(""); }}>
                        {label}
                      </Button>
                    ))}
                  </div>
                )}
                {legacyGroup ? (
                  <section aria-label="Elegir el proceso anterior" className="flex min-h-0 flex-col gap-3">
                    <p className="text-xs text-muted-foreground">Procesos de antes del sistema. El saldo no cambia; {linked > 0 ? "lo que queda libre" : "el movimiento"} queda clasificado en el que elijas.</p>
                    <Input placeholder="Buscar proceso anterior" aria-label="Buscar proceso anterior" value={legacyQ} onChange={(e) => setLegacyQ(e.target.value)} />
                    {legacyList === null ? (
                      <p className="py-2 text-sm text-muted-foreground">Cargando procesos…</p>
                    ) : legacyList.length === 0 ? (
                      <p className="py-2 text-sm text-muted-foreground">Todavía no hay procesos anteriores. Súbelos en Ajustes → Procesos anteriores.</p>
                    ) : legacyShown.length === 0 ? (
                      <p className="py-2 text-sm text-muted-foreground">Ninguno coincide con la búsqueda.</p>
                    ) : (
                      <ul className="divide-y border">
                        {legacyShown.map((p) => (
                          <li key={p.id}>
                            <button type="button" disabled={saving} onClick={() => assign(p.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent/60">
                              <HugeiconsIcon icon={Folder01Icon} className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                              <span className="min-w-0 truncate">{p.name}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ) : (
                  <section aria-label="Elegir el proceso" className="flex min-h-0 flex-col gap-3">
                    <p className="text-xs text-muted-foreground">Asigna la salida a un proceso, aunque todavía no tenga facturas. El saldo no cambia; al pagar en ese proceso aparecerá este movimiento.</p>
                    <Input placeholder="Buscar proceso por código o nombre" aria-label="Buscar proceso" value={legacyQ} onChange={(e) => setLegacyQ(e.target.value)} />
                    {options === null ? (
                      <p className="py-2 text-sm text-muted-foreground">Cargando procesos…</p>
                    ) : optionsShown.length === 0 ? (
                      <p className="py-2 text-sm text-muted-foreground">Ningún proceso coincide.</p>
                    ) : (
                      <ul className="divide-y border">
                        {optionsShown.map((p) => (
                          <li key={p.id}>
                            <button type="button" disabled={saving} aria-pressed={assigned?.id === p.id} onClick={() => assignProcess(p.id)} className={cn("flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent/60", assigned?.id === p.id && "bg-accent")}>
                              <HugeiconsIcon icon={Folder01Icon} className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                              <span className="flex min-w-0 flex-col">
                                <span className="truncate font-mono text-xs">{p.code}</span>
                                <span className="truncate">{p.name}</span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}
              </>
            ) : (
              <section aria-label="Elegir a qué enlazar" className="flex min-h-0 flex-col gap-3">
                <Input
                  placeholder={process ? `Buscar en ${process.contract_code}: factura, proveedor o valor` : "Buscar en todos los procesos"}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  aria-label="Buscar"
                />
                {process && (
                  <div className="flex items-center gap-2">
                    {!assigned && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setProcess(null)}>
                        <HugeiconsIcon icon={ArrowLeft01Icon} className="size-4" aria-hidden />
                        Procesos
                      </Button>
                    )}
                    <span className="min-w-0 truncate text-sm font-medium" title={process.contract_name}>
                      <span className="font-mono">{process.contract_code}</span> · {process.contract_name}
                    </span>
                  </div>
                )}
                {!showTargets ? (
                  processes === null || processes.version !== version ? (
                    <p className="py-2 text-sm text-muted-foreground">Cargando procesos…</p>
                  ) : processes.rows.length === 0 ? (
                    <p className="py-2 text-sm text-muted-foreground">No hay procesos con facturas o pagos pendientes de cubrir.</p>
                  ) : (
                    <ul className="divide-y border">
                      {processes.rows.map((c) => (
                        <li key={c.contract_id}>
                          <button type="button" onClick={() => setProcess(c)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent/60">
                            <span className="flex min-w-0 items-center gap-2">
                              <HugeiconsIcon icon={Folder01Icon} className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                              <span className="flex min-w-0 flex-col">
                                <span className="truncate font-mono text-xs">{c.contract_code}</span>
                                <span className="truncate">{c.contract_name}</span>
                              </span>
                            </span>
                            <span className="num shrink-0 text-right font-mono text-xs">
                              <span className="block">{formatCents(c.remaining_cents)}</span>
                              <span className="block text-muted-foreground">{c.pending_count} {c.pending_count === 1 ? "pendiente" : "pendientes"}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                ) : targets === null ? (
                  <p className="py-2 text-sm text-muted-foreground">Buscando…</p>
                ) : targets.length === 0 ? (
                  <p className="py-2 text-sm text-muted-foreground">No se encontraron facturas, pagos, anticipos ni gastos por cubrir con ese criterio.</p>
                ) : (
                  <ul className="divide-y border">
                    {targets.map((t) => {
                      const on = selected?.target.id === t.id && selected.target.kind === t.kind;
                      return (
                        <li key={`${t.kind}:${t.id}`}>
                          <button
                            type="button"
                            onClick={() => choose(t)}
                            aria-pressed={on}
                            className={cn("flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent/60", on && "bg-accent")}
                          >
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate font-medium">{t.label}</span>
                              <span className="truncate text-xs text-muted-foreground">
                                {[LINK_KIND_LABEL[t.kind], t.who, process ? "" : t.contract_code, t.on_date ? formatIso(t.on_date) : ""].filter(Boolean).join(" · ")}
                              </span>
                            </span>
                            <span className="num shrink-0 text-right font-mono text-xs">
                              <span className="block">{formatCents(t.remaining_cents)}</span>
                              {t.remaining_cents !== t.amount_cents && <span className="block text-muted-foreground">de {formatCents(t.amount_cents)}</span>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </div>

          <FormError error={error} />

          {/* La selección y el valor, fijos sobre el pie. */}
          {view === "enlazar" && selected && free > 0 && (
            <div className="flex shrink-0 flex-col gap-3 border-t bg-muted/30 px-4 py-3 [&_input]:bg-background">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="caps text-muted-foreground">Enlazar con</span>
                <span className="truncate text-sm font-medium" title={selected.target.label}>{selected.target.label}</span>
                <span className="truncate text-xs text-muted-foreground">{[selected.target.who, selected.target.contract_code].filter(Boolean).join(" · ")}</span>
              </div>
              <FormField name="link_amount" label="Valor a enlazar (USD)" hint={`Máximo ${formatCents(Math.min(free, selected.target.remaining_cents))}`}>
                {(a11y) => (
                  <MoneyInput {...a11y} name="link_amount" value={selected.amount} onChange={(v) => setPick({ ...selected, amount: v })} />
                )}
              </FormField>
              <div className="flex gap-2">
                <Button type="button" variant="brand" disabled={saving} onClick={save}>{saving ? "Enlazando…" : "Enlazar"}</Button>
                <Button type="button" variant="ghost" onClick={() => setPick(null)}>Cancelar</Button>
              </div>
            </div>
          )}

          {/* Pie: el movimiento con el que se trabaja y sus cifras. */}
          <div style={{ height: "var(--footer-height)" }} className="flex shrink-0 flex-col justify-center border-t bg-surface-strong px-4">
            <span className="truncate text-sm font-medium" title={active.concept}>{active.concept || "Movimiento"}</span>
            <span className="truncate text-xs text-muted-foreground">
              {[formatIso(active.date), active.who].filter(Boolean).join(" · ")} ·{" "}
              <span className="num font-mono">{formatCents(active.amountCents)}</span>
              {loadedLinks && <> · enlazado <span className="num font-mono">{formatCents(linked)}</span></>}
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}
