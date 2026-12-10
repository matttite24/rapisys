"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Edit02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { LineForm } from "@/components/contract-line-form";
import { Button } from "@/components/ui/button";
import { saveLineTdrName } from "@/lib/supply-actions";
import type { SupplyLine } from "@/components/supply-board";

// Datos de la línea abierta en el panel: ocultos hasta tocar «Editar». Usa el mismo formulario que Listas y que
// «Añadir línea» de Abastecimiento, en su versión angosta. Si está abierto y se toca otra línea, sigue abierto con los datos de
// la nueva: así se editan varias seguidas sin volver a tocar «Editar».
export function LineEditor({ org, contractId, line }: { org: string; contractId: string; line: SupplyLine }) {
  const [editing, setEditing] = useState(false);
  // Descripción que se está guardando: al confirmarse, pasa a ser el Nombre TDR del producto asignado.
  const saved = useRef("");

  if (!editing) {
    return (
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <span className="text-xs text-muted-foreground">Datos de la línea</span>
        <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => setEditing(true)}>
          <HugeiconsIcon icon={Edit02Icon} className="size-4" />
          Editar
        </Button>
      </div>
    );
  }

  return (
    <div className="border-b px-4 py-3">
      <LineForm
        key={line.id}
        org={org}
        contractId={contractId}
        listId={line.listId}
        compact
        affectsTdr
        editing={{
          id: line.id,
          listId: line.listId,
          n: line.n,
          partNumber: line.partNumber,
          internalCode: line.internalCode,
          reference: line.reference,
          description: line.description,
          quantity: line.quantity,
          unit: line.unit,
          referencePriceCents: line.referenceCents,
        }}
        onAdd={() => {}}
        onAdded={() => {}}
        onUpdate={(l) => { saved.current = l.description; }}
        onDone={() => {
          toast.success("Línea actualizada.");
          setEditing(false);
          // Solo si cambió la descripción: otros cambios (cantidad, precio…) no tocan el producto.
          if (saved.current.trim() === line.description.trim()) return;
          void saveLineTdrName(org, contractId, line.id, saved.current).then((r) => {
            if (r.error) toast.error(r.error);
            else if (r.updated) toast.success("Guardado como Nombre TDR del producto.");
          });
        }}
        onCancel={() => setEditing(false)}
      />
    </div>
  );
}
