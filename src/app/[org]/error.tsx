"use client";

import { Button } from "@/components/ui/button";
import { StatusPage } from "@/components/status-page";

// Si una pantalla de la organización falla, en vez de quedar en blanco se muestra el aviso y un reintento.
export default function OrgError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <StatusPage compact title="No se pudo cargar esta pantalla">
      <Button variant="outline" onClick={() => retry()}>
        Reintentar
      </Button>
    </StatusPage>
  );
}
