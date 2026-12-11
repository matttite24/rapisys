"use client";

import { createContext, useContext, useMemo, useTransition } from "react";
import { SkeletonRows, TableEmptyRow } from "@/components/table-skeleton";
import { TableBody } from "@/components/ui/table";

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

// ¿Hay una navegación pendiente? (fuera de <NavPending>, nunca).
export function useNavPending(): boolean {
  return useContext(NavPendingContext)?.pending ?? false;
}

// Cuerpo de una tabla. Durante la búsqueda o el filtro se ve como filas de esqueleto; sin filas, muestra `empty` (el aviso de lista vacía
// o sin resultados) en una fila a todo el ancho. La cabecera queda fuera de esto: no se toca ni desaparece, así no parpadea al buscar
// ni se pierde cuando no hay resultados. `cols` es el número de columnas de la tabla.
export function PendingBody({ cols, rows = 8, empty, children }: { cols: number; rows?: number; empty?: React.ReactNode; children?: React.ReactNode }) {
  const pending = useNavPending();
  return (
    <TableBody aria-busy={pending || undefined}>
      {pending ? <SkeletonRows rows={rows} cols={cols} /> : empty ? <TableEmptyRow cols={cols}>{empty}</TableEmptyRow> : children}
    </TableBody>
  );
}
