import { cn } from "@/lib/utils";

// La cuenta abierta en la columna de opciones, bajo el título del módulo: banco, número, tipo, dueño y saldo actual.
// El detalle (movimientos, conciliación, cifras del rango) va en el contenido.
export function BankAccountCard({
  bank,
  number,
  type,
  owner,
  balance,
  negative,
}: {
  bank: string;
  number: string;
  type: string;
  owner?: string;
  balance: string;
  negative?: boolean;
}) {
  return (
    <section aria-label="Cuenta abierta" // Misma altura que la fila de cifras (6rem + su línea de 1 px) y el buscador (3rem, con su línea incluida): así el borde de la tarjeta
    // queda a la altura de la línea bajo el buscador.
    className="flex h-[calc(9rem+1px)] flex-col justify-between border-b border-foreground/10 bg-background px-5 py-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="truncate caps text-muted-foreground">{bank}</p>
        <p className="truncate font-mono text-sm leading-snug font-semibold">{number}</p>
        <p className="truncate text-xs text-muted-foreground">
          {type}
          {owner && ` · Dueño: ${owner}`}
        </p>
      </div>
      <dl className="flex items-baseline justify-between gap-3 border-t pt-3 text-xs">
        <dt className="text-muted-foreground">Saldo actual</dt>
        <dd className={cn("num text-sm font-semibold", negative && "text-destructive")}>{balance}</dd>
      </dl>
    </section>
  );
}
