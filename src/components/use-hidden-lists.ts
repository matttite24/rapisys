import { useCallback, useMemo, useSyncExternalStore } from "react";

// Listas que se quitaron de la barra de pestañas de un proceso, recordadas entre visitas. No se borra nada: todas siguen en el
// cajón «Todas las listas». Se guarda por proceso, en el navegador.
const listeners = new Set<() => void>();
const keyOf = (scope: string) => `rapisys.hidden-lists.${scope}`;

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

export function useHiddenLists(scope: string): { hidden: ReadonlySet<string>; hide: (id: string) => void; show: (id: string) => void; showAll: () => void } {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(keyOf(scope)) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  const hidden = useMemo(() => new Set(raw ? raw.split(",") : []), [raw]);
  const write = useCallback(
    (next: Set<string>) => {
      try {
        if (next.size) localStorage.setItem(keyOf(scope), [...next].join(","));
        else localStorage.removeItem(keyOf(scope));
      } catch {}
      listeners.forEach((l) => l());
    },
    [scope],
  );
  const hide = useCallback((id: string) => write(new Set([...hidden, id])), [hidden, write]);
  const show = useCallback((id: string) => hidden.has(id) && write(new Set([...hidden].filter((x) => x !== id))), [hidden, write]);
  const showAll = useCallback(() => write(new Set()), [write]);
  return { hidden, hide, show, showAll };
}
