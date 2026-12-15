"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { HeaderAction } from "@/components/header-action";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { PageFigures, PagePagination } from "@/components/page-shortcuts";
import { PageSection } from "@/components/page-section";
import { SearchBar } from "@/components/url-search";
import { SearchInput } from "@/components/search-input";
import { AssetImport } from "@/components/asset-import";
import { ItemImport } from "@/components/item-import";
import { Button, buttonVariants } from "@/components/ui/button";
import { useWarehouseView } from "@/components/use-warehouse-view";
import { WarehouseAssetsTable, WarehouseItemsTable } from "@/components/warehouse-tables";
import { ListFallback } from "@/components/list-fallback";
import { STOCK_FILTERS, stockFilter, warehouseKind, type StockFilter, type WarehouseKind, type WarehouseView } from "@/lib/warehouse";
import { cn } from "@/lib/utils";
import { useSlow } from "@/components/filter-pending";

// Textos de cada catálogo de la bodega.
const COPY = {
  items: { search: "Buscar items", placeholder: "Buscar por nombre, códigos, números de parte, descripción, línea o categoría", noun: "item", plural: "items", title: "Items de bodega", newLabel: "Nuevo item", newPath: "nuevo", image: "Dolly", empty: "Todavía no hay items en la bodega.", figure: ["Item", "Items"] },
  activos: { search: "Buscar activos", placeholder: "Buscar por nombre, marca, modelo, serie, placa o identificación", noun: "activo", plural: "activos", title: "Activos", newLabel: "Nuevo activo", newPath: "activos/nuevo", image: "Forklift", empty: "Todavía no hay activos. Registra los vehículos y la maquinaria a los que sirven tus items.", figure: ["Activo", "Activos"] },
} as const;

function WarehouseSearch({ kind, q, onSearch }: { kind: WarehouseKind; q: string; onSearch: (text: string) => void }) {
  const [draft, setDraft] = useState({ q, text: q });
  if (draft.q !== q) setDraft({ q, text: q });
  return <SearchInput label={COPY[kind].search} placeholder={COPY[kind].placeholder}
    value={draft.q === q ? draft.text : q} onChange={(text) => setDraft({ q, text })} onSearch={onSearch} />;
}
// Solo en Items: ver todos, los que tienen unidades en bodega o los que no.
function StockFilterBar({ stock, onSelect }: { stock: string; onSelect?: (key: StockFilter) => void }) {
  return (
    <div role="group" aria-label="Filtrar por existencias" className="flex overflow-x-auto border-b bg-surface-strong/60 [scrollbar-width:none]">
      {STOCK_FILTERS.map((f) => (
        <button
          key={f.key || "todos"}
          type="button"
          aria-pressed={f.key === stock}
          onClick={() => onSelect?.(f.key)}
          className={cn(
            "-mb-px flex h-11 shrink-0 items-center border-b-2 px-4 text-sm transition-colors",
            f.key === stock ? "border-b-brand font-semibold text-foreground" : "border-b-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}

// Columnas de cada vista (las mismas que pinta warehouse-tables): la carga muestra la cabecera real, solo las filas en esqueleto.
const FALLBACK_COLUMNS = {
  items: ["N.º de parte", "Item", { title: "Existencias", right: true }, { title: "Costo c/IVA", right: true }, { title: "Margen", right: true }, { title: "Precio de venta", right: true }],
  activos: ["Tipo", "Nombre", "N.º unidad", "Marca / modelo", { title: "Año", right: true }, "Placa / código"],
} as const;

// Primera carga de la bodega: búsqueda, filtros de existencias y cabecera de la vista pedida (?vista=, ?existencias=) ya en su sitio.
export function WarehouseFallback() {
  const sp = useSearchParams();
  const kind = warehouseKind(sp.get("vista") ?? "");
  return (
    <ListFallback
      columns={FALLBACK_COLUMNS[kind]}
      search={{ label: COPY[kind].search, placeholder: COPY[kind].placeholder }}
      before={kind === "items" ? <StockFilterBar stock={stockFilter(sp.get("existencias"))} /> : undefined}
    />
  );
}

export function WarehouseError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const router = useRouter();
  return <div role="alert" className="space-y-3 p-6"><p className="text-sm text-destructive">{message}</p><Button variant="outline" onClick={onRetry ?? (() => router.refresh())}>Reintentar</Button></div>;
}
export function WarehouseBoard({ org, initial }: { org: string; initial: WarehouseView }) {
  const { view, loading, error, select, retry } = useWarehouseView(org, initial);
  // Las cifras y la paginación siguen a la vista mientras la respuesta es rápida; si tarda, se marcan como pendientes.
  const slow = useSlow(loading);
  const { kind, q, total, page } = view;
  const stock = view.stock ?? "";
  const stockLabel = STOCK_FILTERS.find((f) => f.key === stock)?.label.toLowerCase() ?? "";
  const copy = COPY[kind], noun = copy.noun;
  const newHref = `/${org}/bodega/${copy.newPath}`;
  const params = { ...(q ? { q } : {}), ...(kind !== "items" ? { vista: kind } : {}), ...(stock ? { existencias: stock } : {}) };
  const shownTotal = slow || error ? 0 : total;
  return <>
    <h1 className="sr-only">{copy.title}</h1>
    {kind === "activos" ? <AssetImport org={org} /> : kind === "items" ? <ItemImport org={org} /> : null}
    <HeaderAction icon={Add01Icon} label={copy.newLabel} href={newHref} />
    <PageFigures figures={[{ label: total === 1 ? copy.figure[0] : copy.figure[1], value: slow || error ? "—" : String(total), ...(q ? { note: "Resultados de búsqueda" } : stock ? { note: stockLabel[0].toUpperCase() + stockLabel.slice(1) } : {}) }]} />
    <SearchBar><WarehouseSearch key={kind} kind={kind} q={q} onSearch={(text) => void select(kind, 1, text)} /></SearchBar>
    <PageSection className="p-0">
      {/* Solo en Items: ver todos, los que tienen unidades en bodega o los que no. */}
      {kind === "items" && <StockFilterBar stock={stock} onSelect={(key) => void select(kind, 1, q, true, false, key)} />}
      {error ? <WarehouseError message={error} onRetry={() => void retry()} /> : (() => {
        // Sin resultados la cabecera de la tabla sigue a la vista y el aviso va centrado debajo.
        const empty = !loading && view.rows.length === 0 ? (
          <EmptyState fill image={q || stock ? NO_RESULTS_IMAGE : copy.image}
            action={!q && !stock && <Link href={newHref} className={buttonVariants({ variant: "brand" })}>Crear el primero</Link>}>
            {q ? `Ningún ${noun} coincide con la búsqueda.` : stock ? `No hay items ${stock === "con" ? "con" : "sin"} existencias.` : copy.empty}
          </EmptyState>
        ) : undefined;
        return view.kind === "items" ? <WarehouseItemsTable org={org} rows={view.rows} loading={loading} empty={empty} /> : <WarehouseAssetsTable org={org} rows={view.rows} loading={loading} empty={empty} />;
      })()}
      <PagePagination basePath={`/${org}/bodega`} page={page} total={shownTotal} params={params} />
    </PageSection>
  </>;
}
