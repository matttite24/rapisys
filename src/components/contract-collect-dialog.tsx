"use client";

import { startTransition, useState } from "react";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
import { FormField } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { collectContract, type CollectionResult } from "@/lib/collection-actions";
import { todayEcuador } from "@/lib/dates";
import { centsToInput, formatCents } from "@/lib/money";

export type CollectInfo = { amountCents: number; banks: { id: string; label: string }[] };

const METHODS = { transfer: "Transferencia", cash: "Efectivo", check: "Cheque", other: "Otro" } as const;

// Cobro del proceso: es total y se registra al pasarlo a «Cobrado». Si entró a una cuenta de Bancos, queda como ingreso en sus
// movimientos para conciliarlo con el estado de cuenta.
export function CollectDialog({
  org,
  contractId,
  code,
  info,
  open,
  onOpenChange,
}: {
  org: string;
  contractId: string;
  code: string;
  info: CollectInfo;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [date, setDate] = useState(todayEcuador);
  const [amount, setAmount] = useState(() => centsToInput(info.amountCents));
  const [method, setMethod] = useState<string>("transfer");
  const [state, setState] = useState<CollectionResult>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="gap-0 p-0 sm:max-w-lg">
        <form
          noValidate
          className="[&_input]:bg-background"
          onSubmit={(e) => {
            e.preventDefault();
            if (saving) return;
            const data = new FormData(e.currentTarget);
            setSaving(true);
            setState(undefined);
            startTransition(async () => {
              const res = await collectContract(org, contractId, data);
              setSaving(false);
              setState(res);
              if (res.ok) {
                toast.success("Cobro registrado: el proceso quedó como Cobrado.");
                onOpenChange(false);
              }
            });
          }}
        >
          <DialogHeader className="border-b p-6 pr-16">
            <DialogTitle>Registrar el cobro</DialogTitle>
            <DialogDescription>
              Proceso <span className="num">{code}</span> · el cobro es total y deja el proceso como Cobrado.
              {info.amountCents > 0 && <> Monto del proceso: <span className="num">{formatCents(info.amountCents)}</span>.</>}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-5 p-6 sm:grid-cols-2">
            <FormField name="amount" label="Monto cobrado (USD)" error={errors.amount}>
              {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={setAmount} />}
            </FormField>
            <FormField name="collected_on" label="Fecha" error={errors.collected_on}>
              {(a11y) => <DatePicker {...a11y} name="collected_on" value={date} onChange={setDate} />}
            </FormField>
            <FormField name="method" label="Cómo se cobró" error={errors.method}>
              {(a11y) => (
                <NativeSelect {...a11y} className="w-full" value={method} onChange={(e) => setMethod(e.target.value)}>
                  {Object.entries(METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </NativeSelect>
              )}
            </FormField>
            {method !== "cash" && info.banks.length > 0 ? (
              <FormField name="bank_account_id" label="Cuenta de Bancos (opcional)" error={errors.bank_account_id}>
                {(a11y) => (
                  <NativeSelect {...a11y} className="w-full" defaultValue="">
                    <option value="">Sin cuenta</option>
                    {info.banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                  </NativeSelect>
                )}
              </FormField>
            ) : (
              <div className="max-sm:hidden" />
            )}
            <FormField name="reference" label="N.º de comprobante (opcional)" error={errors.reference}>
              {(a11y) => <Input {...a11y} maxLength={100} className="font-mono" />}
            </FormField>
            <FormField name="notes" label="Notas (opcional)" error={errors.notes}>
              {(a11y) => <Input {...a11y} maxLength={500} />}
            </FormField>
            {state?.error && <div className="sm:col-span-2"><FieldError>{state.error}</FieldError></div>}
          </div>
          <div className="flex justify-end gap-2 border-t p-4">
            <Button type="button" variant="ghost" disabled={saving} onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" variant="brand" disabled={saving}>{saving ? "Guardando…" : "Registrar cobro"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
