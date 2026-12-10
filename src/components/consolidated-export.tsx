"use client";

import { useState } from "react";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { ExportColumnsDialog } from "@/components/export-columns-dialog";
import { HeaderAction } from "@/components/header-action";
import { formatIso } from "@/lib/dates";

// «Exportar» del encabezado (Entregas y la pestaña Lista de entregas de Revisión).
// - Con `primary` (Entregas) descarga directo, siempre con todas las columnas: lo que se elige son las entregas (con `ids`; sin ellas,
//   las del filtro de fechas `from`/`to`, o todas).
// - Sin `primary` (Revisión) abre el modal para elegir las columnas.
export function ConsolidatedExport({ href, primary, from = "", to = "", ids = [] }: { href: string; primary?: boolean; from?: string; to?: string; ids?: string[] }) {
  const [open, setOpen] = useState(false);
  const range = new URLSearchParams();
  if (from) range.set("desde", from);
  if (to) range.set("hasta", to);
  if (ids.length) range.set("entregas", ids.join(","));
  const url = range.size ? `${href}?${range}` : href;
  const scope = ids.length
    ? `${ids.length} ${ids.length === 1 ? "entrega elegida" : "entregas elegidas"}.`
    : from || to ? `Entregas ${from ? `desde el ${formatIso(from)}` : ""}${from && to ? " " : ""}${to ? `hasta el ${formatIso(to)}` : ""}.` : undefined;
  const title = ids.length ? "Exportar a Excel las entregas elegidas" : scope ? "Exportar a Excel las entregas filtradas" : "Exportar el consolidado de todas las entregas a Excel";

  function download() {
    // Descarga directa: el servidor responde con el archivo y la pantalla no cambia.
    const a = Object.assign(document.createElement("a"), { href: url, download: "" });
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  return (
    <>
      <HeaderAction icon={Download01Icon} label={ids.length ? `Exportar (${ids.length})` : "Exportar"} title={title} secondary={!primary} onClick={primary ? download : () => setOpen(true)} />
      {!primary && <ExportColumnsDialog open={open} onOpenChange={setOpen} href={url} consolidated scope={scope} />}
    </>
  );
}
