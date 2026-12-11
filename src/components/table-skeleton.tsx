import { Skeleton } from "@/components/ui/skeleton";
import { TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

// Esqueleto de una tabla mientras el servidor arma la nueva vista (cambio de pestaña, búsqueda o filtro): cabecera gris y filas con
// barras. Sirve para cualquier listado; `cols` solo ajusta cuántas barras lleva cada fila.
export function TableSkeleton({ rows = 8, cols = 5, className }: { rows?: number; cols?: number; className?: string }) {
  return (
    <div aria-hidden className={cn("overflow-hidden", className)}>
      <div className="flex h-10 items-center gap-6 bg-surface-strong px-4">
        {Array.from({ length: cols }, (_, c) => (
          <Skeleton key={c} className={cn("h-3 rounded-md", c === 0 ? "w-24" : c === cols - 1 ? "ml-auto w-16" : "w-20")} />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-6 border-b px-4 py-3.5 last:border-b-0">
          {Array.from({ length: cols }, (_, c) => (
            <Skeleton key={c} className={cn("h-4 rounded-md", c === 0 ? "w-28" : c === 1 ? "w-1/4" : c === cols - 1 ? "ml-auto w-16" : "w-20")} />
          ))}
        </div>
      ))}
    </div>
  );
}

// Tarjetas de cifras (resumen) mientras llegan los datos nuevos.
export function FiguresSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div aria-hidden className="grid grid-cols-2 gap-x-6 gap-y-3 border-b px-4 py-4 sm:grid-cols-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="h-3 w-20 rounded-md" />
          <Skeleton className="h-5 w-24 rounded-md" />
        </div>
      ))}
    </div>
  );
}

// Filas de esqueleto DENTRO de una tabla real: la cabecera se queda quieta (es estática) y solo cambia el cuerpo mientras llegan los
// datos nuevos. `cols` es el número de columnas de la tabla.
export function SkeletonRows({ rows = 8, cols }: { rows?: number; cols: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <TableRow key={r} aria-hidden={r > 0 || undefined} className="border-b last:border-b-0 hover:bg-transparent">
          {Array.from({ length: cols }, (_, c) => (
            <TableCell key={c}>
              {r === 0 && c === 0 && <span role="status" className="sr-only">Actualizando</span>}
              <Skeleton className={cn("h-4 rounded-md", c === 0 ? "w-28" : c === cols - 1 ? "ml-auto w-16" : "w-20")} />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

// Fila que ocupa todo el ancho con el aviso de «sin resultados» o «lista vacía»: la cabecera de la tabla sigue a la vista y el aviso
// va centrado debajo, en el alto que deja la pantalla (el estado vacío que va dentro se ajusta solo).
export function TableEmptyRow({ cols, children }: { cols: number; children: React.ReactNode }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={cols} className="p-0 whitespace-normal [&>div]:min-h-[calc(100svh-13rem)] [&>div]:justify-center [&>div]:py-8">
        {children}
      </TableCell>
    </TableRow>
  );
}
