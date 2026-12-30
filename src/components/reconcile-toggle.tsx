"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { FolderTabs, type FolderTab } from "@/components/folder-tabs";
import { useNavRun } from "@/components/filter-pending";
import { AssignProcess } from "@/components/assign-process";
import { PageShortcuts, useModKey } from "@/components/page-shortcuts";
import { Button } from "@/components/ui/button";
import { TableRow } from "@/components/ui/table";
import { setMovementsReconciled } from "@/lib/bank-actions";
import type { MovementKind } from "@/lib/banks";
import { formatCents } from "@/lib/money";
import { cn } from "@/lib/utils";

// Conciliación en lote: las casillas solo marcan en pantalla (sin pedir nada al servidor). Lo marcado se guarda de una vez
// con «Conciliar» (o se quita con «Quitar conciliación»). Al cambiar de página o de filtros la selección empieza de cero.
// `assignable`: salida propia sin enlaces ni proceso anterior, que se puede asignar a un proceso.
export type ReconcileRow = { key: string; kind: MovementKind; id: string; amount_cents: number; reconciled: boolean; assignable?: boolean };

type Ctx = {
  rows: ReconcileRow[];
  selected: Set<string>;
  canEdit: boolean;
  toggle: (key: string) => void;
  setAll: (on: boolean) => void;
};
// La barra de pestañas, filtros y conciliación, para colocarla con <ReconcileBar /> donde convenga.
const BarContext = createContext<React.ReactNode>(null);
const Context = createContext<Ctx | null>(null);
const useReconcile = () => {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("Falta ReconcileProvider");
  return ctx;
};

export function ReconcileProvider({
  org,
  accountId,
  rows,
  canEdit,
  toolbar,
  tabs,
  barSlot,
  children,
}: {
  org: string;
  accountId: string;
  rows: ReconcileRow[];
  canEdit: boolean;
  toolbar: React.ReactNode; // a la izquierda de la barra de conciliación (los filtros)
  // Pestañas de estado (tipo carpeta; cada una lleva a su dirección). Con ellas, todo va en una sola fila: pestañas a la izquierda y, a
  // la derecha, los filtros; al marcar movimientos los filtros dejan su lugar a la barra de conciliación.
  tabs?: { label: string; items: FolderTab[]; activeKey: string; hrefs: Record<string, string> };
  // Con `barSlot` la barra no se dibuja sola al principio: se coloca con <ReconcileBar /> dentro del proveedor.
  barSlot?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const run = useNavRun();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const value = useMemo<Ctx>(
    () => ({
      rows,
      selected,
      canEdit,
      toggle: (key) =>
        setSelected((cur) => {
          const next = new Set(cur);
          if (!next.delete(key)) next.add(key);
          return next;
        }),
      setAll: (on) => setSelected(on ? new Set(rows.map((r) => r.key)) : new Set()),
    }),
    [rows, selected, canEdit],
  );

  const chosen = rows.filter((r) => selected.has(r.key));
  const toReconcile = chosen.filter((r) => !r.reconciled);
  const toUndo = chosen.filter((r) => r.reconciled);
  const sum = (list: ReconcileRow[]) => list.reduce((s, r) => s + r.amount_cents, 0);

  function save(list: ReconcileRow[], reconciled: boolean) {
    start(async () => {
      const res = await setMovementsReconciled(
        org,
        accountId,
        list.map((r) => ({ kind: r.kind, id: r.id })),
        reconciled,
      );
      if (res.error) return void toast.error(res.error);
      toast.success(reconciled ? `${res.changed ?? 0} movimientos conciliados.` : `Se quitó la conciliación de ${res.changed ?? 0} movimientos.`);
      // La acción del servidor ya revalida esta pantalla: no hace falta refrescar otra vez (era el doble de trabajo).
      setSelected(new Set());
    });
  }

  // Atajos (se muestran en la barra inferior): Ctrl/⌘ + Enter concilia lo marcado, Alt + A marca o desmarca la página, Esc limpia.
  // Se leen `code` y no `key` en las letras: en Mac Alt + letra produce otros caracteres.
  const modKey = useModKey();
  useEffect(() => {
    if (!canEdit) return;
    function onKey(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && e.key === "Enter") {
        if (pending || toReconcile.length === 0) return;
        e.preventDefault();
        save(toReconcile, true);
      } else if (e.altKey && !mod && e.code === "KeyA") {
        e.preventDefault();
        value.setAll(!(rows.length > 0 && rows.every((r) => selected.has(r.key))));
      } else if (e.key === "Escape" && selected.size > 0 && !(e.target instanceof HTMLInputElement && e.target.type !== "checkbox")) {
        value.setAll(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // Lo marcado: cuántos son, su suma y las acciones.
  const selection = (
    <>
      <span className="num text-sm text-muted-foreground">
        {chosen.length} {chosen.length === 1 ? "marcado" : "marcados"} · {formatCents(sum(chosen))}
      </span>
      {toReconcile.length > 0 && (
        <Button
          type="button"
          size="sm"
          disabled={pending}
          // Verde de «conciliado»: más oscuro en claro (para que el texto blanco se lea) y el verde del tema en oscuro.
          className="bg-[color-mix(in_oklch,var(--success),black_18%)] text-white hover:bg-[color-mix(in_oklch,var(--success),black_30%)] dark:bg-success dark:text-black dark:hover:bg-success/85"
          onClick={() => save(toReconcile, true)}
        >
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} className="size-4" aria-hidden />
          {pending ? "Guardando…" : `Conciliar (${toReconcile.length})`}
        </Button>
      )}
      {toUndo.length > 0 && (
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => save(toUndo, false)}>
          Quitar conciliación ({toUndo.length})
        </Button>
      )}
      {chosen.some((r) => r.assignable) && (
        <AssignProcess org={org} ids={chosen.filter((r) => r.assignable).map((r) => r.id)} disabled={pending} onDone={() => setSelected(new Set())} />
      )}
      <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Limpiar selección" title="Limpiar selección" disabled={pending} onClick={() => value.setAll(false)}>
        <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
      </Button>
    </>
  );

  const bar = (
    <>
      {tabs ? (
        <FolderTabs
          tabs={tabs.items}
          activeKey={tabs.activeKey}
          label={tabs.label}
          sticky={false}
          onSelect={(k) => run(() => router.push(tabs.hrefs[k] ?? "", { scroll: false }))}
          trailing={<div className="pb-1">{toolbar}</div>}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2.5">
          <div className="min-w-0 flex-1">{toolbar}</div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              {chosen.length > 0 ? (
                selection
              ) : (
                <span className="text-xs text-muted-foreground">Marca los movimientos que ya cuadran con el banco y pulsa «Conciliar».</span>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );

  return (
    <Context.Provider value={value}>
      <BarContext.Provider value={bar}>
      {canEdit && (
        <PageShortcuts
          shortcuts={[
            { keys: [modKey, "↵"], label: "Conciliar lo marcado" },
            { keys: ["Alt", "A"], label: "Marcar la página" },
            { keys: ["Esc"], label: "Limpiar" },
          ]}
        />
      )}
      {!barSlot && bar}
      {children}
      {/* Con pestañas, lo marcado se maneja desde un control flotante abajo (sobre la barra inferior), a la mano mientras se recorre la tabla. */}
      {tabs && canEdit && chosen.length > 0 && (
        <div
          role="region"
          aria-label="Movimientos marcados"
          className="fixed bottom-[calc(var(--footer-height)+0.75rem)] left-1/2 z-40 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-xl border bg-popover px-4 py-2.5 shadow-lg animate-in fade-in-0 slide-in-from-bottom-2"
        >
          {selection}
        </div>
      )}
      </BarContext.Provider>
    </Context.Provider>
  );
}

// Coloca la barra de pestañas, filtros y conciliación (el proveedor debe tener `barSlot`).
export function ReconcileBar() {
  return <>{useContext(BarContext)}</>;
}

// Casilla de una fila: solo marca en pantalla.
export function ReconcileCheck({ rowKey, reconciled, at }: { rowKey: string; reconciled: boolean; at: string | null }) {
  const { selected, toggle, canEdit } = useReconcile();
  return (
    <div className="flex items-center gap-2">
      <input
        type="checkbox"
        className={cn("size-4 cursor-pointer disabled:cursor-not-allowed", reconciled ? "accent-success" : "accent-foreground")}
        checked={selected.has(rowKey)}
        disabled={!canEdit}
        onChange={() => toggle(rowKey)}
        aria-label={reconciled ? "Marcar para quitar la conciliación" : "Marcar para conciliar"}
      />
      {reconciled && (
        <span className="whitespace-nowrap text-xs font-medium text-success" title={at ? `Conciliado el ${at}` : "Conciliado"}>
          ✓ Conciliado
        </span>
      )}
    </div>
  );
}

// Casilla del encabezado: marca o desmarca todos los de la página.
export function ReconcileAll() {
  const { rows, selected, setAll, canEdit } = useReconcile();
  const all = rows.length > 0 && rows.every((r) => selected.has(r.key));
  return (
    <input
      type="checkbox"
      className="size-4 cursor-pointer accent-foreground disabled:cursor-not-allowed"
      checked={all}
      disabled={!canEdit || rows.length === 0}
      onChange={() => setAll(!all)}
      aria-label="Marcar todos los de esta página"
    />
  );
}

// Fila de la tabla que se resalta cuando está marcada (franja de la marca a la izquierda y fondo tintado), para ver de un vistazo
// qué se va a conciliar.
export function ReconcileTableRow({ rowKey, className, children }: { rowKey: string; className?: string; children: React.ReactNode }) {
  const { selected } = useReconcile();
  const on = selected.has(rowKey);
  return (
    <TableRow
      data-state={on ? "selected" : undefined}
      className={cn(className, on && "bg-brand/10 text-foreground shadow-[inset_3px_0_0_0_var(--color-brand)] hover:bg-brand/15 data-[state=selected]:bg-brand/10")}
    >
      {children}
    </TableRow>
  );
}
