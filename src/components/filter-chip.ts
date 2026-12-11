import { cn } from "@/lib/utils";

// Filtro como chip (Abastecimiento, Entregas): relleno cuando está activo, con borde cuando no.
export const CHIP = (active: boolean) =>
  cn(
    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
    active ? "border-foreground bg-foreground text-background" : "bg-background text-muted-foreground hover:border-foreground/40 hover:text-foreground",
  );
