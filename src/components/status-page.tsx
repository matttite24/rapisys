import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Aviso a pantalla (error, página que no existe): un mensaje corto y una salida. `compact` lo ajusta al interior de la
// tarjeta de contenido; sin él ocupa toda la ventana.
export function StatusPage({
  code,
  title,
  children,
  compact,
}: {
  code?: string;
  title: string;
  children?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <main className={cn("flex flex-1 items-center justify-center p-6", !compact && "min-h-svh")}>
      <div role="alert" className="flex max-w-sm flex-col items-center gap-4 text-center">
        {code && <p className="caps-md text-muted-foreground">{code}</p>}
        <h1 className="text-xl font-semibold">{title}</h1>
        <div className="flex flex-wrap justify-center gap-2">{children}</div>
      </div>
    </main>
  );
}

export function HomeLink({ href = "/", children = "Ir al inicio" }: { href?: string; children?: React.ReactNode }) {
  return (
    <Link href={href} className={buttonVariants({ variant: "outline" })}>
      {children}
    </Link>
  );
}
