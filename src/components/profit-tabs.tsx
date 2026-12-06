"use client";

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { DeliveryTruck01Icon, Invoice01Icon, Layers01Icon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { FolderTabs } from "@/components/folder-tabs";
import { PageFigures, type PageFigure } from "@/components/page-shortcuts";
import { cn } from "@/lib/utils";

const ICONS = { facturas: Invoice01Icon, gastos: Wallet01Icon, consolidado: DeliveryTruck01Icon, items: Layers01Icon } as const;

export type ProfitTab = { key: string; label: string; count: number };

// Pestañas de la revisión, con forma de carpeta. La pestaña viaja en la dirección (?pestana=) y el servidor entrega solo
// el contenido de la activa: cambiarla pide únicamente esa pestaña. Cada entrega se abre desde la Lista de entregas.
export function ProfitTabs({
  tabs,
  activeKey,
  top,
  figures,
  note,
  children,
}: {
  tabs: ProfitTab[];
  activeKey: string;
  top?: React.ReactNode;
  figures: PageFigure[];
  note?: React.ReactNode;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  function select(key: string) {
    startTransition(() => router.replace(`${pathname}?pestana=${encodeURIComponent(key)}`, { scroll: false }));
  }
  const current = tabs.find((t) => t.key === activeKey) ?? tabs[0];

  return (
    <>
      {top}
      <FolderTabs
        label="Revisión por facturas, gastos y entregas"
        tabs={tabs.map((t) => ({ key: t.key, label: t.label, count: t.count, icon: ICONS[t.key as keyof typeof ICONS] }))}
        activeKey={current?.key}
        onSelect={select}
      />
      <PageFigures figures={figures} />
      {note && <p className="border-b px-4 py-3 text-xs text-muted-foreground">{note}</p>}
      <div aria-busy={pending} className={cn("transition-opacity", pending && "opacity-60")}>
        {children}
      </div>
    </>
  );
}
