"use client";

import { startTransition, useEffect, useState } from "react";
import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { AccountOption, TransferForm } from "@/components/bank-transfer";
import { CELL_ROW } from "@/components/cell-header";
import { DatePicker } from "@/components/date-picker";
import { FormField } from "@/components/form-field";
import { FormError } from "@/components/form-page";
import { HeaderAction } from "@/components/header-action";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { createBankEntry, getAccountOptions, type TransferResult } from "@/lib/bank-actions";
import { ENTRY_TYPES, entryTypesFor, isEntryType, type EntryType } from "@/lib/bank-entries";
import { todayEcuador } from "@/lib/dates";
import { cn } from "@/lib/utils";

const OWN = "own_transfer";

// Botón «Movimiento» del encabezado y cajón para registrar cualquier movimiento de la cuenta: depósitos, comisiones, impuestos,
// retiros, pagos de préstamo… o una transferencia entre dos cuentas propias. El tipo decide si entra o sale dinero.
export function BankMovement({ org, accountId }: { org: string; accountId: string }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<string>("deposit");
  // Las cuentas para transferir se piden al abrir el cajón (no en cada visita a la pantalla).
  const [accounts, setAccounts] = useState<AccountOption[] | null>(null);
  useEffect(() => {
    if (open && accounts === null) void getAccountOptions(org).then(setAccounts);
  }, [open, accounts]);
  const canTransfer = (accounts?.length ?? 0) >= 2;
  const done = () => setOpen(false);
  return (
    <>
      <HeaderAction icon={Add01Icon} label="Movimiento" onClick={() => setOpen(true)} />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent showCloseButton={false} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          <SheetHeader className={cn(CELL_ROW, "flex-row justify-between gap-3 px-4 pr-4 shadow-bar")}>
            <SheetTitle className="caps-md min-w-0 truncate font-medium">Nuevo movimiento</SheetTitle>
            <SheetClose render={<Button type="button" variant="ghost" size="icon" aria-label="Cerrar" />}>
              <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
            </SheetClose>
          </SheetHeader>
          {open && (
            <>
              <div className="shrink-0 border-b bg-background px-6 py-4">
                <label htmlFor="movement-type" className="pb-1.5 block text-sm font-medium">Tipo de movimiento</label>
                <NativeSelect id="movement-type" className="w-full" value={type} onChange={(e) => setType(e.target.value)}>
                  <optgroup label="Entre mis cuentas">
                    <option value={OWN} disabled={!canTransfer}>Transferencia entre mis cuentas{accounts === null ? " (cargando…)" : canTransfer ? "" : " (necesitas dos cuentas)"}</option>
                  </optgroup>
                  <optgroup label="Entra dinero">
                    {entryTypesFor("in").map((k) => <option key={k} value={k}>{ENTRY_TYPES[k].label}</option>)}
                  </optgroup>
                  <optgroup label="Sale dinero">
                    {entryTypesFor("out").map((k) => <option key={k} value={k}>{ENTRY_TYPES[k].label}</option>)}
                  </optgroup>
                </NativeSelect>
              </div>
              {type === OWN ? (
                <TransferForm org={org} accountId={accountId} accounts={accounts ?? []} onDone={done} />
              ) : (
                isEntryType(type) && <EntryForm key={type} org={org} accountId={accountId} type={type} onDone={done} />
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function EntryForm({ org, accountId, type, onDone }: { org: string; accountId: string; type: EntryType; onDone: () => void }) {
  const [date, setDate] = useState(todayEcuador);
  const [amount, setAmount] = useState("");
  const [state, setState] = useState<TransferResult>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};
  const info = ENTRY_TYPES[type];
  const entra = info.direction === "in";

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col [&_input]:bg-background"
      onSubmit={(e) => {
        e.preventDefault();
        if (saving) return;
        const data = new FormData(e.currentTarget);
        setSaving(true);
        startTransition(async () => {
          const r = await createBankEntry(org, data);
          setSaving(false);
          setState(r);
          if (r.ok) {
            toast.success(entra ? "Ingreso registrado en la cuenta." : "Salida registrada en la cuenta.");
            onDone();
          }
        });
      }}
    >
      <input type="hidden" name="account" value={accountId} />
      <input type="hidden" name="type" value={type} />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <SheetDescription className="text-sm text-muted-foreground">
          {entra ? "Entra dinero a la cuenta: suma al saldo." : "Sale dinero de la cuenta: resta del saldo."} Queda en los movimientos para conciliarlo con el
          estado de cuenta.
        </SheetDescription>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField name="amount" label="Monto (USD)" error={errors.amount}>
            {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={setAmount} />}
          </FormField>
          <FormField name="moved_on" label="Fecha" error={errors.moved_on}>
            {(a11y) => <DatePicker {...a11y} name="moved_on" value={date} onChange={setDate} />}
          </FormField>
        </div>
        <FormField name="concept" label="Detalle (opcional)" error={errors.concept} hint={`Si lo dejas vacío se llama «${info.label}».`}>
          {(a11y) => <Input {...a11y} maxLength={200} />}
        </FormField>
        <FormField name="counterparty" label={entra ? "De quién (opcional)" : "A quién (opcional)"} error={errors.counterparty}>
          {(a11y) => <Input {...a11y} maxLength={150} />}
        </FormField>
        <FormField name="reference" label="N.º de comprobante (opcional)" error={errors.reference}>
          {(a11y) => <Input {...a11y} maxLength={100} className="font-mono" />}
        </FormField>
        <FormField name="notes" label="Notas (opcional)" error={errors.notes}>
          {(a11y) => <Input {...a11y} maxLength={500} />}
        </FormField>
      </div>
      <FormError error={state?.error ?? errors.type} />
      <div className="flex h-(--footer-height) shrink-0 items-center justify-end gap-2 border-t bg-background px-6">
        <Button type="button" variant="ghost" onClick={onDone}>Cancelar</Button>
        <Button type="submit" variant="brand" disabled={saving}>{saving ? "Guardando…" : "Registrar movimiento"}</Button>
      </div>
    </form>
  );
}
