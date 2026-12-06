"use client";

import { useState } from "react";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { ExportColumnsDialog } from "@/components/export-columns-dialog";
import { HeaderAction } from "@/components/header-action";

// «Exportar» del encabezado (Entregas y la pestaña Consolidado de Revisión): abre el modal de columnas y descarga el Excel de todas las entregas.
// Con `primary` es la acción principal de la pantalla (Entregas); sin ella, una acción secundaria (Revisión).
export function ConsolidatedExport({ href, primary }: { href: string; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <HeaderAction icon={Download01Icon} label="Exportar" title="Exportar el consolidado de todas las entregas a Excel" secondary={!primary} onClick={() => setOpen(true)} />
      <ExportColumnsDialog open={open} onOpenChange={setOpen} href={href} consolidated />
    </>
  );
}
