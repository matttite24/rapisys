"use client";

import { useEffect, useState } from "react";
import { DatePicker } from "@/components/date-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { getBankAccountOptions, getFreeEntries } from "@/lib/bank-link-actions";
import type { FreeEntry } from "@/lib/bank-links";
import { monthRange } from "@/lib/bank-range";
import { formatIso, todayEcuador } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { movementMinDate } from "@/lib/movement-date";
import { cn } from "@/lib/utils";

// Busca con una pausa mientras se escribe, y vuelve a pedir si cambian las dependencias.
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ——— Desde Compras y Pagos: elegir los movimientos del banco que respaldan un pago ———

// Lista para marcar uno o varios movimientos de salida con monto libre. Con una cuenta elegida solo salen los de esa cuenta; al marcar
// el primero queda fija su cuenta (todos los de un mismo pago son de la misma cuenta).
// Para no cargar todo el historial, abre con los últimos 15 del mes de `monthOf` (la fecha de la factura; por defecto, hoy) y se afina
// con la búsqueda y un rango de fechas. Con factura, el rango empieza antes: desde la fecha más temprana que admite un pago.
export function EntryPicker({
  org, accountId, picked, onChange, monthOf, flat, title, contractId,
}: {
  org: string; accountId: string; picked: FreeEntry[]; onChange: (entries: FreeEntry[]) => void; monthOf?: string;
  // Sin borde ni fondo propios: para cuando ya va dentro de otro bloque.
  flat?: boolean;
  // Título que va al inicio de la fila de búsqueda.
  title?: string;
  // Al pagar desde un proceso: solo sus movimientos, y los sin clasificar si se piden.
  contractId?: string;
}) {
  const [unassigned, setUnassigned] = useState(false);
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const startRange = () => {
    const month = monthRange(monthOf || todayEcuador());
    return { ...month, from: movementMinDate(monthOf, "payment") ?? month.from };
  };
  const [range, setRange] = useState(startRange);
  const { from, to } = range;
  // Cuenta elegida en el selector (vacío = todas). Con movimientos marcados queda fija en la cuenta de ellos.
  const [account, setAccount] = useState(accountId);
  const [accounts, setAccounts] = useState<{ id: string; label: string }[]>([]);
  const lock = picked[0]?.bank_account_id ?? account;
  useEffect(() => {
    let live = true;
    void getBankAccountOptions(org).then((r) => { if (live) setAccounts(r.rows ?? []); });
    return () => { live = false; };
  }, [org]);
  const [rows, setRows] = useState<FreeEntry[] | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let live = true;
    void getFreeEntries(org, lock, dq, from, to, contractId, unassigned).then((r) => {
      if (!live) return;
      setError(r.error);
      setRows(r.rows ?? []);
    });
    return () => { live = false; };
  }, [org, lock, dq, from, to, contractId, unassigned]);

  const ids = new Set(picked.map((p) => p.id));
  const toggle = (e: FreeEntry) => onChange(ids.has(e.id) ? picked.filter((p) => p.id !== e.id) : [...picked, e]);
  // Los marcados siempre se ven, aunque la búsqueda los oculte.
  const shown = [...picked.filter((p) => !(rows ?? []).some((r) => r.id === p.id)), ...(rows ?? [])];

  return (
    <div className={cn("flex flex-col gap-2", !flat && "border bg-background p-3")}>
      {/* Una sola fila: título, búsqueda y rango de fechas. */}
      <div className="flex flex-wrap items-center gap-2">
        {title && <span className="caps shrink-0 text-muted-foreground">{title}</span>}
        <Input
          placeholder="Buscar por detalle, beneficiario, N.º de comprobante o valor"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Buscar movimientos del banco"
          className="min-w-56 flex-1"
        />
        {accounts.length > 0 && (
          <NativeSelect
            aria-label="Cuenta bancaria"
            className="w-56 shrink-0"
            value={lock}
            disabled={picked.length > 0}
            title={picked.length > 0 ? "La cuenta queda fija mientras haya movimientos seleccionados" : undefined}
            onChange={(e) => setAccount(e.target.value)}
          >
            <option value="">Todas las cuentas</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </NativeSelect>
        )}
        <div className="w-40 shrink-0">
          <DatePicker name="entries_from" aria-label="Desde" value={from} onChange={(v) => setRange((r) => ({ ...r, from: v }))} placeholder="Desde" />
        </div>
        <div className="w-40 shrink-0">
          <DatePicker name="entries_to" aria-label="Hasta" value={to} onChange={(v) => setRange((r) => ({ ...r, to: v }))} placeholder="Hasta" />
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setRange(startRange())}>{monthOf ? "Fechas de la factura" : "Mes actual"}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setRange({ from: "", to: "" })}>Todo</Button>
      </div>
      {contractId && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" className="size-4 accent-current" checked={unassigned} onChange={(e) => setUnassigned(e.target.checked)} />
          Ver también los sin clasificar (al usar uno, queda asignado a este proceso)
        </label>
      )}
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : rows === null ? (
        <p className="text-sm text-muted-foreground">Cargando movimientos…</p>
      ) : shown.length === 0 ? (
        <div className="flex min-h-48 flex-col items-center justify-center gap-1 border border-dashed px-6 py-8 text-center">
          <p className="text-sm font-medium">Sin movimientos de salida disponibles</p>
          <p className="max-w-md text-sm text-muted-foreground">
            No hay movimientos{contractId ? " de este proceso" : ""} por cubrir{lock ? " en esta cuenta" : ""}{q.trim() ? ` que coincidan con «${q.trim()}»` : ""} entre esas fechas.
            Amplíe el rango, cambie de cuenta o {contractId ? "asigne el movimiento a este proceso en Bancos" : "registre el movimiento en Bancos"}.
          </p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => { setQ(""); setRange({ from: "", to: "" }); }}>Ver todo el historial</Button>
        </div>
      ) : (
        <ul className="max-h-64 divide-y overflow-y-auto">
          {shown.map((e) => (
            <li key={e.id}>
              <label className="flex cursor-pointer items-center gap-3 px-1 py-2 text-sm hover:bg-accent/60">
                <input type="checkbox" className="size-4 accent-current" checked={ids.has(e.id)} onChange={() => toggle(e)} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{e.concept || "Movimiento"}{e.counterparty ? ` · ${e.counterparty}` : ""}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[contractId && e.unassigned ? "Sin clasificar" : "", formatIso(e.moved_on), e.reference ? `Ref. ${e.reference}` : "", e.account_label].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="num shrink-0 text-right font-mono text-xs">
                  <span className="block">{formatCents(e.free_cents)}</span>
                  {e.free_cents !== e.amount_cents && <span className="block text-muted-foreground">de {formatCents(e.amount_cents)}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {rows !== null && rows.length >= 15 && <p className="text-xs text-muted-foreground">Se muestran los 15 movimientos más recientes. Utilice la búsqueda o el rango de fechas para ver otros.</p>}
      {picked.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {picked.length} {picked.length === 1 ? "movimiento" : "movimientos"} · {formatCents(picked.reduce((s, p) => s + p.free_cents, 0))}
        </p>
      )}
    </div>
  );
}

// Botón que abre o cierra el selector y resume lo elegido.
export function EntryPickerToggle({ open, count, onClick }: { open: boolean; count: number; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick} aria-expanded={open}>
      {open ? "Ocultar movimientos del banco" : count > 0 ? `Movimientos del banco (${count})` : "Elegir movimientos del banco"}
    </Button>
  );
}
