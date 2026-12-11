"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download01Icon, Pdf01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ExportColumnsDialog } from "@/components/export-columns-dialog";
import { Button } from "@/components/ui/button";
import { downloadFile } from "@/lib/download-file";

// «Exportar» de una pestaña de Revisión: va en la fila bajo las pestañas, porque cada pestaña exporta lo suyo.
// - Con `columns` abre el modal para elegir las columnas («consolidated» = lista de entregas; «delivery» = una entrega); el modal ofrece
//   Excel y PDF.
// - Sin `columns` hay dos botones, Excel y PDF: los dos descargan el archivo directo, con avance.
export function ExportBarButton({ href, pdfHref, filename, title, columns }: { href: string; pdfHref?: string; filename: string; title: string; columns?: "consolidated" | "delivery" }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"" | "excel" | "pdf">("");

  async function download(kind: "excel" | "pdf") {
    const url = kind === "pdf" ? pdfHref : href;
    if (busy || !url) return;
    setBusy(kind);
    const label = kind === "pdf" ? "PDF" : "Excel";
    const id = toast.loading(`Preparando el ${label}…`);
    try {
      await downloadFile(url, kind === "pdf" ? filename.replace(/\.xlsx$/, ".pdf") : filename);
      toast.success(`${label} descargado.`, { id });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo exportar.", { id });
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      {pdfHref && !columns && (
        <Button type="button" variant="outline" size="sm" className="gap-2 max-sm:min-h-11" title={busy ? "Preparando el archivo…" : title.replace("a Excel", "en PDF")} disabled={!!busy} onClick={() => void download("pdf")}>
          <HugeiconsIcon icon={Pdf01Icon} className={busy === "pdf" ? "size-4 animate-pulse" : "size-4"} />
          {busy === "pdf" ? "Generando…" : "PDF"}
        </Button>
      )}
      <Button type="button" variant="outline" size="sm" className="gap-2 max-sm:min-h-11" title={busy ? "Preparando el archivo…" : title} disabled={!!busy} onClick={columns ? () => setOpen(true) : () => void download("excel")}>
        <HugeiconsIcon icon={Download01Icon} className={busy === "excel" ? "size-4 animate-pulse" : "size-4"} />
        {busy === "excel" ? "Exportando…" : columns ? "Exportar" : pdfHref ? "Excel" : "Exportar"}
      </Button>
      {columns && <ExportColumnsDialog open={open} onOpenChange={setOpen} href={href} pdfHref={pdfHref} consolidated={columns === "consolidated"} />}
    </>
  );
}
