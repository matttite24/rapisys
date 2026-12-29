"use client";

import { useMemo, useState } from "react";
import { matchesSearch } from "@/lib/search";
import { FreightMark } from "@/components/freight-mark";
import type { FreightKind } from "@/lib/freight";
import Link from "next/link";
import { DatePicker } from "@/components/date-picker";
import { InlineSearch } from "@/components/inline-search";
import { PageFigures, type PageFigure } from "@/components/page-shortcuts";
import { PeriodCell } from "@/components/purchase-period";
import { NativeSelect } from "@/components/ui/native-select";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { monthLabel, monthOf } from "@/lib/months";
import { TONE_DOT, type Tone } from "@/lib/state-tone";
import { cn } from "@/lib/utils";

type BadgeVariant = "solid-pending" | "solid-arriving" | "solid-partial" | "solid-stock" | "solid-running" | "solid-delivered" | "solid-quoted" | "solid-collect";

// Una factura de la lista, ya resuelta en el servidor: lo que se muestra y lo que se filtra.
export type PurchaseListRow = {
  id: string;
  href: string;
  // Código secuencial de la organización (FC-0001).
  code: string;
  number: string;
  draft: boolean;
  receptionLabel: string;
  receptionVariant: BadgeVariant;
  purchasedOn: string;
  // Mes al que se carga en los reportes (aaaa-mm); vacío = el de su fecha.
  period: string;
  supplier: string;
  supplierRuc: string;
  lines: number;
  units: number;
  received: number;
  unassigned: number;
  totalCents: number | null;
  // Estado de pago (null en un borrador, que todavía no se paga).
  payLabel: string | null;
  payVariant: BadgeVariant | null;
  dueOn: string | null;
  owedCents: number | null;
  // Transporte que se reparte en el costo final de los productos (línea de la factura y/o valor aparte), con su valor con IVA.
  freight?: FreightKind | null;
  freightCents?: number;
  payHref: string;
};

const DRAFT = "Borrador";
// Orden de los chips: primero lo que pide atención.
const ORDER = ["Crédito vencido", "A crédito", "Sin pagos", "Pago parcial", "Pagada", DRAFT];

const CHIP = (active: boolean) =>
  cn(
    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
    active ? "border-foreground bg-foreground text-background" : "bg-background text-muted-foreground hover:border-foreground/40 hover:text-foreground",
  );

const periodOf = (r: PurchaseListRow) => r.period || monthOf(r.purchasedOn);
const stateOf = (r: PurchaseListRow) => (r.draft ? DRAFT : (r.payLabel ?? ""));
const toneOf = (variant: BadgeVariant | null): Tone => (variant ? (variant.replace("solid-", "") as Tone) : "pending");

// Lista de facturas del proceso con buscador y filtros por estado de pago, para encontrar una factura aunque la lista sea larga.
// Filtra aquí mismo: la lista llega completa. Las cifras de la barra de abajo siguen lo que se ve.
export function PurchaseList({ rows, org, contractId, canAct }: { rows: PurchaseListRow[]; org: string; contractId: string; canAct: boolean }) {
  const [q, setQ] = useState("");
  const [estado, setEstado] = useState("");
  const [month, setMonth] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(stateOf(r), (m.get(stateOf(r)) ?? 0) + 1);
    return m;
  }, [rows]);
  // Meses con facturas, para ver lo que se carga a cada uno.
  const months = useMemo(() => [...new Set(rows.map(periodOf))].sort().reverse(), [rows]);
  const chips = ORDER.filter((s) => counts.has(s) || s === estado);

  const shown = useMemo(() => {
    return rows.filter((r) => {
      if (estado && stateOf(r) !== estado) return false;
      if (month && periodOf(r) !== month) return false;
      // Fechas en ISO (aaaa-mm-dd): se comparan como texto, ambos extremos incluidos.
      if (from && r.purchasedOn < from) return false;
      if (to && r.purchasedOn > to) return false;
      return matchesSearch(
        [r.code, r.number, r.supplier, r.supplierRuc, r.purchasedOn, formatIso(r.purchasedOn), monthLabel(periodOf(r)), r.receptionLabel, r.payLabel ?? "", r.totalCents === null ? "" : formatCents(r.totalCents)],
        q,
      );
    });
  }, [rows, q, estado, month, from, to]);

  const filtered = q.trim() !== "" || estado !== "" || month !== "" || from !== "" || to !== "";
  const totalAll = rows.reduce((s, r) => s + (r.totalCents ?? 0), 0);
  const total = shown.reduce((s, r) => s + (r.totalCents ?? 0), 0);
  const owed = shown.reduce((s, r) => s + (r.owedCents ?? 0), 0);
  const figures: PageFigure[] = [
    { label: rows.length === 1 ? "Factura" : "Facturas", value: filtered ? `${shown.length} de ${rows.length}` : String(rows.length) },
    { label: "Total", value: formatCents(filtered ? total : totalAll) },
    { label: "Por pagar", value: formatCents(owed), ...(owed > 0 ? { tone: "warn" as const } : {}) },
  ];

  return (
    <>
      <PageFigures figures={figures} />
      {/* Búsqueda (un botón que se abre en la fila) y filtros por estado de pago, con su recuento. */}
      <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2">
        <InlineSearch q={q} onSearch={setQ} label="Buscar en las facturas" placeholder="Buscar código, factura, proveedor, RUC, fecha o valor…" />
        <div role="group" aria-label="Filtrar por estado de pago" className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto [scrollbar-width:none]">
          <button type="button" aria-pressed={estado === ""} onClick={() => setEstado("")} className={CHIP(estado === "")}>
            Todas
            <span className="num text-xs opacity-70">{rows.length}</span>
          </button>
          {chips.map((s) => {
            const sample = rows.find((r) => stateOf(r) === s);
            const tone = s === DRAFT ? "pending" : toneOf(sample?.payVariant ?? null);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={estado === s}
                onClick={() => setEstado(estado === s ? "" : s)}
                className={CHIP(estado === s)}
              >
                <span aria-hidden className={cn("size-2 rounded-full", TONE_DOT[tone])} />
                {s}
                <span className="num text-xs opacity-70">{counts.get(s) ?? 0}</span>
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <NativeSelect aria-label="Período" value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="">Todos los períodos</option>
            {(month && !months.includes(month) ? [month, ...months] : months).map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </NativeSelect>
          <div className="w-40"><DatePicker name="purchases_from" aria-label="Facturas desde" value={from} onChange={setFrom} placeholder="Desde" /></div>
          <div className="w-40"><DatePicker name="purchases_to" aria-label="Facturas hasta" value={to} onChange={setTo} placeholder="Hasta" /></div>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="flex flex-col items-start gap-2 p-6 text-sm text-muted-foreground">
          <p>Ninguna factura coincide con los filtros aplicados.</p>
          <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => { setQ(""); setEstado(""); setMonth(""); setFrom(""); setTo(""); }}>
            Quitar filtros
          </button>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Código</TableHead>
              <TableHead className="min-w-56">Factura</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Fecha</TableHead>
              <TableHead>Período</TableHead>
              <TableHead>Proveedor</TableHead>
              <TableHead className="text-right">Líneas</TableHead>
              <TableHead className="text-right">Unidades</TableHead>
              <TableHead className="text-right">Recibidas</TableHead>
              <TableHead className="text-right">Total c/IVA</TableHead>
              <TableHead>Pago</TableHead>
              <TableHead className="text-right">Por pagar</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.id} className="border-b last:border-b-0 hover:bg-accent/60">
                <TableCell className="num whitespace-nowrap text-muted-foreground">{r.code}</TableCell>
                <TableCell className="p-0">
                  <Link href={r.href} className={cn("block px-4 font-mono font-medium underline-offset-4 hover:underline", r.freight ? "pt-3 pb-1" : "py-3")}>
                    {r.number}
                  </Link>
                  {r.freight && (
                    <div className="px-4 pb-2.5">
                      <FreightMark kind={r.freight} cents={r.freightCents} />
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant={r.receptionVariant}>{r.receptionLabel}</Badge>
                </TableCell>
                <TableCell className="num whitespace-nowrap">{formatIso(r.purchasedOn)}</TableCell>
                <TableCell><PeriodCell org={org} contractId={contractId} purchaseId={r.id} number={r.number} date={r.purchasedOn} period={r.period} canEdit={canAct} /></TableCell>
                <TableCell>
                  {r.supplier || "—"}
                  {r.supplierRuc && <p className="num font-mono text-xs text-muted-foreground">{r.supplierRuc}</p>}
                </TableCell>
                <TableCell className="num text-right">{r.lines}</TableCell>
                <TableCell className="num text-right">{r.units}</TableCell>
                <TableCell className={cn("num text-right", r.received >= r.units && r.units > 0 && "font-medium")}>{r.received}</TableCell>
                <TableCell className="num text-right">{r.totalCents === null ? "—" : formatCents(r.totalCents)}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {r.payLabel && r.payVariant ? (
                    <Link href={r.payHref} className="inline-flex flex-col gap-0.5">
                      <Badge variant={r.payVariant}>{r.payLabel}</Badge>
                      {r.dueOn && <span className="text-xs text-muted-foreground">vence {formatIso(r.dueOn)}</span>}
                    </Link>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell className={cn("num text-right", r.owedCents !== null && r.owedCents > 0 && "font-medium")}>
                  {r.owedCents === null ? "—" : formatCents(r.owedCents)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
