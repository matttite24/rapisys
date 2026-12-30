"use client";

import { startTransition, useState } from "react";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
import { FormField } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/form-page";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { SheetDescription } from "@/components/ui/sheet";
import { SupplierPicker } from "@/components/purchase-pickers";
import { todayEcuador } from "@/lib/dates";
import { addSupplierAdvance, deleteSupplierAdvance, type PaymentResult } from "@/lib/payment-actions";
import { PAY_METHODS, type BankOption } from "@/lib/payments";

// Formulario de anticipo al proveedor (sin factura): después se aplica a una o varias facturas desde cada una. Va dentro del cajón «Registrar».
export function AdvanceForm({
  org, contractId, banks, onDone,
}: {
  org: string; contractId: string; banks: BankOption[]; onDone: () => void;
}) {
  const [date, setDate] = useState(todayEcuador);
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("transfer");
  const [due, setDue] = useState("");
  const postdated = method === "postdated";
  const [state, setState] = useState<PaymentResult>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};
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
          const r = await addSupplierAdvance(org, contractId, data);
          setSaving(false);
          setState(r);
          if (r.ok) { toast.success(postdated ? "Cheque posfechado registrado." : "Anticipo registrado."); onDone(); }
        });
      }}
    >
      {/* Los campos se desplazan; el error y los botones se quedan fijos (el error no puede quedar fuera de vista). */}
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-6 sm:grid-cols-2">
      <SheetDescription className="text-sm text-muted-foreground sm:col-span-2">
        Dinero entregado a un proveedor antes de tener la factura. Se aplica después a una o varias facturas suyas.
      </SheetDescription>
      <FormField name="supplier_id" label="Proveedor" error={errors.supplier_id} className="sm:col-span-2">
        {(a11y) => (
          <>
            {/* Se busca por nombre o RUC: no se carga la lista entera de proveedores. */}
            <SupplierPicker id={a11y.id as string} org={org} selected={supplier} onPick={(s) => setSupplier({ id: s.id, name: s.name })} onClear={() => setSupplier(null)} />
            <input type="hidden" name="supplier_id" value={supplier?.id ?? ""} />
          </>
        )}
      </FormField>
      <FormField name="paid_on" label={postdated ? "Fecha de emisión" : "Fecha"} error={errors.paid_on}>
        {(a11y) => <DatePicker {...a11y} name="paid_on" value={date} onChange={setDate} />}
      </FormField>
      <FormField name="amount" label="Monto (USD)" error={errors.amount}>
        {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={setAmount} />}
      </FormField>
      <FormField name="method" label="Cómo se pagó" error={errors.method}>
        {(a11y) => (
          <NativeSelect {...a11y} className="w-full" value={method} onChange={(e) => setMethod(e.target.value)}>
            {Object.entries(PAY_METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            <option value="postdated">Cheque posfechado</option>
          </NativeSelect>
        )}
      </FormField>
      {postdated && (
        <FormField name="due_on" label="Fecha de cobro" error={errors.due_on}>
          {(a11y) => <DatePicker {...a11y} name="due_on" value={due} onChange={setDue} min={date} />}
        </FormField>
      )}
      <FormField name="bank_account_id" label={postdated ? "Cuenta del cheque" : "Cuenta de Bancos (opcional)"} error={errors.bank_account_id}>
        {(a11y) => (
          <NativeSelect {...a11y} className="w-full" defaultValue="">
            <option value="">{postdated ? "Elige la cuenta" : "Sin cuenta (efectivo u otra)"}</option>
            {banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </NativeSelect>
        )}
      </FormField>
      <FormField name="reference" label={postdated ? "N.º de cheque" : "N.º de comprobante (opcional)"} error={errors.reference}>
        {(a11y) => <Input {...a11y} maxLength={100} className="font-mono" />}
      </FormField>
      <FormField name="notes" label="Notas (opcional)" className="sm:col-span-2">
        {(a11y) => <Input {...a11y} maxLength={500} />}
      </FormField>
      </div>
      <FormError error={state?.error} />
      {/* Pie del cajón: misma altura que el pie de la pantalla; Cancelar y Guardar a la derecha. */}
      <div className="flex h-(--footer-height) shrink-0 items-center justify-end gap-2 border-t bg-background px-6">
        <Button type="button" variant="ghost" onClick={onDone}>Cancelar</Button>
        <Button type="submit" variant="brand" disabled={saving}>{saving ? "Guardando…" : "Guardar anticipo"}</Button>
      </div>
    </form>
  );
}

// Quitar un anticipo de la lista (solo si todavía no se aplicó a una factura).
export function DeleteAdvance({ org, contractId, id }: { org: string; contractId: string; id: string }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant={armed ? "destructive" : "ghost"}
      disabled={busy}
      onClick={() => {
        if (!armed) return setArmed(true);
        setBusy(true);
        startTransition(async () => {
          const r = await deleteSupplierAdvance(org, contractId, id);
          setBusy(false);
          setArmed(false);
          if (r.error) toast.error(r.error);
        });
      }}
      onBlur={() => setArmed(false)}
    >
      {armed ? "Confirmar" : "Quitar"}
    </Button>
  );
}
