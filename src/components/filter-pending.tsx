"use client";

import { createContext, useContext, useMemo, useTransition } from "react";

// «Navegando»: los filtros de una pantalla (pestañas, fechas, búsqueda) cambian la dirección y el servidor vuelve a armar la página.
// Mientras tanto la pantalla anterior se queda quieta y parece colgada. Con este contexto, los filtros avisan que están navegando
// (`useNavRun`) y las zonas de datos muestran su esqueleto (`PendingSwap`) hasta que llega lo nuevo.
type Ctx = { pending: boolean; run: (go: () => void) => void };
const NavPendingContext = createContext<Ctx | null>(null);

export function NavPending({ children }: { children: React.ReactNode }) {
  const [pending, start] = useTransition();
  const value = useMemo<Ctx>(() => ({ pending, run: (go) => start(go) }), [pending]);
  return <NavPendingContext.Provider value={value}>{children}</NavPendingContext.Provider>;
}

// Ejecuta un cambio de navegación marcándolo como pendiente. Fuera de <NavPending> lo ejecuta tal cual.
export function useNavRun(): (go: () => void) => void {
  const ctx = useContext(NavPendingContext);
  return ctx?.run ?? ((go) => go());
}

// Muestra `fallback` en lugar de `children` mientras hay una navegación pendiente.
export function PendingSwap({ fallback, children }: { fallback: React.ReactNode; children: React.ReactNode }) {
  const pending = useContext(NavPendingContext)?.pending ?? false;
  return pending ? <div role="status" aria-label="Actualizando">{fallback}</div> : <>{children}</>;
}
