"use client";

import { createContext, useContext, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { PageShortcuts, useModKey } from "@/components/page-shortcuts";
import { Button } from "@/components/ui/button";
import { setMovementsReconciled } from "@/lib/bank-actions";
import type { MovementKind } from "@/lib/banks";
import { formatCents } from "@/lib/money";

// Conciliación en lote: las casillas solo marcan en pantalla (sin pedir nada al servidor). Lo marcado se guarda de una vez
// con «Conciliar» (o se quita con «Quitar conciliación»). Al cambiar de página o de filtros la selección empieza de cero.
export type ReconcileRow = { key: string; kind: MovementKind; id: string; amount_cents: number; reconciled: boolean };

type Ctx = {
  rows: ReconcileRow[];
  selected: Set<string>;
  canEdit: boolean;
  toggle: (key: string) => void;
  setAll: (on: boolean) => void;
};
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
  children,
}: {
  org: string;
  accountId: string;
  rows: ReconcileRow[];
  canEdit: boolean;
  toolbar: React.ReactNode; // a la izquierda de la barra de conciliación (los filtros)
  children: React.ReactNode;
}) {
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

  return (
    <Context.Provider value={value}>
      {canEdit && (
        <PageShortcuts
          shortcuts={[
            { keys: [modKey, "↵"], label: "Conciliar lo marcado" },
            { keys: ["Alt", "A"], label: "Marcar la página" },
            { keys: ["Esc"], label: "Limpiar" },
          ]}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2.5">
        <div className="min-w-0 flex-1">{toolbar}</div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {chosen.length > 0 ? (
              <>
                <span className="num text-sm text-muted-foreground">
                  {chosen.length} {chosen.length === 1 ? "marcado" : "marcados"} · {formatCents(sum(chosen))}
                </span>
                {toReconcile.length > 0 && (
                  <Button type="button" size="sm" disabled={pending} onClick={() => save(toReconcile, true)}>
                    {pending ? "Guardando…" : `Conciliar (${toReconcile.length})`}
                  </Button>
                )}
                {toUndo.length > 0 && (
                  <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => save(toUndo, false)}>
                    Quitar conciliación ({toUndo.length})
                  </Button>
                )}
                <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Limpiar selección" title="Limpiar selección" disabled={pending} onClick={() => value.setAll(false)}>
                  <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
                </Button>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">Marca los movimientos que ya cuadran con el banco y pulsa «Conciliar».</span>
            )}
          </div>
        )}
      </div>
      {children}
    </Context.Provider>
  );
}

// Casilla de una fila: solo marca en pantalla.
export function ReconcileCheck({ rowKey, reconciled, at }: { rowKey: string; reconciled: boolean; at: string | null }) {
  const { selected, toggle, canEdit } = useReconcile();
  return (
    <div className="flex items-center gap-2">
      <input
        type="checkbox"
        className="size-4 cursor-pointer accent-foreground disabled:cursor-not-allowed"
        checked={selected.has(rowKey)}
        disabled={!canEdit}
        onChange={() => toggle(rowKey)}
        aria-label={reconciled ? "Marcar para quitar la conciliación" : "Marcar para conciliar"}
      />
      {reconciled && (
        <span className="whitespace-nowrap text-xs text-muted-foreground" title={at ? `Conciliado el ${at}` : "Conciliado"}>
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
