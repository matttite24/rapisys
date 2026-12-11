"use client";

import { DeliveryTruck01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatCents } from "@/lib/money";
import type { FreightKind } from "@/lib/freight";
import { cn } from "@/lib/utils";

// Marca de una factura con transporte: avisa que el costo final de sus productos ya no es el precio de la factura, porque el valor del
// transporte (línea de la factura o aparte) se reparte entre ellos.
const WHERE: Record<FreightKind, string> = {
  invoice: "viene como una línea de la factura",
  apart: "se añadió aparte de la factura",
  both: "viene en la factura y se añadió también aparte",
};

export function FreightMark({ kind, cents, className }: { kind: FreightKind | null; cents?: number; className?: string }) {
  if (!kind) return null;
  const detail = `El transporte ${WHERE[kind]}${cents ? ` (${formatCents(cents)} con IVA)` : ""}. Su valor se reparte en el costo final de los productos de esta factura.`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            data-freight={kind}
            aria-label={`Con transporte. ${detail}`}
            className={cn("inline-flex shrink-0 items-center gap-1 rounded-md border border-brand/40 bg-brand/10 px-1.5 py-0.5 text-xs font-medium text-foreground", className)}
          />
        }
      >
        <HugeiconsIcon icon={DeliveryTruck01Icon} className="size-3.5" aria-hidden />
        Transporte
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{detail}</TooltipContent>
    </Tooltip>
  );
}
