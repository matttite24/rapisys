"use client";

import { toast } from "sonner";
import { downloadFile } from "@/lib/download-file";
import { useState } from "react";
import { Download01Icon, Pdf01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { columnsFor, type BillingColumnKey } from "@/lib/billing-columns";


// Última elección de columnas en este navegador (o todas si no hay o no se puede leer).
function savedColumns(storage: string, all: BillingColumnKey[]): Set<BillingColumnKey> {
  try {
    const saved = JSON.parse(localStorage.getItem(storage) ?? "null") as string[] | null;
    const valid = saved?.filter((k): k is BillingColumnKey => (all as string[]).includes(k));
    if (valid && valid.length) return new Set(valid);
  } catch {
    /* sin almacenamiento: todas */
  }
  return new Set(all);
}

// Modal para elegir qué columnas lleva el reporte de cobro en Excel. Recuerda la última elección en este navegador.
export function ExportColumnsDialog({
  open, onOpenChange, href, pdfHref, consolidated = false, scope,
}: {
  open: boolean; onOpenChange: (open: boolean) => void; href: string;
  // Documento para imprimir o guardar como PDF con las mismas columnas (sin él, solo Excel).
  pdfHref?: string;
  // Qué entregas entran (cuando la lista está filtrada por fechas), para decirlo en el modal.
  scope?: string;
  // Reporte consolidado de todas las entregas: suma la columna «Entrega» y recuerda su propia elección.
  consolidated?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">{open && <ColumnsForm href={href} pdfHref={pdfHref} consolidated={consolidated} scope={scope} onClose={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

// El formulario se monta al abrir el modal, así la elección guardada se lee en ese momento.
function ColumnsForm({ href, pdfHref, consolidated, scope, onClose }: { href: string; pdfHref?: string; consolidated: boolean; scope?: string; onClose: () => void }) {
  const columns = columnsFor(consolidated);
  const all = columns.map((c) => c.key);
  const storage = `rapisys:export-columns:${consolidated ? "billing-all" : "billing"}`;
  const [picked, setPicked] = useState<Set<BillingColumnKey>>(() => savedColumns(storage, all));
  const [busy, setBusy] = useState<"" | "excel" | "pdf">("");
  const [error, setError] = useState("");

  const toggle = (k: BillingColumnKey) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (!next.delete(k)) next.add(k);
      return next;
    });

  function remember(cols: BillingColumnKey[]) {
    try {
      localStorage.setItem(storage, JSON.stringify(cols));
    } catch {
      /* no se pudo recordar: no pasa nada */
    }
  }

  // Excel o PDF con las columnas elegidas. El diálogo queda abierto con «Exportando…» hasta que el archivo está listo.
  async function download(kind: "excel" | "pdf") {
    const cols = all.filter((k) => picked.has(k));
    const base = kind === "pdf" ? pdfHref : href;
    if (!base || cols.length === 0 || busy) return;
    remember(cols);
    setBusy(kind);
    setError("");
    try {
      await downloadFile(`${base}${base.includes("?") ? "&" : "?"}cols=${cols.join(",")}`, kind === "pdf" ? "reporte.pdf" : "reporte.xlsx");
      toast.success(kind === "pdf" ? "PDF descargado." : "Excel descargado.");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo exportar.");
    } finally {
      setBusy("");
    }
  }

  const none = picked.size === 0;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{consolidated ? (pdfHref ? "Exportar consolidado" : "Exportar consolidado a Excel") : pdfHref ? "Exportar" : "Exportar a Excel"}</DialogTitle>
        <DialogDescription>
          {consolidated
            ? `${scope ? `${scope} ` : ""}Elige las columnas de la hoja «Detalle». La hoja «Resumen» (una fila por entrega) va siempre completa.`
            : "Elige las columnas del reporte de entrega. Se exportan todas las líneas incluidas de la entrega."}
        </DialogDescription>
      </DialogHeader>
      <div className="flex items-center justify-between text-sm">
        <span className="num text-muted-foreground">{picked.size} de {columns.length} columnas</span>
        <span className="flex gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set(all))}>Todas</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set())}>Ninguna</Button>
        </span>
      </div>
      <fieldset className="grid gap-1 sm:grid-cols-2">
        <legend className="sr-only">Columnas a exportar</legend>
        {columns.map((c) => (
          <label key={c.key} className="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent/60">
            <input type="checkbox" className="size-4" checked={picked.has(c.key)} onChange={() => toggle(c.key)} />
            {c.title}
          </label>
        ))}
      </fieldset>
      {none && <p role="alert" className="text-xs text-destructive">Elige al menos una columna.</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={!!busy} onClick={onClose}>Cancelar</Button>
        {pdfHref && (
          <Button type="button" variant="outline" disabled={none || !!busy} onClick={() => void download("pdf")} className="gap-2" title="Descargar en PDF">
            <HugeiconsIcon icon={Pdf01Icon} className={busy === "pdf" ? "size-4 animate-pulse" : "size-4"} />
            {busy === "pdf" ? "Generando…" : "PDF"}
          </Button>
        )}
        <Button type="button" variant="brand" disabled={none || !!busy} onClick={() => void download("excel")} className="gap-2">
          <HugeiconsIcon icon={Download01Icon} className={busy === "excel" ? "size-4 animate-pulse" : "size-4"} />
          {busy === "excel" ? "Exportando…" : pdfHref ? "Excel" : "Exportar"}
        </Button>
      </DialogFooter>
    </>
  );
}
