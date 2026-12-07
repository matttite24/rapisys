import { Skeleton } from "@/components/ui/skeleton";

// Estructura mientras llega cualquier pantalla del módulo: la navegación responde al instante y los datos entran
// después. Imita una lista (encabezado de tabla y filas) con las mismas esquinas suaves del resto de la interfaz.
// Las pantallas con su propio loading.tsx (Items, Abastecimiento) lo reemplazan.
export function PageLoading() {
  return (
    <div role="status" aria-label="Cargando" className="flex flex-col gap-1 p-4">
      <Skeleton className="h-9 rounded-lg bg-surface-strong" />
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex items-center gap-6 rounded-lg px-4 py-3.5">
          <Skeleton className="h-4 w-20 rounded-md" />
          <Skeleton className="h-4 w-1/3 rounded-md" />
          <Skeleton className="ml-auto h-4 w-24 rounded-md" />
        </div>
      ))}
    </div>
  );
}
