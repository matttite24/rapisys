import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";

// Preferencias de las pestañas de listas, recordadas en este navegador:
//  · el orden que la persona les dio (por proceso), y
//  · la última lista abierta en cada sección (por proceso y sección: Listas y Abastecimiento recuerdan la suya).
// No se guarda nada en el servidor y no se borra ninguna lista: solo cambia cómo se ven.
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

function read(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {}
  listeners.forEach((l) => l());
}

// Las listas en el orden guardado; las que no están en él (nuevas) van al final, en su orden de siempre.
export function orderLists<T extends { id: string }>(lists: readonly T[], saved: readonly string[]): T[] {
  const rank = new Map(saved.map((id, i) => [id, i]));
  return lists
    .map((l, i) => ({ l, i }))
    .sort((a, b) => (rank.get(a.l.id) ?? Infinity) - (rank.get(b.l.id) ?? Infinity) || a.i - b.i)
    .map((x) => x.l);
}

// Mueve `id` al lugar de `target` (a su izquierda si venía de la derecha, a su derecha si venía de la izquierda).
export function moveTo(ids: readonly string[], id: string, target: string): string[] {
  const from = ids.indexOf(id);
  const to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return [...ids];
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

export function useListOrder<T extends { id: string }>(
  scope: string,
  lists: readonly T[],
  favorites?: ReadonlySet<string>,
): { ordered: T[]; move: (id: string, target: string) => void } {
  const key = `rapisys.list-order.${scope}`;
  const raw = useSyncExternalStore(subscribe, () => read(key), () => "");
  const ordered = useMemo(() => {
    const byUser = orderLists(lists, raw ? raw.split(",") : []);
    // Las favoritas van siempre primero; entre ellas (y entre las demás) se respeta el orden de la persona.
    return favorites?.size ? [...byUser.filter((l) => favorites.has(l.id)), ...byUser.filter((l) => !favorites.has(l.id))] : byUser;
  }, [lists, raw, favorites]);
  const move = useCallback(
    (id: string, target: string) => {
      const next = moveTo(ordered.map((l) => l.id), id, target);
      write(key, next.join(","));
    },
    [ordered, key],
  );
  return { ordered, move };
}

// Recuerda la última lista abierta de una sección. Al entrar sin elegir una (sin `?lista=` en la dirección) abre la guardada, si
// todavía existe y está en la barra; si no, y la que trae el servidor por defecto se quitó de la barra, abre la primera de la barra
// (así una lista quitada no vuelve a aparecer sola). Una lista pedida en la dirección (un enlace) manda sobre todo.
// `ids`: las listas de la barra, en su orden. `ready`: ya se leyó lo guardado en el navegador (no antes de hidratar).
// Solo se guarda lo que la persona elige (`remember`) o lo que pide la dirección al entrar: nunca la lista que la pantalla muestre
// mientras carga (se pisaría lo guardado antes de poder restaurarlo). La restauración ocurre una vez cada vez que se entra a la
// pantalla: con `cacheComponents`, al cambiar de módulo Next no la desmonta sino que la oculta (<Activity>), y al volver hay que
// restaurar otra vez.
export function useLastList(
  scope: string,
  section: string | undefined,
  current: string | null,
  ids: readonly string[],
  open: (id: string) => void,
  ready = true,
  reveal?: (id: string) => void,
): (id: string) => void {
  const key = `rapisys.last-list.${scope}.${section ?? "listas"}`;
  const done = useRef(false);
  const latest = useRef({ current, ids, open, key, reveal });
  useEffect(() => {
    latest.current = { current, ids, open, key, reveal };
  });
  // Al ocultarse la pantalla (o desmontarse) se olvida que ya se restauró. Va antes del efecto que restaura.
  // En modo estricto React desmonta y monta en el acto: ahí el olvido se cancela, para no restaurar dos veces.
  const hidden = useRef(false);
  useEffect(() => {
    hidden.current = false;
    return () => {
      hidden.current = true;
      queueMicrotask(() => {
        if (hidden.current) done.current = false;
      });
    };
  }, []);
  useEffect(() => {
    if (done.current || !ready) return;
    const { current: now, ids: all, open: go, key: k, reveal: unhide } = latest.current;
    if (now === null) return;
    done.current = true;
    const asked = new URLSearchParams(window.location.search).get("lista");
    const saved = read(k);
    if (asked) {
      if (saved !== asked) write(k, asked);
      if (!all.includes(asked)) unhide?.(asked);
      return;
    }
    const target = saved && all.includes(saved) ? saved : all.includes(now) ? now : (all[0] ?? now);
    if (target !== now) go(target);
  });
  return useCallback((id: string) => {
    if (read(key) !== id) write(key, id);
  }, [key]);
}
