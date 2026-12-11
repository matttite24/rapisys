"use client";

import { useTransition } from "react";
import { RefreshCwIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Botón de icono para actualizar un panel lateral (que tapa la barra inferior con su «Actualizar»). El icono gira mientras llegan los datos.
export function PanelRefreshButton({ onRefresh }: { onRefresh: () => Promise<unknown> | void }) {
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-8 shrink-0 rounded-lg hover:bg-foreground/[0.08]"
      aria-label="Actualizar datos"
      title="Actualizar datos (Alt + R)"
      disabled={pending}
      onClick={() => start(async () => { await onRefresh(); })}
    >
      <HugeiconsIcon icon={RefreshCwIcon} strokeWidth={1.75} className={cn("size-4", pending && "animate-spin motion-reduce:animate-none")} />
    </Button>
  );
}
