"use client";

import { ViewTabs } from "@/components/view-tabs";

export type DeliveryView = "lista" | "completa";
const VIEWS = [
  { key: "lista", label: "Resumen" },
  { key: "completa", label: "Lista detallada" },
];

// Pestañas de Entregas: el resumen de las entregas y la lista detallada de items entregados.
export function DeliveryTabs({ active, children }: { active: DeliveryView; children: React.ReactNode }) {
  return <ViewTabs label="Vistas de entregas" views={VIEWS} active={active}>{children}</ViewTabs>;
}
