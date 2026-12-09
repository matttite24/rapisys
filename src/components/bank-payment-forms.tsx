"use client";

import { startTransition, useState } from "react";
import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { EntryPicker } from "@/components/bank-link";
import { CELL_ROW } from "@/components/cell-header";
import { FormField } from "@/components/form-field";
import { FormError } from "@/components/form-page";
import { HeaderAction } from "@/components/header-action";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { linkEntriesToTarget } from "@/lib/bank-link-actions";
import { coveredCents, type FreeEntry } from "@/lib/bank-links";
import { formatIso } from "@/lib/dates";
import { centsToInput, formatCents } from "@/lib/money";
import { addPurchaseMovement, addSupplierAdvance, type PaymentResult } from "@/lib/payment-actions";
import { cn } from "@/lib/utils";

// Qué falta decidir de un pago hecho desde el banco: se toma todo de los movimientos elegidos (cuenta, fecha, comprobante) y el monto
// es lo que cubren, sin pasar de `limitCents`.
function useBankPick(limitCents?: number) {
  const [picked, setPicked] = useState<FreeEntry[]>([]);
  const [amount, setAmount] = useState("");
  const onPick = (entries: FreeEntry[]) => {
    setPicked(entries);
    setAmount(entries.length ? centsToInput(coveredCents(entries, limitCents)) : "");
  };
  return { picked, amount, setAmount, onPick };
}

// Registrar el pago de una factura eligiendo movimientos que ya están en Bancos (uno o varios). Es un flujo aparte de «Registrar movimiento».
export function PurchaseBankPaymentForm({
  org, contractId, purchaseId, pendingCents, purchasedOn, onDone,
}: {
  org: string; contractId: string; purchaseId: string; pendingCents: number; purchasedOn?: string; onDone: () => void;
}) {
  const { picked, amount, setAmount, onPick } = useBankPick(pendingCents);
  const [notes, setNotes] = useState("");
  const [state, setState] = useState<PaymentResult>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};
  const first = picked[0];
  const selected = coveredCents(picked);

  function save() {
    if (saving) return;
    if (!first) return setState({ error: "Seleccione al menos un movimiento bancario." });
    const data = new FormData();
    data.set("kind", "payment");
    data.set("amount", amount);
    data.set("moved_on", first.moved_on);
    data.set("method", "transfer");
    data.set("bank_account_id", first.bank_account_id);
    data.set("reference", first.reference);
    data.set("notes", notes);
    setSaving(true);
    startTransition(async () => {
      const r = await addPurchaseMovement(org, contractId, purchaseId, data);
      if (r.ok && r.id) {
        const l = await linkEntriesToTarget(org, "payment", r.id, picked.map((e) => e.id));
        if (l.error) toast.error(`El pago fue registrado, pero no se pudo enlazar con el banco: ${l.error}`);
      }
      setSaving(false);
      setState(r);
      if (r.ok) {
        toast.success("Pago registrado con movimientos bancarios.");
        onDone();
      }
    });
  }

  const figure = "flex min-w-0 flex-col gap-1";
  return (
    <div className="flex flex-col gap-5 [&_input]:bg-background">
      <h3 className="caps-md font-semibold">Pago con movimientos bancarios</h3>

      <dl className="grid grid-cols-2 gap-x-8 gap-y-3 border-y py-3 sm:grid-cols-4">
        <div className={figure}>
          <dt className="caps text-muted-foreground">Saldo pendiente</dt>
          <dd className="num font-mono text-base">{formatCents(pendingCents)}</dd>
        </div>
        <div className={figure}>
          <dt className="caps text-muted-foreground">Movimientos seleccionados</dt>
          <dd className="num font-mono text-base">{picked.length} · {formatCents(selected)}</dd>
        </div>
        <div className={figure}>
          <dt className="caps text-muted-foreground">Cuenta bancaria</dt>
          <dd className="truncate text-base" title={first?.account_label}>{first?.account_label ?? "—"}</dd>
        </div>
        <div className={figure}>
          <dt className="caps text-muted-foreground">Fecha de pago</dt>
          <dd className="num text-base">{first ? formatIso(first.moved_on) : "—"}</dd>
        </div>
      </dl>

      <section aria-label="Movimientos bancarios">
        <EntryPicker accountId="" picked={picked} onChange={onPick} monthOf={purchasedOn} flat title="Movimientos de salida disponibles" />
      </section>

      <div className="grid gap-4 sm:grid-cols-3">
        <FormField
          name="amount"
          label="Valor del pago (USD, con IVA)"
          error={errors.amount}
          hint={selected > pendingCents ? "Los movimientos superan el saldo: el pago se limita al saldo de la factura." : undefined}
        >
          {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={setAmount} />}
        </FormField>
        <FormField name="notes" label="Observaciones (opcional)" className="sm:col-span-2">
          {(a11y) => <Input {...a11y} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </FormField>
      </div>

      {state?.error && <FormError error={state.error} />}
      <div className="flex gap-2">
        <Button type="button" variant="brand" disabled={saving || picked.length === 0} onClick={save}>{saving ? "Guardando…" : "Registrar pago"}</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancelar</Button>
      </div>
    </div>
  );
}

// Registrar un anticipo a un proveedor eligiendo movimientos que ya están en Bancos. Flujo aparte de «Registrar anticipo».
export function AdvanceFromBank({ org, contractId, suppliers }: { org: string; contractId: string; suppliers: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <HeaderAction icon={Add01Icon} label="Anticipo desde el banco" onClick={() => setOpen(true)} />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent showCloseButton={false} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          <SheetHeader className={cn(CELL_ROW, "flex-row justify-between gap-3 px-4 pr-4 shadow-bar")}>
            <SheetTitle className="caps-md min-w-0 truncate font-medium">Anticipo desde el banco</SheetTitle>
            <SheetClose render={<Button type="button" variant="ghost" size="icon" aria-label="Cerrar" />}>
              <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
            </SheetClose>
          </SheetHeader>
          {open && <AdvanceBankForm org={org} contractId={contractId} suppliers={suppliers} onDone={() => setOpen(false)} />}
        </SheetContent>
      </Sheet>
    </>
  );
}

function AdvanceBankForm({ org, contractId, suppliers, onDone }: { org: string; contractId: string; suppliers: { id: string; name: string }[]; onDone: () => void }) {
  const { picked, amount, setAmount, onPick } = useBankPick();
  const [supplier, setSupplier] = useState("");
  const [notes, setNotes] = useState("");
  const [state, setState] = useState<PaymentResult>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};
  const first = picked[0];

  function save() {
    if (saving) return;
    if (!first) return setState({ error: "Seleccione al menos un movimiento bancario." });
    const data = new FormData();
    data.set("supplier_id", supplier);
    data.set("amount", amount);
    data.set("paid_on", first.moved_on);
    data.set("method", "transfer");
    data.set("bank_account_id", first.bank_account_id);
    data.set("reference", first.reference);
    data.set("notes", notes);
    setSaving(true);
    startTransition(async () => {
      const r = await addSupplierAdvance(org, contractId, data);
      if (r.ok && r.id) {
        const l = await linkEntriesToTarget(org, "advance", r.id, picked.map((e) => e.id));
        if (l.error) toast.error(`El anticipo fue registrado, pero no se pudo enlazar con el banco: ${l.error}`);
      }
      setSaving(false);
      setState(r);
      if (r.ok) {
        toast.success("Anticipo registrado con movimientos bancarios.");
        onDone();
      }
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col [&_input]:bg-background">
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-6 sm:grid-cols-2">
        <SheetDescription className="text-sm text-muted-foreground sm:col-span-2">
          Seleccione los movimientos de salida registrados en Bancos con los que se entregó el anticipo. La cuenta bancaria, la fecha y el N.º de comprobante se toman del primer movimiento seleccionado.
        </SheetDescription>
        <div className="sm:col-span-2"><EntryPicker accountId="" picked={picked} onChange={onPick} /></div>
        <FormField name="supplier_id" label="Proveedor" error={errors.supplier_id}>
          {(a11y) => (
            <NativeSelect {...a11y} className="w-full" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="" disabled>Selecciona…</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          )}
        </FormField>
        <FormField name="amount" label="Valor del anticipo (USD)" error={errors.amount} hint={first ? `Los movimientos seleccionados suman ${formatCents(coveredCents(picked))}.` : undefined}>
          {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={setAmount} />}
        </FormField>
        <FormField name="notes" label="Observaciones (opcional)" className="sm:col-span-2">
          {(a11y) => <Input {...a11y} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </FormField>
      </div>
      <FormError error={state?.error} />
      <div className="flex h-(--footer-height) shrink-0 items-center justify-end gap-2 border-t bg-background px-6">
        <Button type="button" variant="ghost" onClick={onDone}>Cancelar</Button>
        <Button type="button" variant="brand" disabled={saving || picked.length === 0} onClick={save}>{saving ? "Guardando…" : "Guardar anticipo"}</Button>
      </div>
    </div>
  );
}
