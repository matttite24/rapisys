import { useCallback, useMemo, useSyncExternalStore } from "react";
import { readView, type GridView } from "@/lib/grid-view";

// Vistas de los reportes en pantalla, recordadas en este navegador. La vista en uso es de cada proceso; las guardadas con nombre son
// del reporte y sirven en todos los procesos.
const listeners = new Set<() => void>();
// Copia en memoria: si el navegador no deja guardar, la vista igual funciona mientras la página esté abierta.
const memory = new Map<string, string>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
function read(key: string): string {
  const kept = memory.get(key);
  if (kept !== undefined) return kept;
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function write(key: string, value: unknown) {
  const raw = JSON.stringify(value);
  try {
    localStorage.setItem(key, raw);
    memory.delete(key);
  } catch {
    memory.set(key, raw);
  }
  listeners.forEach((l) => l());
}
function parse(raw: string): unknown {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export type SavedView = { name: string; view: GridView };

export function useGridViews(report: string, sheet: string, scope: string) {
  const currentKey = `rapisys.grid.${report}.${sheet}.${scope}`;
  const savedKey = `rapisys.grid-views.${report}.${sheet}`;
  const currentRaw = useSyncExternalStore(subscribe, () => read(currentKey), () => "");
  const savedRaw = useSyncExternalStore(subscribe, () => read(savedKey), () => "");
  const view = useMemo(() => readView(parse(currentRaw)), [currentRaw]);
  const saved = useMemo((): SavedView[] => {
    const list = parse(savedRaw);
    return Array.isArray(list) ? list.filter((x) => typeof x?.name === "string").map((x) => ({ name: x.name, view: readView(x.view) })) : [];
  }, [savedRaw]);
  const setView = useCallback((next: GridView) => write(currentKey, next), [currentKey]);
  // Guardar con un nombre que ya existe la reemplaza.
  const save = (name: string) => write(savedKey, [...saved.filter((s) => s.name !== name), { name, view }]);
  const remove = (name: string) => write(savedKey, saved.filter((s) => s.name !== name));
  return { view, setView, saved, save, remove };
}
