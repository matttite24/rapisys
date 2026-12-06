"use client";

import { Button } from "@/components/ui/button";
import { HomeLink, StatusPage } from "@/components/status-page";

export default function RootError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <StatusPage title="Algo salió mal">
      <Button onClick={() => retry()}>Reintentar</Button>
      <HomeLink />
    </StatusPage>
  );
}
