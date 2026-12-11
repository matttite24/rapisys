"use client";

import { useState } from "react";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { ExportColumnsDialog } from "@/components/export-columns-dialog";
import { HeaderAction } from "@/components/header-action";
import { formatIso } from "@/lib/dates";

// Un solo «Exportar» en el encabezado (Entregas): abre el modal donde se eligen las columnas y se baja el consolidado en Excel o PDF.
// Qué entregas entran: las elegidas (`ids`) o, sin ninguna, las del filtro de fechas (`from`/`to`) o todas las vigentes.
// `primary` solo da el estilo destacado al botón.
export function ConsolidatedExport({ href, pdfHref, primary, from = "", to = "", ids = [] }: { href: string; pdfHref?: string; primary?: boolean; from?: string; to?: string; ids?: string[] }) {
  const [open, setOpen] = useState(false);
  const range = new URLSearchParams();
  if (from) range.set("desde", from);
  if (to) range.set("hasta", to);
  if (ids.length) range.set("entregas", ids.join(","));
  const withRange = (base: string) => (range.size ? `${base}?${range}` : base);
  const scope = ids.length
    ? `${ids.length} ${ids.length === 1 ? "entrega elegida" : "entregas elegidas"}.`
    : from || to ? `Entregas ${from ? `desde el ${formatIso(from)}` : ""}${from && to ? " " : ""}${to ? `hasta el ${formatIso(to)}` : ""}.` : undefined;
  const title = ids.length ? "Exportar las entregas elegidas" : scope ? "Exportar las entregas filtradas" : "Exportar el consolidado de todas las entregas";

  return (
    <>
      <HeaderAction icon={Download01Icon} label={ids.length ? `Exportar (${ids.length})` : "Exportar"} title={title} secondary={!primary} onClick={() => setOpen(true)} />
      <ExportColumnsDialog open={open} onOpenChange={setOpen} href={withRange(href)} pdfHref={pdfHref ? withRange(pdfHref) : undefined} consolidated scope={scope} />
    </>
  );
}
