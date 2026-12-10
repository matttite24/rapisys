"use client";

import { startTransition, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { CELL_ROW } from "@/components/cell-header";
import { ConfirmTap } from "@/components/confirm-tap";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { deleteCreditNote, getCreditNoteDetail, type CreditNoteDetail } from "@/lib/credit-note-actions";
import { creditNoteRemaining } from "@/lib/credit-notes";
import { formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { cn } from "@/lib/utils";

// Lo que la fila ya sabe de la nota: con esto el panel abre al instante; el resto (dónde se usó, datos del SRI) llega después.
export type CreditNoteSummary = {
  id: string;
  supplierId: string;
  supplierName: string;
  number: string;
  issuedOn: string;
  amountCents: number;
  usedCents: number;
  purchaseNumber: string | null;
  notes: string;
};

const XML_LABELS: [string, string][] = [
  ["reason", "Motivo"],
  ["originNumber", "Factura que corrige"],
  ["authorization", "N.º de autorización"],
  ["authorizedAt", "Autorizada el"],
  ["accessKey", "Clave de acceso"],
];

// Panel lateral con el detalle de una nota de crédito de proveedor.
export function CreditNoteSheet({ org, note, open, onOpenChange, canManage }: { org: string; note: CreditNoteSummary | null; open: boolean; onOpenChange: (open: boolean) => void; canManage: boolean }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent showCloseButton={false} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <SheetHeader className={cn(CELL_ROW, "flex-row justify-between gap-3 px-4 pr-4 shadow-bar")}>
          <SheetTitle className="caps-md min-w-0 truncate font-medium">Nota de crédito</SheetTitle>
          <SheetClose render={<Button type="button" variant="ghost" size="icon" aria-label="Cerrar" />}>
            <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
          </SheetClose>
        </SheetHeader>
        <SheetDescription className="sr-only">Detalle de la nota de crédito</SheetDescription>
        {open && note && <Body org={org} note={note} canManage={canManage} onClose={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function Body({ org, note, canManage, onClose }: { org: string; note: CreditNoteSummary; canManage: boolean; onClose: () => void }) {
  const router = useRouter();
  const [detail, setDetail] = useState<CreditNoteDetail | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const left = creditNoteRemaining(note.amountCents, note.usedCents);

  useEffect(() => {
    let live = true;
    getCreditNoteDetail(org, note.id).then(
      (d) => { if (live) setDetail(d ?? null); },
      () => { if (live) setDetail(null); },
    );
    return () => { live = false; };
  }, [org, note.id]);

  const row = "grid grid-cols-[8rem_1fr] gap-x-3 gap-y-0.5 px-4 py-2 text-sm";
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex flex-col gap-1 border-b px-4 py-4">
        <span className="font-mono text-lg font-medium">{note.number}</span>
        <Link href={`/${org}/proveedores/${note.supplierId}`} className="w-fit text-sm underline-offset-4 hover:underline">{note.supplierName}</Link>
        <span className="num text-xs text-muted-foreground">Emitida el {formatIso(note.issuedOn)}</span>
      </div>

      <dl className="grid grid-cols-3 divide-x border-b text-center">
        {[
          ["Total", formatCents(note.amountCents)],
          ["Usado", formatCents(note.usedCents)],
          ["Saldo", left === 0 ? "Usada" : formatCents(left)],
        ].map(([k, v]) => (
          <div key={k} className="px-2 py-3">
            <dt className="caps text-muted-foreground">{k}</dt>
            <dd className="num font-mono text-sm font-medium">{v}</dd>
          </div>
        ))}
      </dl>

      <section aria-label="Origen" className="border-b py-2">
        <div className={row}>
          <span className="text-muted-foreground">Factura de origen</span>
          <span className="num min-w-0 break-words">
            {note.purchaseNumber ? (
              detail?.origin ? <Link href={`/${org}/contratos/${detail.origin.contractId}/compras/${detail.origin.id}`} className="underline-offset-4 hover:underline">{note.purchaseNumber}</Link> : note.purchaseNumber
            ) : "Sin factura de origen"}
          </span>
        </div>
        {note.notes && (
          <div className={row}>
            <span className="text-muted-foreground">Notas</span>
            <span className="break-words">{note.notes}</span>
          </div>
        )}
      </section>

      <section aria-label="Dónde se usó" className="border-b">
        <h3 className="caps px-4 pt-3 text-muted-foreground">Dónde se usó</h3>
        {detail === undefined ? (
          <div className="flex flex-col gap-2 p-4"><Skeleton className="h-4 w-48" /><Skeleton className="h-4 w-40" /></div>
        ) : !detail || detail.applications.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">{detail === null ? "No se pudo cargar." : "Todavía no se aplicó a ninguna factura."}</p>
        ) : (
          <ul className="divide-y">
            {detail.applications.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span className="min-w-0">
                  <Link href={`/${org}/contratos/${a.contractId}/compras/${a.purchaseId}`} className="font-mono underline-offset-4 hover:underline">{a.purchaseNumber}</Link>
                  <span className="num ml-2 text-xs text-muted-foreground">{formatIso(a.movedOn)}</span>
                </span>
                <span className="num font-mono">{formatCents(a.amountCents)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {detail?.xml && (
        <section aria-label="Datos del SRI" className="border-b py-2">
          <h3 className="caps px-4 pt-1 text-muted-foreground">Datos del SRI</h3>
          {XML_LABELS.filter(([k]) => detail.xml?.[k]).map(([k, label]) => (
            <div key={k} className={row}>
              <span className="text-muted-foreground">{label}</span>
              <span className={cn("min-w-0 break-all", k !== "reason" && "font-mono text-xs")}>{detail.xml?.[k]}</span>
            </div>
          ))}
        </section>
      )}

      {canManage && note.usedCents === 0 && (
        <div className="p-4">
          <ConfirmTap
            variant="outline"
            disabled={busy}
            hint="Toca otra vez para quitar la nota"
            hintSide="top"
            onConfirm={() => {
              setBusy(true);
              startTransition(async () => {
                const r = await deleteCreditNote(org, note.id);
                setBusy(false);
                if (r.error) return void toast.error(r.error);
                toast.success("Nota de crédito quitada.");
                onClose();
                router.refresh();
              });
            }}
          >
            Quitar la nota de crédito
          </ConfirmTap>
        </div>
      )}
    </div>
  );
}
