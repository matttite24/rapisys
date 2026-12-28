"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { startTransition, useRef, useState } from "react";
import { Add01Icon, Edit02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { FormField } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { NumericInput } from "@/components/numeric-input";
import { PageSection } from "@/components/page-section";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { adjustLot, addStock, setLotCost, type StockState } from "@/lib/stock-actions";
import { centsToInput, formatCents } from "@/lib/money";
import { cn } from "@/lib/utils";

export type LotView = {
  id: string;
  date: string;
  supplier: string;
  costCents: number | null;
  received: number;
  remaining: number;
  kind: "compra" | "ajuste";
  note: string;
  invoiceDate: string;
  // El costo de un lote de factura lo pone la factura: no se edita aquí.
  fromInvoice: boolean;
};

const KIND_LABEL = { compra: "Compra", ajuste: "Entrada manual" } as const;

// Existencias de un producto: el total, sus lotes (con proveedor y costo) y las entradas/ajustes.
export function StockPanel({
  org,
  itemId,
  lots,
  suppliers,
  canEdit,
}: {
  org: string;
  itemId: string;
  lots: LotView[];
  suppliers: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const total = lots.reduce((s, l) => s + l.remaining, 0);
  const withUnits = lots.filter((l) => l.remaining > 0).length;
  const [adjusting, setAdjusting] = useState<LotView | null>(null);

  return (
    <>
      <PageSection
        label="Existencias"
        meta={
          <span className="num">
            {total} {total === 1 ? "unidad" : "unidades"} · {withUnits} {withUnits === 1 ? "lote" : "lotes"}
          </span>
        }
        className="p-0"
      >
        {canEdit && (
          <div className="border-b bg-surface-strong px-4 py-4">
            <EntryForm org={org} itemId={itemId} suppliers={suppliers} />
          </div>
        )}

        {lots.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted-foreground">Todavía no hay entradas.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha de registro</TableHead>
                  <TableHead>Proveedor</TableHead>
                  <TableHead className="text-right">Costo s/IVA</TableHead>
                  <TableHead className="text-right">Entró</TableHead>
                  <TableHead className="text-right">Queda</TableHead>
                  <TableHead>Origen</TableHead>
                  <TableHead>Nota</TableHead>
                  <TableHead>Fecha de factura</TableHead>
                  {canEdit && <TableHead className="w-px"><span className="sr-only">Ajustar</span></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {lots.map((l) => (
                  <TableRow key={l.id} className={cn("border-b last:border-b-0", l.remaining === 0 && "text-muted-foreground")}>
                    <TableCell className="num whitespace-nowrap">{l.date}</TableCell>
                    <TableCell>{l.supplier || "—"}</TableCell>
                    <TableCell className="num text-right">{l.costCents === null ? "—" : formatCents(l.costCents)}</TableCell>
                    <TableCell className="num text-right">{l.received}</TableCell>
                    <TableCell className="num text-right font-medium">{l.remaining}</TableCell>
                    <TableCell>{KIND_LABEL[l.kind]}</TableCell>
                    <TableCell className="max-w-64 break-words">{l.note || "—"}</TableCell>
                    <TableCell className="num whitespace-nowrap">{l.invoiceDate || "—"}</TableCell>
                    {canEdit && (
                      <TableCell className={cn("p-1")}>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-muted-foreground"
                          aria-label={`Ajustar o cambiar el costo del lote del ${l.date}`}
                          onClick={() => setAdjusting(l)}
                        >
                          <HugeiconsIcon icon={Edit02Icon} className="size-4" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </PageSection>

      <AdjustDialog org={org} itemId={itemId} lot={adjusting} onClose={() => setAdjusting(null)} />
    </>
  );
}

// Entrada manual: proveedor y costo opcionales (el inventario que ya tienes puede no tenerlos).
function EntryForm({
  org,
  itemId,
  suppliers,
}: {
  org: string;
  itemId: string;
  suppliers: { id: string; name: string }[];
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [cost, setCost] = useState("");
  const [state, setState] = useState<StockState>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};

  return (
    <form
      ref={formRef}
      noValidate
      className="grid gap-x-4 gap-y-3 md:grid-cols-[7rem_minmax(0,1fr)_10rem_minmax(0,1.2fr)_auto] md:items-start [&_input]:bg-background [&_select]:bg-background"
      onSubmit={(e) => {
        e.preventDefault();
        if (saving) return;
        const data = new FormData(e.currentTarget);
        setSaving(true);
        setState(undefined);
        startTransition(async () => {
          const res = await addStock(org, itemId, data);
          setSaving(false);
          setState(res);
          if (res?.ok) {
            formRef.current?.reset();
            setCost("");
          }
        });
      }}
    >
      <FormField name="quantity" label="Cantidad" error={errors.quantity}>
        {(a11y) => <NumericInput {...a11y} kind="decimal" className="font-mono" />}
      </FormField>
      <FormField name="supplier_id" label="Proveedor">
        {(a11y) => (
          <NativeSelect {...a11y} className="w-full" defaultValue="">
            <option value="">Sin proveedor</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        )}
      </FormField>
      <FormField name="unit_cost" label="Costo unit. s/IVA" error={errors.unit_cost}>
        {(a11y) => <MoneyInput {...a11y} name="unit_cost" value={cost} onChange={setCost} />}
      </FormField>
      <FormField name="note" label="Nota" error={errors.note}>
        {(a11y) => <Input {...a11y} autoComplete="off" maxLength={300} placeholder="Inventario inicial, reposición…" />}
      </FormField>
      {/* Mismo alto que una etiqueta, para que el botón quede a la altura de los campos. */}
      <div className="flex flex-col gap-3">
        <FieldLabel aria-hidden className="invisible max-md:hidden">.</FieldLabel>
        <Button type="submit" disabled={saving} className="h-8 gap-2">
          <HugeiconsIcon icon={Add01Icon} className="size-5" />
          {saving ? "Guardando…" : "Registrar entrada"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground md:col-span-5">Proveedor, costo y nota son opcionales: el inventario que ya tienes puede no tenerlos.</p>
      {state?.error && (
        <div className="md:col-span-5">
          <FieldError>{state.error}</FieldError>
        </div>
      )}
    </form>
  );
}

function AdjustDialog({
  org,
  itemId,
  lot,
  onClose,
}: {
  org: string;
  itemId: string;
  lot: LotView | null;
  onClose: () => void;
}) {
  const [state, setState] = useState<StockState>();
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState("remove");
  const [cost, setCost] = useState<string | null>(null); // null: sin tocar, se muestra el actual
  const errors = state?.fields ?? {};

  function close() {
    setState(undefined);
    setMode("remove");
    setCost(null);
    onClose();
  }

  return (
    <Dialog open={lot !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="gap-0 p-0 sm:max-w-md">
        {lot && (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (saving) return;
              const data = new FormData(e.currentTarget);
              setSaving(true);
              setState(undefined);
              startTransition(async () => {
                const res = await (mode === "cost" ? setLotCost : adjustLot)(org, itemId, lot.id, data);
                setSaving(false);
                if (res?.ok) close();
                else setState(res);
              });
            }}
          >
            <DialogHeader className="border-b p-6 pr-16">
              <DialogTitle>Ajustar lote</DialogTitle>
              <DialogDescription>
                {lot.supplier || "Sin proveedor"} · {lot.date} · quedan <span className="num">{lot.remaining}</span>
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-5 p-6">
              <FormField name="mode" label="Qué hacer">
                {(a11y) => (
                  <NativeSelect {...a11y} className="w-full" value={mode} onChange={(e) => { setMode(e.target.value); setState(undefined); }}>
                    <option value="remove">Restar unidades (merma, conteo)</option>
                    <option value="add">Sumar unidades (corrección)</option>
                    {!lot.fromInvoice && <option value="cost">Cambiar el costo</option>}
                  </NativeSelect>
                )}
              </FormField>
              {mode === "cost" ? (
                <>
                  <FormField name="unit_cost" label="Costo unit. s/IVA" error={errors.unit_cost}>
                    {(a11y) => (
                      <MoneyInput {...a11y} name="unit_cost" autoFocus value={cost ?? (lot.costCents === null ? "" : centsToInput(lot.costCents))} onChange={setCost} />
                    )}
                  </FormField>
                  <p className="text-xs text-muted-foreground">También cambia el costo de lo que ya se asignó desde este lote, y con él la utilidad de esos procesos.</p>
                </>
              ) : (
                <>
                  <FormField name="quantity" label="Cantidad" error={errors.quantity}>
                    {(a11y) => <NumericInput {...a11y} kind="decimal" autoFocus className="font-mono" />}
                  </FormField>
                  <FormField name="note" label="Motivo (opcional)" error={errors.note}>
                    {(a11y) => <Input {...a11y} autoComplete="off" maxLength={300} />}
                  </FormField>
                </>
              )}
              {state?.error && <FieldError>{state.error}</FieldError>}
            </div>
            <div className="flex gap-2 border-t p-4">
              <Button type="submit" disabled={saving} className="h-8">
                {saving ? "Guardando…" : mode === "cost" ? "Guardar costo" : "Aplicar ajuste"}
              </Button>
              <Button type="button" variant="outline" className="h-8" disabled={saving} onClick={close}>
                Cancelar
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
