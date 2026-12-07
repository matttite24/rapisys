"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { SearchInput } from "@/components/search-input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { recentAssets, searchAssets, setListAsset, type AssetResult } from "@/lib/contract-list-actions";
import { useDebouncedSearch } from "@/lib/use-debounced-search";

// Asigna un activo del catálogo a una lista general ya creada: la lista toma su nombre y sus datos.
export function ListAssetDialog({
  org,
  contractId,
  listId,
  open,
  onOpenChange,
}: {
  org: string;
  contractId: string;
  listId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [q, setQ] = useState("");
  const { results, error: searchError, run, clear } = useDebouncedSearch((text: string) => searchAssets(org, text));
  const [recents, setRecents] = useState<AssetResult[] | null>(null);
  const [recentError, setRecentError] = useState("");
  const [saving, start] = useTransition();

  // Al abrir se piden los recientes (pueden haber activos nuevos desde la última vez).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void recentAssets(org)
      .then((r) => { if (alive) { setRecentError(""); setRecents(r); } })
      .catch(() => { if (alive) setRecentError("No se pudieron cargar los activos recientes."); });
    return () => {
      alive = false;
      clear();
    };
  }, [open, org, clear]);

  const searching = q.trim().length >= 2;
  const shown = searching ? results : recents;
  const queryError = searching ? searchError : recentError;

  function close(next: boolean) {
    onOpenChange(next);
    if (!next) {
      setQ("");
      setRecents(null);
    }
  }

  function choose(asset: AssetResult) {
    start(async () => {
      const res = await setListAsset(org, contractId, listId, asset.id);
      if (res?.error) return void toast.error(res.error);
      toast.success(`Activo «${asset.name}» asignado a la lista.`);
      close(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90svh] gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <DialogHeader className="border-b p-6">
          <DialogTitle>Asignar activo a la lista</DialogTitle>
          <DialogDescription>La lista toma el nombre y los datos del activo. Las líneas no cambian.</DialogDescription>
        </DialogHeader>
        <div className="flex h-12 border-b">
          <SearchInput
            label="Buscar activo"
            placeholder="Escribe 2 letras para buscar"
            value={q}
            onChange={(value) => {
              setQ(value);
              if (value.trim().length < 2) clear();
              else run(value);
            }}
            autoFocus
          />
        </div>
        <p className="border-b px-4 py-2 text-xs font-medium text-muted-foreground">{searching ? "Resultados" : "Recientes"}</p>
        <ul aria-label={searching ? "Resultados de la búsqueda" : "Activos recientes"} className="max-h-72 min-h-24 divide-y overflow-y-auto">
          {queryError && <li role="alert" className="p-4 text-sm text-destructive">{queryError}</li>}
          {!queryError && shown === null && <li className="p-4 text-sm text-muted-foreground">{searching ? "Buscando…" : "Cargando…"}</li>}
          {shown?.length === 0 && (
            <li className="p-4 text-sm text-muted-foreground">
              {searching ? "Ningún activo coincide con la búsqueda." : "Aún no hay activos recientes. Escribe para buscar."}
            </li>
          )}
          {shown?.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                disabled={saving}
                className="flex min-h-14 w-full flex-col items-start gap-0.5 px-4 py-3 text-left hover:bg-accent disabled:opacity-60"
                onClick={() => choose(a)}
              >
                <span className="font-medium">{a.name}</span>
                {[a.brand, a.model, a.serial].some(Boolean) && (
                  <span className="font-mono text-xs text-muted-foreground">{[a.brand, a.model, a.serial].filter(Boolean).join(" · ")}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
