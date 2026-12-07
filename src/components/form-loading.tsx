import { Skeleton } from "@/components/ui/skeleton";
import { FORM_LAYOUT } from "@/components/page-section";

// Estructura de un formulario mientras llegan sus datos: las mismas secciones suaves, con barras en lugar de campos.
export function FormLoading({ sections = 2 }: { sections?: number }) {
  return (
    <div role="status" aria-label="Cargando formulario" className={FORM_LAYOUT}>
      {Array.from({ length: sections }, (_, i) => (
        <div key={i} className="grid gap-x-10 gap-y-4 rounded-xl bg-muted/40 p-5 md:p-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
          <Skeleton className="h-5 w-32 bg-foreground/10" />
          <div className="grid gap-x-4 gap-y-5 md:grid-cols-2">
            {[0, 1, 2, 3].map((f) => (
              <div key={f} className="flex flex-col gap-2">
                <Skeleton className="h-4 w-24 bg-foreground/10" />
                <Skeleton className="h-8 w-full bg-foreground/10" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
