"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download01Icon, Pdf01Icon } from "@hugeicons/core-free-icons";
import { ExportColumnsDialog } from "@/components/export-columns-dialog";
import { HeaderAction } from "@/components/header-action";
import { formatIso } from "@/lib/dates";
import { downloadFile } from "@/lib/download-file";

// «Exportar» del encabezado (Entregas y la pestaña Lista de entregas de Revisión).
// - Con `primary` (Entregas) descarga directo, siempre con todas las columnas: lo que se elige son las entregas (con `ids`; sin ellas,
//   las del filtro de fechas `from`/`to`, o todas).
// - Sin `primary` (Revisión) abre el modal para elegir las columnas.
// - Con `pdfHref` suma «PDF»: el mismo consolidado como archivo PDF, con las mismas entregas.
export function ConsolidatedExport({ href, pdfHref, primary, from = "", to = "", ids = [] }: { href: string; pdfHref?: string; primary?: boolean; from?: string; to?: string; ids?: string[] }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"" | "excel" | "pdf">("");
  const range = new URLSearchParams();
  if (from) range.set("desde", from);
  if (to) range.set("hasta", to);
  if (ids.length) range.set("entregas", ids.join(","));
  const url = range.size ? `${href}?${range}` : href;
  const scope = ids.length
    ? `${ids.length} ${ids.length === 1 ? "entrega elegida" : "entregas elegidas"}.`
    : from || to ? `Entregas ${from ? `desde el ${formatIso(from)}` : ""}${from && to ? " " : ""}${to ? `hasta el ${formatIso(to)}` : ""}.` : undefined;
  const title = ids.length ? "Exportar a Excel las entregas elegidas" : scope ? "Exportar a Excel las entregas filtradas" : "Exportar el consolidado de todas las entregas a Excel";

  async function download(kind: "excel" | "pdf") {
    const base = kind === "pdf" ? pdfHref : href;
    if (busy || !base) return;
    setBusy(kind);
    // Con muchas entregas el servidor tarda unos segundos en armar el archivo: se avisa mientras tanto.
    const label = kind === "pdf" ? "PDF" : "Excel";
    const id = toast.loading(`Preparando el ${label}…`);
    try {
      await downloadFile(range.size ? `${base}?${range}` : base, kind === "pdf" ? "entregas.pdf" : "entregas.xlsx");
      toast.success(`${label} descargado.`, { id });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo exportar.", { id });
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      {primary && pdfHref && (
        <HeaderAction icon={Pdf01Icon} label={busy === "pdf" ? "Generando…" : "PDF"} title={busy ? "Preparando el archivo…" : title.replace("a Excel", "en PDF")} secondary disabled={!!busy} onClick={() => void download("pdf")} />
      )}
      <HeaderAction icon={Download01Icon} label={busy === "excel" ? "Exportando…" : ids.length ? `Exportar (${ids.length})` : "Exportar"} title={busy ? "Preparando el archivo…" : title} secondary={!primary} disabled={!!busy} onClick={primary ? () => void download("excel") : () => setOpen(true)} />
      {!primary && <ExportColumnsDialog open={open} onOpenChange={setOpen} href={url} consolidated scope={scope} />}
    </>
  );
}
