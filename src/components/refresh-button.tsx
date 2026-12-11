"use client";

import { useCallback, useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCwIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

// Una pantalla con datos propios guardados en el navegador (por ejemplo, el panel de Abastecimiento con sus facturas) registra aquí
// cómo actualizarse: el botón llama a eso en lugar de solo volver a pedir la página. Una sola a la vez: la pantalla abierta.
let handler: (() => Promise<unknown> | void) | null = null;
export function useRefreshHandler(fn: () => Promise<unknown> | void) {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    const own = () => ref.current();
    handler = own;
    return () => {
      if (handler === own) handler = null;
    };
  }, []);
}

// Actualizar los datos de la pantalla sin recargar la página: se conservan la barra lateral, el scroll, los filtros y lo
// escrito. Sirve cuando algo cambió en otra pestaña (un item, un activo) y esta ya quedó vieja. Va al inicio de la barra
// inferior, con su atajo Alt + R.
export function RefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const refresh = useCallback(
    () =>
      start(async () => {
        if (handler) await handler();
        else router.refresh();
        toast.success("Información actualizada");
      }),
    [router],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyR" || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      refresh();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [refresh]);

  return (
    <button
      type="button"
      onClick={refresh}
      disabled={pending}
      aria-label="Actualizar los datos"
      title="Actualizar los datos (Alt + R)"
      className="flex shrink-0 items-center gap-2 border-r px-4 text-xs text-muted-foreground transition-colors outline-none hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
    >
      <HugeiconsIcon icon={RefreshCwIcon} strokeWidth={1.75} className={cn("size-4", pending && "animate-spin")} />
      <span className="hidden xl:inline">Actualizar</span>
      <span className="flex gap-0.5">
        <Kbd soft>Alt</Kbd>
        <Kbd soft>R</Kbd>
      </span>
    </button>
  );
}
