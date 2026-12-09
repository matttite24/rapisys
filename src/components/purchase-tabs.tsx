"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { File01Icon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { FolderTabs } from "@/components/folder-tabs";

type Tab = "detalle" | "pagos";

// Dos pestañas tipo carpeta justo debajo de la fila de la factura: Detalle (datos de la factura, líneas, recepción y totales) y Pagos
// (la gestión de pagos). Las dos se arman en el servidor; aquí solo se elige cuál se ve. La elegida viaja en la URL (?vista=pagos)
// para que recargar o compartir el enlace la conserve.
export function PurchaseTabs({
  invoice,
  payments,
  paymentsCount,
}: {
  invoice: React.ReactNode;
  payments: React.ReactNode;
  paymentsCount: number;
}) {
  const search = useSearchParams();
  const [tab, setTab] = useState<Tab>(search.get("vista") === "pagos" ? "pagos" : "detalle");

  function pick(next: string) {
    const value: Tab = next === "pagos" ? "pagos" : "detalle";
    setTab(value);
    const url = new URL(window.location.href);
    if (value === "pagos") url.searchParams.set("vista", "pagos");
    else url.searchParams.delete("vista");
    window.history.replaceState(null, "", url);
  }

  return (
    <>
      <FolderTabs
        label="Secciones de la factura"
        activeKey={tab}
        onSelect={pick}
        sticky={false}
        tabs={[{ key: "detalle", label: "Detalle", icon: File01Icon }, { key: "pagos", label: "Pagos", count: paymentsCount, icon: Wallet01Icon }]}
      />
      <div role="tabpanel" aria-label="Detalle" hidden={tab !== "detalle"}>{invoice}</div>
      <div role="tabpanel" aria-label="Pagos" hidden={tab !== "pagos"}>{payments}</div>
    </>
  );
}
