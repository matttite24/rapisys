"use client";

import { startTransition, useState } from "react";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { deleteBankEntry, deleteBankTransfer } from "@/lib/bank-actions";

// Eliminar un movimiento de la cuenta (propio o transferencia entre cuentas), con confirmación. Solo se ofrece en los que no están
// conciliados (la base no deja eliminar uno conciliado).
export function DeleteMovement({ org, id, kind }: { org: string; id: string; kind: "entry" | "transfer" }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const transfer = kind === "transfer";

  function remove() {
    setBusy(true);
    startTransition(async () => {
      const r = await (transfer ? deleteBankTransfer(org, id) : deleteBankEntry(org, id));
      setBusy(false);
      if (r.error) return void toast.error(r.error);
      setOpen(false);
      toast.success(transfer ? "Transferencia eliminada." : "Movimiento eliminado.");
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={transfer ? "Eliminar la transferencia" : "Eliminar el movimiento"}
        title={transfer ? "Eliminar la transferencia" : "Eliminar el movimiento"}
        className="size-7 cursor-pointer text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive focus-visible:bg-destructive/15 focus-visible:text-destructive"
        onClick={() => setOpen(true)}
      >
        <HugeiconsIcon icon={Delete02Icon} className="size-4" />
      </Button>
      <AlertDialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{transfer ? "¿Eliminar la transferencia?" : "¿Eliminar el movimiento?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {transfer
                ? "Se elimina la salida de la cuenta de origen y el ingreso de la de destino, y los saldos de las dos cuentas cambian."
                : "Se quita de los movimientos de la cuenta y el saldo cambia."}{" "}
              Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={busy} onClick={(e) => { e.preventDefault(); remove(); }}>
              {busy ? "Eliminando…" : "Sí, eliminar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
