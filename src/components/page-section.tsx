import { cn } from "@/lib/utils";

// Fila de etiqueta de una sección: "CONTRATOS / LISTADO" a la izquierda y un dato a la derecha.
export function SectionBar({
  label,
  meta,
  index,
  bare,
}: {
  label?: React.ReactNode;
  meta?: React.ReactNode;
  index?: string;
  // Sin línea inferior (cuando debajo van tarjetas y no una tabla).
  bare?: boolean;
}) {
  return (
    <div className={cn("flex h-12 items-center justify-between gap-4 px-4 caps-md font-semibold", !bare && "border-b")}>
      <span className="flex min-w-0 items-center gap-3 truncate text-foreground">
        {index && (
          <span className="bg-primary px-1.5 py-0.5 text-primary-foreground">{index}</span>
        )}
        {label}
      </span>
      {meta && <span className="shrink-0 text-muted-foreground">{meta}</span>}
    </div>
  );
}

// Una celda de la página: barra de etiqueta + cuerpo, separadas por líneas de 1 px.
export function PageSection({
  label,
  meta,
  index,
  className,
  children,
}: {
  label?: React.ReactNode;
  meta?: React.ReactNode;
  index?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  // La barra solo aparece si aporta algo; el módulo ya lo nombra el header y
  // la pantalla ya la nombra el panel, así que no se repiten aquí.
  const showBar = Boolean(label || meta || index);
  return (
    <section className="border-b last:border-b-0">
      {showBar && <SectionBar label={label} meta={meta} index={index} />}
      {children !== undefined && <div className={cn("p-6", className)}>{children}</div>}
    </section>
  );
}

// Cuadrícula de campos de un formulario: los campos van sueltos sobre el fondo, con aire entre ellos y sin líneas ni celdas
// (el campo ya tiene su propio borde; una celda más alrededor era doble borde). Las secciones se separan por su barra de título.
export function CellGrid({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return <div className={cn("grid items-start gap-x-6 gap-y-5 p-6", className)}>{children}</div>;
}

// Cifras de resumen en tarjetas suaves y redondeadas, sin celdas ni líneas: se aplica a un <dl> cuyos hijos son las tarjetas.
export const STATS = "grid gap-3 p-4 [&>div]:rounded-xl [&>div]:bg-muted/40 [&>div]:p-4";

// Clases de las tablas: una sola definición para todas las pantallas.
export const TABLE_TH = "h-10 px-4 text-left align-middle text-xs font-medium whitespace-nowrap text-muted-foreground";
export const TABLE_TD = "px-4 py-3 align-middle";

// Formularios. Cada sección es un bloque suave y redondeado (sin líneas ni numeración): a la izquierda su título y, a la derecha,
// los campos, que aprovechan todo el ancho. En pantallas angostas el título queda encima.
export const FORM_LAYOUT = "flex w-full flex-col gap-4 p-4 md:p-6";

export function FormSection({
  title,
  description,
  className,
  children,
}: {
  title?: string;
  description?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-x-10 gap-y-4 rounded-xl bg-muted/40 p-5 md:p-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
      {title && (
        <header className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </header>
      )}
      <div className={cn("flex min-w-0 flex-col gap-4", !title && "lg:col-span-2", className)}>{children}</div>
    </section>
  );
}

// Campos de una sección de formulario, en cuadrícula y sin relleno propio.
export function FieldGrid({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("grid items-start gap-x-4 gap-y-5", className)}>{children}</div>;
}
