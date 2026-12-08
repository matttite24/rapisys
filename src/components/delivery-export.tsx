"use client";

import { useState } from "react";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { HeaderAction } from "@/components/header-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ALL_DELIVERY_COLUMNS, DELIVERY_COLUMNS, type DeliveryColumnKey } from "@/lib/delivery-columns";

const STORAGE = "rapisys:export-columns:delivery";

// Última elección de columnas en este navegador (o todas si no hay o no se puede leer).
function savedColumns(): Set<DeliveryColumnKey> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? "null") as string[] | null;
    const valid = saved?.filter((k): k is DeliveryColumnKey => (ALL_DELIVERY_COLUMNS as string[]).includes(k));
    if (valid && valid.length) return new Set(valid);
  } catch {
    /* sin almacenamiento: todas */
  }
  return new Set(ALL_DELIVERY_COLUMNS);
}

export type ExportLine = { n: number; part_number: string | null; description: string };

// «Exportar» del detalle de una entrega: abre un modal para elegir las columnas y las líneas del Excel.
export function DeliveryExport({ href, lines }: { href: string; lines: ExportLine[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <HeaderAction icon={Download01Icon} label="Exportar" title="Exportar el detalle de la entrega a Excel" secondary onClick={() => setOpen(true)} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          {open && <ExportForm href={href} lines={lines} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ExportForm({ href, lines, onClose }: { href: string; lines: ExportLine[]; onClose: () => void }) {
  const [cols, setCols] = useState<Set<DeliveryColumnKey>>(savedColumns);
  const [rows, setRows] = useState<Set<number>>(() => new Set(lines.map((l) => l.n)));
  const toggle = <T,>(set: Set<T>, v: T) => {
    const next = new Set(set);
    if (!next.delete(v)) next.add(v);
    return next;
  };

  function download() {
    const picked = ALL_DELIVERY_COLUMNS.filter((k) => cols.has(k));
    if (!picked.length || rows.size === 0) return;
    try {
      localStorage.setItem(STORAGE, JSON.stringify(picked));
    } catch {
      /* no se pudo recordar: no pasa nada */
    }
    const query = new URLSearchParams({ cols: picked.join(",") });
    // Sin la lista de líneas cuando van todas: la dirección queda corta.
    if (rows.size !== lines.length) query.set("rows", lines.filter((l) => rows.has(l.n)).map((l) => l.n).join(","));
    const a = Object.assign(document.createElement("a"), { href: `${href}?${query}`, download: "" });
    document.body.appendChild(a);
    a.click();
    a.remove();
    onClose();
  }

  const none = cols.size === 0 || rows.size === 0;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Exportar a Excel</DialogTitle>
        <DialogDescription>Elige las columnas y las líneas de la entrega que lleva el archivo.</DialogDescription>
      </DialogHeader>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-sm">
          <span className="num text-muted-foreground">{cols.size} de {DELIVERY_COLUMNS.length} columnas</span>
          <span className="flex gap-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => setCols(new Set(ALL_DELIVERY_COLUMNS))}>Todas</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setCols(new Set())}>Ninguna</Button>
          </span>
        </div>
        <fieldset className="grid gap-1 sm:grid-cols-2">
          <legend className="sr-only">Columnas a exportar</legend>
          {DELIVERY_COLUMNS.map((c) => (
            <label key={c.key} className="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent/60">
              <input type="checkbox" className="size-4" checked={cols.has(c.key)} onChange={() => setCols((cur) => toggle(cur, c.key))} />
              {c.title}
            </label>
          ))}
        </fieldset>
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-sm">
          <span className="num text-muted-foreground">{rows.size} de {lines.length} líneas</span>
          <span className="flex gap-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => setRows(new Set(lines.map((l) => l.n)))}>Todas</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setRows(new Set())}>Ninguna</Button>
          </span>
        </div>
        <fieldset className="max-h-56 overflow-y-auto rounded-md border">
          <legend className="sr-only">Líneas a exportar</legend>
          {lines.map((l) => (
            <label key={l.n} className="flex min-h-10 items-start gap-2 border-b px-2 py-2 text-sm last:border-b-0 hover:bg-accent/60">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={rows.has(l.n)} onChange={() => setRows((cur) => toggle(cur, l.n))} />
              <span className="num w-6 shrink-0 text-right text-muted-foreground">{l.n}</span>
              <span className="min-w-0">
                <span className="block break-words">{l.description}</span>
                {l.part_number && <span className="block font-mono text-xs text-muted-foreground">{l.part_number}</span>}
              </span>
            </label>
          ))}
        </fieldset>
      </section>

      {none && <p role="alert" className="text-xs text-destructive">Elige al menos una columna y una línea.</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
        <Button type="button" variant="brand" disabled={none} onClick={download} className="gap-2">
          <HugeiconsIcon icon={Download01Icon} className="size-4" />
          Exportar
        </Button>
      </DialogFooter>
    </>
  );
}
