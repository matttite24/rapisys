"use client";

import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { downloads, type ActiveDownload } from "@/lib/download-file";

const NONE: ActiveDownload[] = [];

// Modal «Generando…» mientras el servidor arma un Excel o un PDF. Está montado una sola vez (en el layout raíz) y sirve para todas
// las descargas que pasan por `downloadFile`.
export function DownloadOverlay() {
  const active = useSyncExternalStore(downloads.subscribe, downloads.snapshot, () => NONE);
  const current = active[0];
  return (
    <Dialog open={!!current} onOpenChange={() => {}}>
      <DialogContent showCloseButton={false} className="justify-items-center gap-4 text-center sm:max-w-xs">
        <span aria-hidden className="size-8 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
        <DialogTitle>Generando {current?.label === "PDF" ? "el PDF" : current?.label === "Excel" ? "el Excel" : "el archivo"}…</DialogTitle>
        <DialogDescription>La descarga empieza sola al terminar. Los reportes grandes pueden tardar unos segundos.</DialogDescription>
        <Button type="button" variant="outline" size="sm" onClick={() => current?.cancel()}>
          Cancelar
        </Button>
      </DialogContent>
    </Dialog>
  );
}
