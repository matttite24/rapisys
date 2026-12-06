"use client";

import Link from "next/link";
import { FloppyDiskIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { HeaderSlot } from "@/components/header-action";
import { useMobileAction } from "@/components/mobile-bar";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Piezas comunes de los formularios de página (items, activos, clientes, responsables, proveedores): Cancelar y Guardar
// en el encabezado, y el error general como banda sobre las secciones.

// Cancelar y Guardar en el encabezado. El botón envía el formulario con ese `id` aunque esté fuera de él.
export function FormPageActions({ formId, cancelHref, pending }: { formId: string; cancelHref: string; pending: boolean }) {
  // En móvil, Cancelar y Guardar van en la barra de contexto de abajo.
  useMobileAction({ label: "Cancelar", href: cancelHref, inline: true });
  useMobileAction({ label: pending ? "Guardando…" : "Guardar", icon: FloppyDiskIcon, formId, disabled: pending, inline: true, primary: true });
  return (
    <HeaderSlot>
      <div className="flex items-center gap-2 max-md:hidden">
        <Link href={cancelHref} className={buttonVariants({ variant: "ghost" }) + " px-4"}>
          Cancelar
        </Link>
        <Button type="submit" form={formId} disabled={pending} className="gap-2 px-4">
          <HugeiconsIcon icon={FloppyDiskIcon} className="size-4" />
          {pending ? "Guardando…" : "Guardar"}
        </Button>
      </div>
    </HeaderSlot>
  );
}

// Error general del guardado (los de cada campo salen junto a su campo).
export function FormError({ error, className }: { error?: string; className?: string }) {
  if (!error) return null;
  return (
    <div role="alert" className={cn("border-b border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive", className)}>
      {error}
    </div>
  );
}
