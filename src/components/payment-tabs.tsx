"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { FolderTabs } from "@/components/folder-tabs";

type Kind = "expense" | "advance";

// Pagos del proceso: dos listas de movimientos que afectan Bancos y no pasan por una factura de compra. «Gastos» y «Anticipos» son
// pantallas distintas (cada una con su registro) bajo un mismo layout: las pestañas se dibujan UNA vez y no se desmontan al cambiar,
// así no parpadean ni pierden el clic; solo la lista de abajo se recarga. Los pagos y créditos de cada factura van en su pestaña Pagos.
export function PaymentTabs() {
  const router = useRouter();
  const path = usePathname();
  const [, start] = useTransition();
  const base = /^(.*\/contratos\/[^/]+)/.exec(path)?.[1] ?? "";
  const current: Kind = /\/pagos(?:\/|$)/.test(path) ? "advance" : "expense";
  // La pestaña tocada se marca ya, sin esperar a que cargue la otra lista; al llegar, manda la dirección.
  const [target, setTarget] = useState<Kind | null>(null);
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    setTarget(null);
  }
  const hrefs: Record<Kind, string> = { expense: `${base}/gastos`, advance: `${base}/pagos?tipo=advance` };
  // Las dos listas quedan precargadas: el cambio de pestaña no espera la primera respuesta del servidor.
  useEffect(() => {
    if (!base) return;
    router.prefetch(`${base}/gastos`);
    router.prefetch(`${base}/pagos?tipo=advance`);
  }, [router, base]);
  const shown = target ?? current;
  return (
    <FolderTabs
      label="Gastos y anticipos del proceso"
      sticky={false}
      activeKey={shown}
      tabs={[
        { key: "expense", label: "Gastos" },
        { key: "advance", label: "Anticipos" },
      ]}
      onSelect={(key) => {
        const next: Kind = key === "advance" ? "advance" : "expense";
        if (next === shown) return;
        setTarget(next);
        start(() => router.push(hrefs[next], { scroll: false }));
      }}
    />
  );
}
