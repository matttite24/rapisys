"use client";

import { startTransition, useState } from "react";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
import { FormField } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { addPurchaseCheque } from "@/lib/cheque-actions";
import { todayEcuador } from "@/lib/dates";
import { centsToInput } from "@/lib/money";
import { movementDateMessage, movementMinDate } from "@/lib/movement-date";
import type { PaymentResult } from "@/lib/payment-actions";
import type { BankOption } from "@/lib/payments";

// Cheque posfechado de una factura: queda como cuenta por pagar hasta que se marca cobrado.
export function ChequeForm({
  org, contractId, purchaseId, pendingCents, banks, purchasedOn, onDone,
}: {
  org: string; contractId: string; purchaseId: string; pendingCents: number; banks: BankOption[]; purchasedOn?: string; onDone: () => void;
}) {
  const [issued, setIssued] = useState(todayEcuador);
  const [due, setDue] = useState("");
  const [amount, setAmount] = useState(pendingCents > 0 ? centsToInput(pendingCents) : "");
  const [state, setState] = useState<PaymentResult>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};
  const tooEarly = movementDateMessage(issued, purchasedOn, "payment");

  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 [&_input]:bg-background"
      onSubmit={(e) => {
        e.preventDefault();
        if (saving || tooEarly) return;
        const data = new FormData(e.currentTarget);
        setSaving(true);
        startTransition(async () => {
          const r = await addPurchaseCheque(org, contractId, purchaseId, data);
          setSaving(false);
          setState(r);
          if (r.ok) { toast.success("Cheque posfechado registrado."); onDone(); }
        });
      }}
    >
      <p className="col-span-full text-sm text-muted-foreground">
        Queda como cuenta por pagar y no resta del saldo de la cuenta hasta que lo marques cobrado.
      </p>
      <FormField name="moved_on" label="Fecha de emisión" error={tooEarly ?? errors.moved_on}>
        {(a11y) => <DatePicker {...a11y} name="moved_on" value={issued} onChange={setIssued} min={movementMinDate(purchasedOn, "payment") ?? undefined} />}
      </FormField>
      <FormField name="due_on" label="Fecha de cobro" error={errors.due_on}>
        {(a11y) => <DatePicker {...a11y} name="due_on" value={due} onChange={setDue} min={issued} />}
      </FormField>
      <FormField name="bank_account_id" label="Cuenta del cheque" error={errors.bank_account_id}>
        {(a11y) => (
          <NativeSelect {...a11y} className="w-full" defaultValue="">
            <option value="">Elige la cuenta</option>
            {banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </NativeSelect>
        )}
      </FormField>
      <FormField name="reference" label="N.º de cheque" error={errors.reference}>
        {(a11y) => <Input {...a11y} maxLength={100} className="font-mono" />}
      </FormField>
      <FormField name="amount" label="Valor (USD, con IVA)" error={errors.amount}>
        {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={setAmount} />}
      </FormField>
      <FormField name="notes" label="Observaciones (opcional)">
        {(a11y) => <Input {...a11y} maxLength={500} />}
      </FormField>
      {state?.error && <FieldError className="col-span-full">{state.error}</FieldError>}
      <div className="col-span-full flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>Cancelar</Button>
        <Button type="submit" variant="brand" disabled={saving}>{saving ? "Guardando…" : "Guardar cheque"}</Button>
      </div>
    </form>
  );
}
