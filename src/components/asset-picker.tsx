"use client";

import { useState } from "react";
import { SearchInput } from "@/components/search-input";
import { ASSET_KIND_LABEL, type AssetKind } from "@/lib/items";
import { searchAssetChoices, type AssetChoice } from "@/lib/item-quick-actions";
import { useDebouncedSearch } from "@/lib/use-debounced-search";

// Buscador para agregar un activo (vehículo, maquinaria…) a un item: busca en el catálogo mientras se escribe y deja elegir uno.
// Los ya agregados no aparecen en los resultados. No carga el catálogo completo.
export function AssetPicker({ org, selected, onAdd }: { org: string; selected: { id: string }[]; onAdd: (asset: AssetChoice) => void }) {
  const [q, setQ] = useState("");
  const { results, loading, error, run, clear } = useDebouncedSearch((text: string) => searchAssetChoices(org, text));
  const taken = new Set(selected.map((a) => a.id));
  const shown = results?.filter((r) => !taken.has(r.id)) ?? null;

  return (
    <div
      className="relative max-w-xl"
      // Al entrar al campo sin texto se ofrecen los primeros activos del catálogo.
      onFocus={() => {
        if (!q.trim() && results === null && !loading) run("", 0);
      }}
      // Al salir del campo (a otro control) la lista se cierra.
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) clear();
      }}
    >
      <SearchInput
        variant="field"
        label="Buscar activo compatible"
        placeholder="Buscar por nombre, marca, modelo, placa o serie"
        value={q}
        onChange={(v) => {
          setQ(v);
          if (v.trim()) run(v);
          else clear();
        }}
        onKeyDown={(e) => e.key === "Escape" && clear()}
      />
      {(results !== null || loading || error) && (
        <ul
          aria-label="Activos"
          aria-busy={loading}
          onMouseDown={(e) => e.preventDefault()}
          className="absolute top-full right-0 left-0 z-20 mt-1 max-h-64 divide-y overflow-y-auto border bg-popover shadow-overlay"
        >
          {error ? (
            <li role="alert" className="px-3 py-2 text-sm text-destructive">{error}</li>
          ) : shown === null ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">Buscando…</li>
          ) : shown.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">{results && results.length > 0 ? "Ya agregaste los activos que coinciden." : "Ningún activo coincide."}</li>
          ) : (
            <>
              {shown.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-accent"
                    onClick={() => {
                      onAdd(a);
                      setQ("");
                      clear();
                    }}
                  >
                    <span>{a.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {[ASSET_KIND_LABEL[a.kind as AssetKind], a.detail].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
              {results && results.length >= 15 && <li className="px-3 py-2 text-xs text-muted-foreground">Escribe más para acotar la búsqueda.</li>}
            </>
          )}
        </ul>
      )}
    </div>
  );
}
