"use client";

import { useState } from "react";
import { Add01Icon, Cancel01Icon, Coins01Icon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { AdvanceForm } from "@/components/advance-dialog";
import { AdvanceBankForm } from "@/components/bank-payment-forms";
import { CELL_ROW } from "@/components/cell-header";
import { ExpenseForm } from "@/components/expense-form";
import { HeaderAction } from "@/components/header-action";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { BankOption } from "@/lib/payments";
import { cn } from "@/lib/utils";

type Kind = "expense" | "advance";

const KINDS: { key: Kind; label: string; icon: typeof Add01Icon }[] = [
  { key: "expense", label: "Gasto", icon: Wallet01Icon },
  { key: "advance", label: "Anticipo", icon: Coins01Icon },
];

// Un solo botón «Registrar» para los dos movimientos del proceso que afectan Bancos y no pasan por una factura: el gasto y el
// anticipo a un proveedor. El cajón se abre en el tipo que corresponde a la pantalla y se puede cambiar arriba; un anticipo también
// puede armarse a partir de movimientos que ya están en Bancos. Se puede controlar desde fuera (`open`) para abrirlo desde un estado vacío.
export function RegisterPayment({
  org, contractId, banks, initialKind = "expense", open: openProp, onOpenChange,
}: {
  org: string; contractId: string; banks: BankOption[];
  initialKind?: Kind; open?: boolean; onOpenChange?: (open: boolean) => void;
}) {
  const [inner, setInner] = useState(false);
  const open = openProp ?? inner;
  const [kind, setKind] = useState<Kind>(initialKind);
  const [fromBank, setFromBank] = useState(false);

  function change(next: boolean) {
    if (next) {
      setKind(initialKind);
      setFromBank(false);
    }
    setInner(next);
    onOpenChange?.(next);
  }
  const close = () => change(false);

  return (
    <>
      <HeaderAction icon={Add01Icon} label="Registrar" title="Registrar un gasto o un anticipo" onClick={() => change(true)} />
      <Sheet open={open} onOpenChange={change}>
        <SheetContent showCloseButton={false} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
          <SheetHeader className={cn(CELL_ROW, "flex-row justify-between gap-3 px-4 pr-4 shadow-bar")}>
            <SheetTitle className="caps-md min-w-0 truncate font-medium">Registrar</SheetTitle>
            <SheetClose render={<Button type="button" variant="ghost" size="icon" aria-label="Cerrar" />}>
              <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
            </SheetClose>
          </SheetHeader>
          <SheetDescription className="sr-only">Elige si es un gasto o un anticipo a un proveedor y completa sus datos.</SheetDescription>
          {open && (
            <>
              <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-6 py-3">
                <span className="caps text-muted-foreground">Tipo</span>
                <div role="group" aria-label="Tipo de movimiento" className="inline-flex rounded-lg bg-muted p-1">
                  {KINDS.map((k) => (
                    <button
                      key={k.key}
                      type="button"
                      aria-pressed={kind === k.key}
                      onClick={() => setKind(k.key)}
                      className={cn(
                        "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors",
                        kind === k.key ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <HugeiconsIcon icon={k.icon} className="size-4" aria-hidden />
                      {k.label}
                    </button>
                  ))}
                </div>
                {kind === "advance" && (
                  <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-brand" checked={fromBank} onChange={(e) => setFromBank(e.target.checked)} />
                    Desde movimientos del banco
                  </label>
                )}
              </div>
              {kind === "expense" ? (
                <ExpenseForm key="expense" bare org={org} contractId={contractId} banks={banks} onClose={close} />
              ) : fromBank ? (
                <AdvanceBankForm key="advance-bank" org={org} contractId={contractId} onDone={close} />
              ) : (
                <AdvanceForm key="advance" org={org} contractId={contractId} banks={banks} onDone={close} />
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
