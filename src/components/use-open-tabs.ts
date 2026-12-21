import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";

// Pestañas abiertas por la persona en una pantalla (por ejemplo, las entregas abiertas en Utilidad), recordadas en este navegador.
// Solo se guardan los ids, en el orden en que se abrieron; no toca nada en el servidor.
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
const noop = () => () => {};
const read = (key: string) => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};
const write = (key: string, ids: string[]) => {
  try {
    if (ids.length) localStorage.setItem(key, ids.join(","));
    else localStorage.removeItem(key);
  } catch {}
  listeners.forEach((l) => l());
};

// `valid`: los ids que existen ahora; los guardados que ya no existen (entrega anulada o borrada) se ignoran y se limpian.
// `current`: la pestaña abierta en este momento (va en la dirección): se agrega sola a las abiertas.
export function useOpenTabs(scope: string, valid: readonly string[], current?: string) {
  const key = `rapisys.open-tabs.${scope}`;
  const raw = useSyncExternalStore(subscribe, () => read(key), () => "");
  // Al hidratar, `raw` aún es el del servidor (vacío): no se escribe hasta leer lo guardado, o se pisaría.
  const ready = useSyncExternalStore(noop, () => true, () => false);
  const stored = useMemo(() => (raw ? raw.split(",") : []), [raw]);
  const validSet = useMemo(() => new Set(valid), [valid]);
  const open = useMemo(() => {
    const ids = stored.filter((id) => validSet.has(id));
    return current && validSet.has(current) && !ids.includes(current) ? [...ids, current] : ids;
  }, [stored, validSet, current]);
  // Lo que se muestra y lo guardado se mantienen iguales: aquí solo se escribe en el almacenamiento, no en el estado.
  const openSig = open.join(",");
  useEffect(() => {
    if (ready && openSig !== raw && (valid.length > 0 || raw === "")) write(key, openSig ? openSig.split(",") : []);
  }, [ready, openSig, raw, key, valid.length]);
  const close = useCallback((id: string) => write(key, open.filter((x) => x !== id)), [key, open]);
  return { open, close };
}
