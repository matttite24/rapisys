import { CodeChip } from "@/components/code-chip";
import { cn } from "@/lib/utils";

// Celda «Producto» compartida por Listas y Abastecimiento: primero qué es (la descripción), debajo cómo se llama
// (número de parte, código interno y referencia) en una sola línea. `extra` va al final de esa línea.
export function ProductCell({
  description,
  partNumber,
  internalCode,
  reference,
  extra,
  bold,
  compact,
}: {
  description: string;
  partNumber: string;
  internalCode: string;
  reference: string;
  extra?: React.ReactNode;
  // Título con más peso (semibold) en lugar de medium.
  bold?: boolean;
  // Versión comprimida (líneas ya entregadas): todo en una sola línea y en tono suave.
  compact?: boolean;
}) {
  if (compact) {
    return (
      <span className="flex min-w-0 items-baseline gap-2 text-muted-foreground" title={[description, partNumber].filter(Boolean).join(" · ")}>
        <span className="truncate text-sm">{description}</span>
        {partNumber && <span className="shrink-0 font-mono text-xs text-muted-foreground/70">{partNumber}</span>}
      </span>
    );
  }
  return (
    <>
      <span className={cn("block text-sm leading-snug text-foreground", bold ? "font-semibold" : "font-medium")}>{description}</span>
      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className={cn("font-mono text-sm", partNumber && "text-foreground/65")}>{partNumber || "Sin n.º de parte"}</span>
        {internalCode && <CodeChip code={internalCode} />}
        {reference && <span>· {reference}</span>}
        {extra}
      </span>
    </>
  );
}

// Columna Producto: toma todo el ancho que dejan las demás (las numéricas tienen ancho fijo), con un mínimo legible.
export const PRODUCT_COL = "min-w-64";
