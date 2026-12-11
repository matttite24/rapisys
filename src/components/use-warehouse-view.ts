"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useListFilterNavigation } from "@/components/list-filter-navigation";
import { loadWarehouse } from "@/lib/warehouse-data";
import { filterWarehouse, stockFilter, warehouseKind, type StockFilter, type WarehouseKind, type WarehouseView } from "@/lib/warehouse";
import { cleanSearch } from "@/lib/search";
const key = (kind: string, q: string, page: number, stock: StockFilter = "") => JSON.stringify([kind, q, page, stock]);

export function useWarehouseView(org: string, initial: WarehouseView) {
  const source = useMemo(() => ({ org, initial, cache: new Map([[key(initial.kind, initial.q, initial.page, initial.stock ?? ""), initial]]) }), [org, initial]);
  const [selection, setSelection] = useState<{ source: typeof source; view: WarehouseView; loading: boolean; error: string } | null>(null);
  const current = selection?.source === source ? selection : { view: initial, loading: false, error: "" };
  const lifecycle = useRef<{ source: typeof source; active: boolean } | null>(null);
  const sequence = useRef(0), timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const path = `/${org}/bodega`;
  useEffect(() => {
    const life = { source, active: true }, pendingTimers = timers.current;
    lifecycle.current = life;
    return () => { life.active = false; pendingTimers.forEach(clearTimeout); pendingTimers.clear(); };
  }, [source]);

  // `stockSelected`: filtro de existencias (solo Items). Sin indicarlo se conserva el actual; al cambiar de catálogo se quita.
  async function select(kind: WarehouseKind, page = 1, search = current.view.q, updateUrl = true, retry = false, stockSelected?: StockFilter) {
    const q = cleanSearch(search).slice(0, 200);
    const stock: StockFilter = kind === "items" ? (stockSelected ?? current.view.stock ?? "") : "";
    if (!retry && kind === current.view.kind && q === current.view.q && page === current.view.page && stock === (current.view.stock ?? "") && !current.loading && !current.error) return;
    const request = ++sequence.current;
    if (updateUrl) {
      const params = new URLSearchParams(q ? { q } : {});
      if (kind !== "items") params.set("vista", kind);
      if (stock) params.set("existencias", stock);
      if (page > 1) params.set("page", String(page));
      const href = `${path}${params.size ? `?${params}` : ""}`;
      if (window.location.pathname + window.location.search !== href) window.history.pushState(null, "", href);
    }
    let cached = retry ? undefined : source.cache.get(key(kind, q, page, stock));
    const complete = source.cache.get(key(kind, "", 1, stock));
    // El filtro de la búsqueda en memoria solo vale cuando ya se tiene el catálogo completo con ese mismo filtro de existencias.
    if (!cached && !retry && complete && complete.total === complete.rows.length && page === 1) cached = { ...filterWarehouse(complete, q), ...(stock ? { stock } : {}) } as WarehouseView;
    if (cached) { setSelection({ source, view: cached, loading: false, error: "" }); return; }
    // En el mismo catálogo las filas actuales se quedan (atenuadas) hasta que llegan las nuevas: una respuesta rápida no parpadea.
    // Al cambiar de catálogo se vacía, para no presentar filas del catálogo anterior.
    const same = kind === current.view.kind;
    const view = { kind, rows: same ? current.view.rows : [], q, page, total: same ? current.view.total : 0, ...(stock ? { stock } : {}) } as WarehouseView;
    setSelection({ source, view, loading: true, error: "" });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 15000); timers.current.add(timer); });
      const result = await Promise.race([loadWarehouse(org, kind, q, page, stock), timeout]);
      if (lifecycle.current?.source !== source || !lifecycle.current?.active || request !== sequence.current) return;
      if (!result.view) throw new Error(result.error || "No se pudo cargar el catálogo.");
      source.cache.set(key(kind, q, page, stock), result.view);
      setSelection({ source, view: result.view, loading: false, error: "" });
    } catch (error) {
      if (lifecycle.current?.source !== source || !lifecycle.current?.active || request !== sequence.current) return;
      setSelection({ source, view, loading: false, error: error instanceof Error && error.message !== "timeout" ? error.message : "La consulta está tardando demasiado. Reintenta la carga." });
    } finally { if (timer) { clearTimeout(timer); timers.current.delete(timer); } }
  }
  useListFilterNavigation((href) => {
    const url = new URL(href, window.location.origin);
    if (window.location.pathname !== path || url.pathname !== path) return false;
    void select(warehouseKind(url.searchParams.get("vista") ?? ""), 1, url.searchParams.get("q") ?? current.view.q, true, false, stockFilter(url.searchParams.get("existencias")));
    return true;
  });
  useEffect(() => {
    const restore = () => {
      if (window.location.pathname !== path) return;
      const params = new URLSearchParams(window.location.search);
      void select(warehouseKind(params.get("vista") ?? ""), Number(params.get("page") ?? 1), params.get("q") ?? "", false, false, stockFilter(params.get("existencias")));
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  });
  return { view: current.view, loading: current.loading, error: current.error, select,
    retry: () => select(current.view.kind, current.view.page, current.view.q, false, true, current.view.stock ?? "") };
}
