import { TableSkeleton } from "@/components/table-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

// Carga de una lista de Pagos (Gastos o Anticipos). Las pestañas están en el layout y no se tocan: aquí solo la fila del buscador y
// la tabla, con la misma forma que la lista que llega.
export function PaymentsLoading({ cols = 6 }: { cols?: number }) {
  return (
    <div role="status" aria-label="Cargando">
      <div className="flex h-12 items-center border-b bg-popover px-4">
        <Skeleton className="h-4 w-64 max-w-full rounded-md" />
      </div>
      <TableSkeleton rows={8} cols={cols} />
    </div>
  );
}
