import { PageSection, STATS } from "@/components/page-section";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

// Esqueleto de la pantalla de movimientos de una cuenta: imita su estructura (cuenta, pestañas, cifras y tabla) para que al llegar los
// datos no se mueva nada. Las partes se usan por separado cuando solo cambian los filtros (cifras y tabla).

export function BankStatsSkeleton() {
  return (
    <PageSection className="p-0">
      <div aria-hidden className={cn(STATS, "auto-cols-[minmax(11rem,1fr)] grid-flow-col overflow-x-auto [scrollbar-width:none]")}>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex min-h-24 min-w-0 flex-col justify-start gap-2">
            <Skeleton className="h-3 w-24 rounded-md" />
            <Skeleton className="h-6 w-28 rounded-md" />
            <Skeleton className="h-3 w-32 rounded-md" />
          </div>
        ))}
      </div>
    </PageSection>
  );
}

export function BankTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <PageSection className="p-0">
      <div aria-hidden>
        <div className="flex h-10 items-center gap-6 bg-surface-strong px-4">
          <Skeleton className="size-4 rounded-sm" />
          <Skeleton className="h-3 w-12 rounded-md" />
          <Skeleton className="h-3 w-20 rounded-md" />
          <Skeleton className="h-3 w-40 rounded-md" />
          <Skeleton className="ml-auto h-3 w-16 rounded-md" />
          <Skeleton className="h-3 w-16 rounded-md" />
          <Skeleton className="h-3 w-16 rounded-md" />
        </div>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-6 border-b px-4 py-3.5 last:border-b-0">
            <Skeleton className="size-4 rounded-sm" />
            <Skeleton className="h-4 w-16 rounded-md" />
            <Skeleton className="h-4 w-24 rounded-md" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-3/5 rounded-md" />
              <Skeleton className="h-3 w-1/4 rounded-md" />
            </div>
            <Skeleton className="h-4 w-16 rounded-md" />
            <Skeleton className="h-4 w-16 rounded-md" />
            <Skeleton className="h-4 w-20 rounded-md" />
          </div>
        ))}
      </div>
    </PageSection>
  );
}

// Pantalla completa: cuenta, franja de pestañas con filtros, cifras y tabla.
export function BankMovementsSkeleton() {
  return (
    <div role="status" aria-label="Cargando los movimientos">
      <PageSection className="p-0">
        <div aria-hidden className="flex items-center justify-between gap-8 border-b px-5 py-4">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-3 w-28 rounded-md" />
            <Skeleton className="h-6 w-40 rounded-md" />
            <Skeleton className="h-3 w-32 rounded-md" />
          </div>
          <div className="flex flex-col items-end gap-2">
            <Skeleton className="h-3 w-20 rounded-md" />
            <Skeleton className="h-7 w-32 rounded-md" />
          </div>
        </div>
      </PageSection>
      <div aria-hidden className="flex h-12 items-end justify-between gap-2 border-b bg-layer-2 px-3 pt-2">
        <div className="flex items-end gap-1">
          {[28, 36, 32].map((w, i) => (
            <Skeleton key={i} className="h-9 rounded-t-xl" style={{ width: `${w * 4}px` }} />
          ))}
        </div>
        <Skeleton className="mb-1.5 h-8 w-72 rounded-md" />
      </div>
      <BankStatsSkeleton />
      <BankTableSkeleton />
    </div>
  );
}
