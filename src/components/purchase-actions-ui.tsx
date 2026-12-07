"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
import { FieldError } from "@/components/ui/field";
import { deletePurchase, voidPurchaseReceipt } from "@/lib/purchase-actions";

// Eliminar una factura que aún no se recibió, con confirmación.
export function DeletePurchase({
  org,
  contractId,
  purchaseId,
  invoice,
  draft = false,
}: {
  org: string;
  contractId: string;
  purchaseId: string;
  invoice: string;
  draft?: boolean; // un borrador se descarta: no tiene asignaciones ni productos creados
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();

  return (
    <>
      <Button
        variant="ghost"
        className="h-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        onClick={() => setOpen(true)}
      >
        {draft ? "Eliminar borrador" : "Eliminar factura"}
      </Button>
      {error && <FieldError>{error}</FieldError>}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar {draft ? "el borrador" : "la factura"} {invoice}?</AlertDialogTitle>
            <AlertDialogDescription>
              {draft
                ? "Se descarta el borrador con todas sus líneas. No se crea ni se cambia ningún producto de la bodega. Esta acción no se puede deshacer."
                : "Se quitan sus líneas y lo que se había reservado para líneas del proceso. Esta acción no se puede deshacer."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                const res = await deletePurchase(org, contractId, purchaseId);
                if (res?.error) setError(res.error);
                else {
                  toast.success(draft ? "Borrador eliminado." : "Factura eliminada.");
                  router.push(`/${org}/contratos/${contractId}/compras`);
                }
              }}
            >
              {draft ? "Sí, eliminar borrador" : "Sí, eliminar factura"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// Anular la recepción de una factura recibida por error: da de baja las existencias, libera lo reservado y, a elección, elimina la factura.
export function VoidReceipt({ org, contractId, purchaseId, invoice }: { org: string; contractId: string; purchaseId: string; invoice: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function run(remove: boolean) {
    setBusy(true);
    const res = await voidPurchaseReceipt(org, contractId, purchaseId, remove);
    setBusy(false);
    if (res?.error) {
      setError(res.error);
      return;
    }
    setOpen(false);
    toast.success(remove ? "Recepción anulada y factura eliminada." : "Recepción anulada.");
    if (remove) router.push(`/${org}/contratos/${contractId}/compras`);
    else router.refresh();
  }

  return (
    <>
      <Button
        variant="ghost"
        className="h-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        onClick={() => {
          setError(undefined);
          setOpen(true);
        }}
      >
        Anular recepción
      </Button>
      <AlertDialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Anular la recepción de la factura {invoice}?</AlertDialogTitle>
            <AlertDialogDescription>
              Las unidades recibidas salen de la bodega (queda el registro en su historial) y lo reservado para líneas del proceso se libera.
              Si ya se entregó parte de lo recibido, no se podrá anular. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && <FieldError>{error}</FieldError>}
          {/* Tres botones no caben en una fila del modal: van apilados, el más fuerte arriba y Cancelar al final. */}
          <AlertDialogFooter className="sm:flex-col-reverse sm:justify-stretch [&>*]:w-full">
            <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
            <Button variant="outline" disabled={busy} onClick={() => run(false)}>
              Solo anular recepción
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => run(true)}>
              Anular y eliminar factura
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
