"use client";

import { startTransition, useState } from "react";
import { Cancel01Icon, ArrowDataTransferHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { CELL_ROW } from "@/components/cell-header";
import { ConfirmTap } from "@/components/confirm-tap";
import { DatePicker } from "@/components/date-picker";
import { FormField } from "@/components/form-field";
import { FormError } from "@/components/form-page";
import { HeaderAction } from "@/components/header-action";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { createBankTransfer, deleteBankTransfer, type TransferResult } from "@/lib/bank-actions";
import { todayEcuador } from "@/lib/dates";
import { cn } from "@/lib/utils";

export type AccountOption = { id: string; label: string };

// Botón del encabezado y cajón para mover dinero entre dos cuentas propias: queda una salida en la de origen y un ingreso en la
// de destino, y cada una lo concilia con su estado de cuenta.
export function BankTransfer({ org, accountId, accounts }: { org: string; accountId: string; accounts: AccountOption[] }) {
  const [open, setOpen] = useState(false);
  // Con una sola cuenta no hay a dónde transferir: el botón se ve, pero inactivo.
  const alone = accounts.length < 2;
  return (
    <>
      <HeaderAction
        icon={ArrowDataTransferHorizontalIcon}
        label="Transferencia"
        onClick={() => setOpen(true)}
        disabled={alone}
        title={alone ? "Necesitas al menos dos cuentas para transferir" : undefined}
      />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent showCloseButton={false} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          <SheetHeader className={cn(CELL_ROW, "flex-row justify-between gap-3 px-4 pr-4 shadow-bar")}>
            <SheetTitle className="caps-md min-w-0 truncate font-medium">Transferencia entre cuentas</SheetTitle>
            <SheetClose render={<Button type="button" variant="ghost" size="icon" aria-label="Cerrar" />}>
              <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
            </SheetClose>
          </SheetHeader>
          {open && <TransferForm org={org} accountId={accountId} accounts={accounts} onDone={() => setOpen(false)} />}
        </SheetContent>
      </Sheet>
    </>
  );
}

function TransferForm({ org, accountId, accounts, onDone }: { org: string; accountId: string; accounts: AccountOption[]; onDone: () => void }) {
  const [from, setFrom] = useState(accountId);
  const [to, setTo] = useState("");
  const [date, setDate] = useState(todayEcuador());
  const [amount, setAmount] = useState("");
  const [state, setState] = useState<TransferResult>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};
  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? "";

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
          const r = await createBankTransfer(org, data);
          setSaving(false);
          setState(r);
          if (r.ok) {
            toast.success("Transferencia registrada: salida en la cuenta de origen e ingreso en la de destino.");
            onDone();
          }
        });
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <SheetDescription className="text-sm text-muted-foreground">
          Mueve dinero entre dos de tus cuentas. Se registra una salida en la cuenta de origen y un ingreso en la de destino, y cada una se
          concilia con su estado de cuenta.
        </SheetDescription>
        <FormField name="from" label="Desde (sale el dinero)" error={errors.from}>
          {(a11y) => (
            <NativeSelect {...a11y} className="w-full" value={from} onChange={(e) => setFrom(e.target.value)}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          )}
        </FormField>
        <FormField name="to" label="Hacia (entra el dinero)" error={errors.to}>
          {(a11y) => (
            <NativeSelect {...a11y} className="w-full" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="" disabled>Selecciona…</option>
              {accounts.filter((a) => a.id !== from).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          )}
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField name="amount" label="Monto (USD)" error={errors.amount}>
            {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={setAmount} />}
          </FormField>
          <FormField name="moved_on" label="Fecha" error={errors.moved_on}>
            {(a11y) => <DatePicker {...a11y} name="moved_on" value={date} onChange={setDate} />}
          </FormField>
        </div>
        <FormField name="reference" label="N.º de comprobante (opcional)" error={errors.reference}>
          {(a11y) => <Input {...a11y} maxLength={100} className="font-mono" />}
        </FormField>
        <FormField name="notes" label="Notas (opcional)" error={errors.notes}>
          {(a11y) => <Input {...a11y} maxLength={500} />}
        </FormField>
        {to && from !== to && (
          <p className="text-sm text-muted-foreground">
            {label(from)} <span aria-hidden="true">→</span> {label(to)}
          </p>
        )}
      </div>
      <FormError error={state?.error} />
      <div className="flex h-(--footer-height) shrink-0 items-center justify-end gap-2 border-t bg-background px-6">
        <Button type="button" variant="ghost" onClick={onDone}>Cancelar</Button>
        <Button type="submit" variant="brand" disabled={saving}>{saving ? "Guardando…" : "Registrar transferencia"}</Button>
      </div>
    </form>
  );
}

// Elimina una transferencia (los dos lados); no se puede si alguno ya está conciliado.
export function DeleteTransfer({ org, id }: { org: string; id: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmTap
      variant="ghost"
      size="sm"
      className="h-7 px-2 text-xs text-muted-foreground"
      hint="Toca otra vez para eliminar la transferencia"
      hintSide="top"
      disabled={busy}
      onConfirm={() => {
        setBusy(true);
        startTransition(async () => {
          const r = await deleteBankTransfer(org, id);
          setBusy(false);
          if (r.error) toast.error(r.error);
          else toast.success("Transferencia eliminada.");
        });
      }}
    >
      Eliminar
    </ConfirmTap>
  );
}
