"use client";

import { startTransition, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CreditNoteSheet } from "@/components/credit-note-sheet";
import { CreditNoteWizard } from "@/components/credit-note-wizard";
import { Button } from "@/components/ui/button";
import { deleteCreditNote } from "@/lib/credit-note-actions";
import { creditNoteRemaining, type CreditNote } from "@/lib/credit-notes";
import { formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { cn } from "@/lib/utils";

// Notas de crédito de un proveedor, con lo usado y el saldo de cada una, en su ficha.
export function SupplierCreditNotes({ org, supplier, notes, canManage }: { org: string; supplier: { id: string; name: string }; notes: CreditNote[]; canManage: boolean }) {
  const [open, setOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const current = notes.find((n) => n.id === openId);
  const balance = notes.reduce((s, n) => s + creditNoteRemaining(n.amount_cents, n.used_cents), 0);
  return (
    <section aria-label="Notas de crédito" className="border-t">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Notas de crédito</h2>
          <p className="text-xs text-muted-foreground">
            {notes.length === 0 ? "Ninguna todavía." : <>Saldo a favor: <span className="num font-mono text-foreground">{formatCents(balance)}</span></>}
          </p>
        </div>
        {canManage && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Nueva nota de crédito</Button>}
      </div>
      {notes.length > 0 && (
        <ul className="divide-y border-t">
          {notes.map((n) => <Row key={n.id} org={org} note={n} canManage={canManage} onOpen={() => setOpenId(n.id)} />)}
        </ul>
      )}
      <CreditNoteSheet
        org={org}
        open={!!current}
        onOpenChange={(o) => !o && setOpenId(null)}
        canManage={canManage}
        note={current ? { id: current.id, supplierId: supplier.id, supplierName: supplier.name, number: current.number, issuedOn: current.issued_on, amountCents: current.amount_cents, usedCents: current.used_cents, purchaseNumber: current.purchase_number, notes: current.notes } : null}
      />
      <CreditNoteWizard org={org} supplier={supplier} open={open} onOpenChange={setOpen} />
    </section>
  );
}

function Row({ org, note, canManage, onOpen }: { org: string; note: CreditNote; canManage: boolean; onOpen: () => void }) {
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const left = creditNoteRemaining(note.amount_cents, note.used_cents);
  return (
    <li className="flex cursor-pointer flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 text-sm hover:bg-accent/60" onClick={onOpen}>
      <div className="flex min-w-0 flex-col">
        <span className="font-medium">
          <button type="button" className="underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-label={`Ver la nota de crédito ${note.number}`}>
            N.º <span className="font-mono">{note.number}</span>
          </button>
          <span className="num ml-2 font-normal text-muted-foreground">{formatIso(note.issued_on)}</span>
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {[note.purchase_number ? `Factura ${note.purchase_number}` : null, note.notes || null].filter(Boolean).join(" · ") || "Sin factura de origen"}
        </span>
      </div>
      <div className="flex items-center gap-4">
        <span className="flex flex-col items-end text-xs text-muted-foreground">
          <span>Total <span className="num font-mono text-foreground">{formatCents(note.amount_cents)}</span></span>
          <span className={cn(left === 0 && "text-muted-foreground")}>{left === 0 ? "Usada por completo" : <>Saldo <span className="num font-mono text-foreground">{formatCents(left)}</span></>}</span>
        </span>
        {canManage && note.used_cents === 0 && (
          <Button
            size="sm"
            variant={armed ? "destructive" : "ghost"}
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              if (!armed) return setArmed(true);
              setBusy(true);
              startTransition(async () => {
                const r = await deleteCreditNote(org, note.id);
                setBusy(false);
                setArmed(false);
                if (r.error) toast.error(r.error);
                else router.refresh();
              });
            }}
            onBlur={() => setArmed(false)}
          >
            {armed ? "Confirmar" : "Quitar"}
          </Button>
        )}
      </div>
    </li>
  );
}
