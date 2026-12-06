"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { searchAssets, type AssetResult } from "@/lib/contract-list-actions";
import { setLineAsset } from "@/lib/supply-actions";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { cn } from "@/lib/utils";

export type LineAsset = { id: string; name: string } | null;

// Activo de una línea del proceso: muestra el asignado y, al tocarlo, abre un buscador del catálogo para cambiarlo o quitarlo.
// Sin permiso (proceso cerrado) solo se ve el nombre.
export function LineAssetPicker({
  org,
  contractId,
  lineId,
  line,
  asset,
  canAct,
}: {
  org: string;
  contractId: string;
  lineId: string;
  // «Línea 3», para los lectores de pantalla.
  line: string;
  asset: LineAsset;
  canAct: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pending, start] = useTransition();
  // El nombre elegido se ve al instante; el servidor confirma y refresca.
  const [local, setLocal] = useState<LineAsset | undefined>(undefined);
  const shown = local === undefined ? asset : local;
  const { results, loading, error, run, clear } = useDebouncedSearch((text: string) => searchAssets(org, text));

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) run("", 0);
    else {
      setQ("");
      clear();
    }
  }

  function choose(next: AssetResult | null) {
    const prev = local;
    setLocal(next ? { id: next.id, name: next.name } : null);
    setOpen(false);
    start(async () => {
      const res = await setLineAsset(org, contractId, lineId, next?.id ?? null);
      if (res?.error) {
        setLocal(prev);
        toast.error(res.error);
        return;
      }
      router.refresh();
    });
  }

  const label = shown ? <span className="break-words">{shown.name}</span> : <span className="text-muted-foreground/60">{canAct ? "Asignar" : "—"}</span>;
  if (!canAct) return <span className="text-sm">{label}</span>;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        onClick={(e) => e.stopPropagation()}
        aria-label={shown ? `Activo de la ${line}: ${shown.name}. Cambiar` : `Asignar activo a la ${line}`}
        className={cn(
          "min-h-7 max-w-full rounded-md px-1.5 py-0.5 text-left text-sm transition-colors hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          pending && "opacity-60",
        )}
      >
        {label}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-0 p-0" onClick={(e) => e.stopPropagation()}>
        <label className="flex h-11 items-center gap-2 border-b px-3">
          <HugeiconsIcon icon={Search01Icon} className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              run(e.target.value);
            }}
            placeholder="Buscar activo por nombre, marca o serie"
            aria-label="Buscar activo"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>
        <ul aria-label="Activos" className="max-h-64 divide-y overflow-y-auto">
          {error && <li role="alert" className="p-3 text-sm text-destructive">{error}</li>}
          {!error && loading && <li className="p-3 text-sm text-muted-foreground">Buscando…</li>}
          {!error && !loading && results?.length === 0 && <li className="p-3 text-sm text-muted-foreground">Ningún activo coincide.</li>}
          {results?.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                aria-current={shown?.id === a.id ? "true" : undefined}
                onClick={() => choose(a)}
                className={cn("flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-accent", shown?.id === a.id && "bg-foreground/[0.06]")}
              >
                <span className="text-sm font-medium">{a.name}</span>
                {[a.brand, a.model, a.serial].some(Boolean) && (
                  <span className="font-mono text-xs text-muted-foreground">{[a.brand, a.model, a.serial].filter(Boolean).join(" · ")}</span>
                )}
              </button>
            </li>
          ))}
          {results && results.length >= 12 && <li className="p-3 text-xs text-muted-foreground">Se muestran los primeros 12. Afina la búsqueda.</li>}
        </ul>
        {shown && (
          <button type="button" onClick={() => choose(null)} className="flex min-h-10 items-center gap-2 border-t px-3 text-left text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
            <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
            Quitar el activo de esta línea
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
