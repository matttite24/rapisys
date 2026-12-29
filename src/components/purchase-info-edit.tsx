"use client";

import { startTransition, useState } from "react";
import { Cancel01Icon, PencilEdit01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { CELL_ROW } from "@/components/cell-header";
import { DatePicker } from "@/components/date-picker";
import { FormField } from "@/components/form-field";
import { FormError } from "@/components/form-page";
import { HeaderAction } from "@/components/header-action";
import { PeriodField } from "@/components/purchase-period";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { setPurchasePeriod, updatePurchaseInfo } from "@/lib/purchase-actions";
import { cn } from "@/lib/utils";

// Corregir el número, la fecha y las notas de una factura ya completa (el proveedor y las líneas no se cambian: hay pagos,
// recepciones y asignaciones que dependen de ellos).
export function EditPurchaseInfo({
  org,
  contractId,
  purchaseId,
  number,
  date,
  period,
  notes,
}: {
  org: string;
  contractId: string;
  purchaseId: string;
  number: string;
  date: string;
  period: string;
  notes: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <HeaderAction icon={PencilEdit01Icon} label="Editar datos" onClick={() => setOpen(true)} secondary />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent showCloseButton={false} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          <SheetHeader className={cn(CELL_ROW, "flex-row justify-between gap-3 px-4 pr-4 shadow-bar")}>
            <SheetTitle className="caps-md min-w-0 truncate font-medium">Datos de la factura</SheetTitle>
            <SheetClose render={<Button type="button" variant="ghost" size="icon" aria-label="Cerrar" />}>
              <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
            </SheetClose>
          </SheetHeader>
          {open && (
            <InfoForm org={org} contractId={contractId} purchaseId={purchaseId} number={number} date={date} period={period} notes={notes} onDone={() => setOpen(false)} />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function InfoForm({
  org,
  contractId,
  purchaseId,
  number: initialNumber,
  date: initialDate,
  period: initialPeriod,
  notes: initialNotes,
  onDone,
}: {
  org: string;
  contractId: string;
  purchaseId: string;
  number: string;
  date: string;
  period: string;
  notes: string;
  onDone: () => void;
}) {
  const [number, setNumber] = useState(initialNumber);
  const [date, setDate] = useState(initialDate);
  const [period, setPeriod] = useState(initialPeriod);
  const [notes, setNotes] = useState(initialNotes);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col [&_input]:bg-background"
      onSubmit={(e) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        setError(undefined);
        startTransition(async () => {
          const res = await updatePurchaseInfo(org, contractId, purchaseId, { number, date, notes });
          // El período va aparte: solo cambia en qué mes sale en los reportes.
          const moved = !res?.error && period !== initialPeriod ? await setPurchasePeriod(org, contractId, purchaseId, period) : undefined;
          setSaving(false);
          if (moved?.error) return setError(`Los datos se guardaron, pero no el período. ${moved.error}`);
          if (res?.error) return setError(res.error);
          toast.success("Datos de la factura actualizados.");
          onDone();
        });
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <SheetDescription className="text-sm text-muted-foreground">
          Corrige el número, la fecha, el período o las notas. El proveedor y las líneas no se cambian porque ya tienen pagos, recepciones o asignaciones.
        </SheetDescription>
        <FormField name="number" label="N.º de factura">
          {(a11y) => <Input {...a11y} autoFocus maxLength={60} className="font-mono" value={number} onChange={(e) => setNumber(e.target.value)} />}
        </FormField>
        <FormField name="date" label="Fecha">
          {(a11y) => <DatePicker {...a11y} name="date" value={date} onChange={setDate} />}
        </FormField>
        <PeriodField date={date} value={period} onChange={setPeriod} />
        <FormField name="notes" label="Notas (opcional)">
          {(a11y) => <Textarea {...a11y} rows={3} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </FormField>
      </div>
      <FormError error={error} />
      <div className="flex h-(--footer-height) shrink-0 items-center justify-end gap-2 border-t bg-background px-6">
        <Button type="button" variant="ghost" onClick={onDone}>Cancelar</Button>
        <Button type="submit" variant="brand" disabled={saving}>{saving ? "Guardando…" : "Guardar"}</Button>
      </div>
    </form>
  );
}
