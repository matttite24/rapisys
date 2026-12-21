import { useCallback, useMemo, useSyncExternalStore } from "react";

// Preferencias de la barra de pestañas de un proceso que son un conjunto de listas, recordadas en este navegador:
//  · las que se quitaron de la barra (no se borra nada: todas siguen en «Todas las listas»), y
//  · las favoritas (van siempre primero).
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

function useStoredIds(key: string): { ids: ReadonlySet<string>; save: (next: Set<string>) => void } {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(key) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  const ids = useMemo(() => new Set(raw ? raw.split(",") : []), [raw]);
  const save = useCallback(
    (next: Set<string>) => {
      try {
        if (next.size) localStorage.setItem(key, [...next].join(","));
        else localStorage.removeItem(key);
      } catch {}
      listeners.forEach((l) => l());
    },
    [key],
  );
  return { ids, save };
}

export function useHiddenLists(scope: string): { hidden: ReadonlySet<string>; hide: (id: string) => void; show: (id: string) => void; showAll: () => void } {
  const { ids: hidden, save } = useStoredIds(`rapisys.hidden-lists.${scope}`);
  const hide = useCallback((id: string) => save(new Set([...hidden, id])), [hidden, save]);
  const show = useCallback((id: string) => hidden.has(id) && save(new Set([...hidden].filter((x) => x !== id))), [hidden, save]);
  const showAll = useCallback(() => save(new Set()), [save]);
  return { hidden, hide, show, showAll };
}

export function useFavoriteLists(scope: string): { favorites: ReadonlySet<string>; toggleFavorite: (id: string) => void } {
  const { ids: favorites, save } = useStoredIds(`rapisys.favorite-lists.${scope}`);
  const toggleFavorite = useCallback(
    (id: string) => save(new Set(favorites.has(id) ? [...favorites].filter((x) => x !== id) : [...favorites, id])),
    [favorites, save],
  );
  return { favorites, toggleFavorite };
}
