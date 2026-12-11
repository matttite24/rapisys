import { ContractsIcon, CreditCardIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { StatusChip } from "@/components/status-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

// El proceso abierto, en dos partes: tipo y monto, que van bajo el título del encabezado, y la tarjeta con el resto de los datos.
// Ícono del tipo de proceso, sobre un fondo de color; toma las dos filas del encabezado (cliente y proceso / tipo y monto).
export function ProcessIcon({ kind }: { kind?: string }) {
  const credit = kind === "credit";
  const label = credit ? "Proceso a crédito" : "Proceso a contrato";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn("grid size-11 shrink-0 place-items-center rounded-xl", credit ? "border border-brand/30 text-brand-ink" : "border border-info/30 text-info")}
    >
      <HugeiconsIcon icon={credit ? CreditCardIcon : ContractsIcon} className="size-6" strokeWidth={1.75} aria-hidden />
    </span>
  );
}

// Segunda fila del encabezado: tipo de proceso y monto, y a continuación el estado y el plazo.
export function ProcessHead({ kind, total, children }: { kind?: string; total: string; children?: React.ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm">
      <span className={cn("truncate font-medium", kind === "credit" ? "text-brand-ink" : "text-info")}>{kind === "credit" ? "Proceso a crédito" : "Proceso a contrato"}</span>
      <span aria-hidden>·</span>
      <span className="font-semibold text-foreground tabular-nums">{total}</span>
      {children && <span aria-hidden>·</span>}
      {children}
    </span>
  );
}

export function ProcessCard({
  code,
  name,
  client,
  status,
  kind,
  deliveries,
  delivery,
  daysLeft,
}: {
  code: string;
  name: string;
  client?: string | null;
  status: string;
  kind?: string;
  deliveries?: number;
  delivery: string;
  // Días que faltan para la entrega (negativo = atraso); null si el proceso ya no corre plazo.
  daysLeft?: number | null;
}) {
  const credit = kind === "credit";
  return (
    <section aria-label="Proceso abierto" className="flex flex-col gap-3 border-b border-foreground/10 bg-background px-5 py-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="truncate caps text-muted-foreground">{code}</p>
        <p className="line-clamp-2 text-sm leading-snug font-semibold">{name}</p>
        {client && <p className="truncate text-xs text-muted-foreground">{client}</p>}
      </div>
      <StatusChip status={status} kind={kind} deliveries={deliveries} className="self-start" />
      {/* Mismo alto en los dos tipos (y que su esqueleto): la columna no salta al cargar. En crédito no hay plazo; se cuentan las entregas. */}
      <dl className="flex items-start justify-between gap-3 border-t pt-3 text-xs">
        {credit ? (
          <div className="min-w-0">
            <dt className="text-muted-foreground">Entregas</dt>
            <dd className="truncate font-medium tabular-nums">{deliveries ?? 0}</dd>
          </div>
        ) : (
          <>
            <div className="min-w-0">
              <dt className="text-muted-foreground">Entrega</dt>
              <dd className="truncate font-medium">{delivery}</dd>
            </div>
            {daysLeft != null && <Remaining days={daysLeft} />}
          </>
        )}
      </dl>
    </section>
  );
}

const days = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;

// Segunda columna de la entrega: "Faltan / 12 días", "Vence / hoy" o "Atraso / 3 días" (en rojo).
function Remaining({ days: n }: { days: number }) {
  const [label, value] = n < 0 ? ["Atraso", days(-n)] : n === 0 ? ["Vence", "hoy"] : [n === 1 ? "Falta" : "Faltan", days(n)];
  return (
    <div className="min-w-0 shrink-0 text-right">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={n < 0 ? "font-medium text-destructive tabular-nums" : "font-medium tabular-nums"}>{value}</dd>
    </div>
  );
}

// Lo que se ve mientras llega el proceso: misma forma y alto que la fila de tipo y monto y que la tarjeta.
export function ProcessHeadSkeleton() {
  return (
    <Skeleton className="h-3 w-44" />
  );
}

export function ProcessCardSkeleton() {
  return (
    <div role="status" aria-label="Cargando proceso" className="flex flex-col gap-3 border-b border-foreground/10 bg-background px-5 py-4">
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-3 w-3/5" />
      </div>
      <Skeleton className="h-5 w-24" />
      <div className="flex flex-col gap-1.5 border-t pt-3">
        <Skeleton className="h-3 w-12" />
        <Skeleton className="h-3.5 w-24" />
      </div>
    </div>
  );
}

// Estado y plazo del proceso; van en el encabezado, junto al monto.
export function ProcessTail({
  status,
  kind,
  deliveries,
  delivery,
  daysLeft,
}: {
  status: string;
  kind?: string;
  deliveries?: number;
  delivery: string;
  daysLeft?: number | null;
}) {
  // En crédito no hay plazo (y el número de entregas no se repite aquí): solo el estado.
  const plazo =
    kind === "credit"
      ? null
      : daysLeft == null
        ? `Entrega ${delivery}`
        : daysLeft < 0
          ? `Atraso de ${days(-daysLeft)}`
          : daysLeft === 0
            ? "Vence hoy"
            : `${daysLeft === 1 ? "Falta" : "Faltan"} ${days(daysLeft)}`;
  return (
    <div className="flex items-center gap-3">
      <StatusChip status={status} kind={kind} deliveries={deliveries} />
      {plazo && <span className={daysLeft != null && daysLeft < 0 ? "text-sm font-medium text-destructive tabular-nums" : "text-sm text-muted-foreground tabular-nums"}>{plazo}</span>}
    </div>
  );
}
