"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Coins01Icon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { FolderTabs } from "@/components/folder-tabs";

type Kind = "expense" | "advance";

// Pagos del proceso: dos listas de movimientos que afectan Bancos y no pasan por una factura de compra. «Gastos» y «Anticipos» son
// pantallas distintas (cada una con su registro); las pestañas, con forma de carpeta, van de una a otra. Los pagos y créditos de
// cada factura se gestionan en su pestaña Pagos.
export function PaymentTabs({ base, active, counts }: { base: string; active: Kind; counts?: Partial<Record<Kind, number>> }) {
  const router = useRouter();
  const [, start] = useTransition();
  // La pestaña tocada se marca ya, sin esperar a que cargue la otra pantalla.
  const [target, setTarget] = useState<Kind | null>(null);
  const [seen, setSeen] = useState(active);
  if (seen !== active) {
    setSeen(active);
    setTarget(null);
  }
  const hrefs: Record<Kind, string> = { expense: `${base}/gastos`, advance: `${base}/pagos?tipo=advance` };
  return (
    <FolderTabs
      label="Gastos y anticipos del proceso"
      sticky={false}
      activeKey={target ?? active}
      tabs={[
        { key: "expense", label: "Gastos", count: counts?.expense, icon: Wallet01Icon },
        { key: "advance", label: "Anticipos", count: counts?.advance, icon: Coins01Icon },
      ]}
      onSelect={(key) => {
        const next: Kind = key === "advance" ? "advance" : "expense";
        if (next === (target ?? active)) return;
        setTarget(next);
        start(() => router.push(hrefs[next], { scroll: false }));
      }}
    />
  );
}
