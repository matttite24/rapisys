"use client";

import { useState } from "react";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { HeaderAction } from "@/components/header-action";
import { ReportSheet } from "@/components/contract-reports";
import { REPORTS } from "@/lib/reports";

// «Exportar» de Compras: abre el panel del reporte «Facturas y pagos» (fechas y estado de pago; Excel o PDF), el mismo de la pestaña Reportes.
export function PurchasesExport({ base }: { base: string }) {
  const [open, setOpen] = useState(false);
  const def = REPORTS.find((r) => r.id === "facturas-pagos") ?? null;
  if (!def) return null;
  return (
    <>
      <HeaderAction icon={Download01Icon} label="Exportar" title="Exportar las facturas con sus pagos a Excel o PDF" secondary onClick={() => setOpen(true)} />
      <ReportSheet def={open ? def : null} base={base} onClose={() => setOpen(false)} />
    </>
  );
}
