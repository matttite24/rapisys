import { cn } from "@/lib/utils";

// Altura común de las celdas de la fila superior (ícono, organización, sección).
export const CELL_ROW = "flex h-15 shrink-0 items-center border-b";

// Encabezado de una celda: título a la izquierda y acción (ícono) a la derecha.
export function CellHeader({
  title,
  subtitle,
  subtitleClassName,
  center,
  leading,
  action,
  className,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  subtitleClassName?: string;
  // Entre el título y la acción (el buscador del listado).
  center?: React.ReactNode;
  leading?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn(CELL_ROW, "gap-2 px-4", className)}>
      {leading}
      <div className="flex min-w-0 flex-[1_1_auto] flex-col gap-0.5">
        <span className="truncate caps-md font-medium">{title}</span>
        {subtitle && <span className={cn("truncate text-xs text-muted-foreground", subtitleClassName)}>{subtitle}</span>}
      </div>
      {center}
      {action && (
        // Con buscador al centro, título y acciones reparten el resto por igual para que quede de verdad en el medio.
        <div className={cn("flex items-center justify-end", center && "flex-1 basis-0 peer-empty/c:flex-none")}>{action}</div>
      )}
    </header>
  );
}
