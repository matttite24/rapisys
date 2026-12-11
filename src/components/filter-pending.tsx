"use client";

import { createContext, useContext, useEffect, useMemo, useState, useTransition } from "react";
import { SkeletonRows, TableEmptyRow } from "@/components/table-skeleton";
import { TableBody } from "@/components/ui/table";

// «Navegando»: los filtros de una pantalla (pestañas, fechas, búsqueda) cambian la dirección y el servidor vuelve a armar la página.
// Mientras tanto la pantalla anterior se queda quieta y parece colgada. Con este contexto, los filtros avisan que están navegando
// (`useNavRun`) y las zonas de datos muestran su esqueleto (`PendingSwap`) hasta que llega lo nuevo.
// `pending`: hay una navegación en curso. `slow`: lleva más de SLOW_MS: recién entonces se muestra el esqueleto. Antes, el contenido
// anterior se queda (apenas atenuado): una respuesta rápida no hace parpadear la pantalla con un esqueleto de un instante.
// `instant`: el cambio en curso es de pestaña (otro contenido): el esqueleto va de inmediato, porque dejar lo anterior atenuado bajo
// la pestaña nueva se siente como si no respondiera. Búsquedas, fechas y páginas sí esperan SLOW_MS.
type Run = (go: () => void, opts?: { instant?: boolean }) => void;
type Ctx = { pending: boolean; slow: boolean; run: Run };
const SLOW_MS = 350;

// `true` cuando `pending` lleva más de `ms` encendido; vuelve a `false` en cuanto termina.
export function useSlow(pending: boolean, ms = SLOW_MS): boolean {
  const [slow, setSlow] = useState(false);
  const [was, setWas] = useState(pending);
  if (was !== pending) {
    setWas(pending);
    if (!pending) setSlow(false);
  }
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(t);
  }, [pending, ms]);
  return pending && slow;
}
const NavPendingContext = createContext<Ctx | null>(null);

export function NavPending({ children }: { children: React.ReactNode }) {
  const [pending, start] = useTransition();
  const [instant, setInstant] = useState(false);
  const [was, setWas] = useState(pending);
  if (was !== pending) {
    setWas(pending);
    if (!pending) setInstant(false);
  }
  const slow = useSlow(pending) || (pending && instant);
  const value = useMemo<Ctx>(
    () => ({
      pending,
      slow,
      run: (go, opts) => {
        setInstant(!!opts?.instant);
        start(go);
      },
    }),
    [pending, slow],
  );
  return <NavPendingContext.Provider value={value}>{children}</NavPendingContext.Provider>;
}

// Ejecuta un cambio de navegación marcándolo como pendiente. Fuera de <NavPending> lo ejecuta tal cual.
export function useNavRun(): Run {
  const ctx = useContext(NavPendingContext);
  return ctx?.run ?? ((go) => go());
}

// Mientras hay una navegación pendiente, el contenido anterior se atenúa; si tarda (más de SLOW_MS), se cambia por `fallback`.
export function PendingSwap({ fallback, children }: { fallback: React.ReactNode; children: React.ReactNode }) {
  const ctx = useContext(NavPendingContext);
  if (ctx?.slow) return <div role="status" aria-label="Actualizando">{fallback}</div>;
  if (ctx?.pending) return <div aria-busy className={DIM}>{children}</div>;
  return <>{children}</>;
}

// Contenido que se está actualizando: atenuado y sin clics, para que se note que viene algo nuevo sin cambiar de forma.
export const DIM = "pointer-events-none opacity-60 transition-opacity duration-150";

// ¿Hay una navegación pendiente? (fuera de <NavPending>, nunca).
export function useNavPending(): boolean {
  return useContext(NavPendingContext)?.pending ?? false;
}

// ¿La navegación pendiente ya tarda lo suficiente como para mostrar el esqueleto?
export function useNavSlow(): boolean {
  return useContext(NavPendingContext)?.slow ?? false;
}

// Cuerpo de una tabla. Durante la búsqueda o el filtro se ve como filas de esqueleto; sin filas, muestra `empty` (el aviso de lista vacía
// o sin resultados) en una fila a todo el ancho. La cabecera queda fuera de esto: no se toca ni desaparece, así no parpadea al buscar
// ni se pierde cuando no hay resultados. `cols` es el número de columnas de la tabla.
export function PendingBody({ cols, rows = 8, empty, children }: { cols: number; rows?: number; empty?: React.ReactNode; children?: React.ReactNode }) {
  const pending = useNavPending();
  const slow = useNavSlow();
  return (
    <TableBody aria-busy={pending || undefined} className={pending && !slow ? DIM : undefined}>
      {slow ? <SkeletonRows rows={rows} cols={cols} /> : empty ? <TableEmptyRow cols={cols}>{empty}</TableEmptyRow> : children}
    </TableBody>
  );
}
