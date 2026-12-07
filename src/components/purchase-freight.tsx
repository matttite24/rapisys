"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { DeliveryTruck01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { IVA_OPTIONS } from "@/components/purchase-form-model";
import { formatCents, parseCents, vatOf } from "@/lib/money";
import { setPurchaseFreight } from "@/lib/purchase-actions";

// Fila del transporte aparte (el que no vino en la factura), debajo de los datos de la factura: valor sin IVA, IVA % y lo que
// suma con IVA. Es la misma en el formulario y en el detalle; `action` es el botón de guardar cuando aplica.
export function FreightRow({
  value,
  rate,
  onValue,
  onRate,
  action,
  error,
  readOnly = false,
}: {
  value: string; // canónico, "12.50"
  rate: string;
  onValue: (v: string) => void;
  onRate: (v: string) => void;
  action?: React.ReactNode;
  error?: string;
  readOnly?: boolean;
}) {
  // Sin transporte aparte, la fila se queda en una línea con un botón para agregarlo (casi ninguna factura lo usa).
  const [open, setOpen] = useState(value.trim() !== "");
  const parsed = value.trim() ? parseCents(value) : null;
  const net = parsed?.ok ? parsed.cents : 0;
  const gross = net + vatOf(net, Number(rate) || 0);
  const rates = ["0", ...IVA_OPTIONS.filter((v) => v !== "0")];
  if (!rates.includes(rate)) rates.unshift(rate);
  if (!open) {
    return (
      <div className="border-t px-4 py-2">
        <Button type="button" variant="ghost" size="sm" disabled={readOnly} className="-ml-2 gap-2 text-muted-foreground" onClick={() => setOpen(true)}>
          <HugeiconsIcon icon={DeliveryTruck01Icon} className="size-4" />
          Agregar transporte aparte (opcional)
        </Button>
      </div>
    );
  }
  return (
    <div className="border-t px-4 py-3 [&_input]:bg-background">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="flex min-w-48 flex-1 flex-col gap-0.5 self-center">
          <span className="flex items-center gap-2 text-sm font-medium">
            <HugeiconsIcon icon={DeliveryTruck01Icon} className="size-4 text-muted-foreground" />
            Transporte aparte
          </span>
          <span className="text-xs text-muted-foreground">
            Si no vino en la factura. Se reparte en el costo de los productos y suma al total a pagar.
          </span>
        </div>
        <label className="grid w-40 gap-1">
          <span className="caps text-muted-foreground">Valor sin IVA</span>
          <MoneyInput name="freight" aria-label="Valor del transporte sin IVA" className="h-9" value={value} onChange={onValue} disabled={readOnly} />
        </label>
        <label className="grid w-24 gap-1">
          <span className="caps text-muted-foreground">IVA</span>
          <NativeSelect
            aria-label="IVA del transporte"
            className="w-full font-mono [&_select]:h-9 [&_select]:py-0"
            value={rate}
            onChange={(e) => onRate(e.target.value)}
            disabled={readOnly}
          >
            {rates.map((v) => (
              <option key={v} value={v}>{v}%</option>
            ))}
          </NativeSelect>
        </label>
        <div className="grid w-28 gap-1 text-right">
          <span className="caps text-muted-foreground">Con IVA</span>
          <span className="num flex h-9 items-center justify-end font-mono text-sm font-medium">{formatCents(gross)}</span>
        </div>
        {action}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    </div>
  );
}

// Transporte aparte de una factura ya completa: al cambiarlo se recalcula el costo de lo que salió de ella
// (bodega y líneas del proceso), incluso lo ya asignado.
export function PurchaseFreight({
  org,
  contractId,
  purchaseId,
  cost,
  vat,
  canEdit,
}: {
  org: string;
  contractId: string;
  purchaseId: string;
  cost: string; // canónico, "12.50"; vacío si no hay
  vat: string;
  canEdit: boolean;
}) {
  const [value, setValue] = useState(cost);
  const [rate, setRate] = useState(vat);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const dirty = value !== cost || rate !== vat;

  function save() {
    setError(undefined);
    const parsed = value.trim() ? parseCents(value) : { ok: true as const, cents: 0 };
    if (!parsed.ok) return setError(parsed.error);
    startTransition(async () => {
      const res = await setPurchaseFreight(org, contractId, purchaseId, parsed.cents, rate);
      if (res?.error) return setError(res.error);
      toast.success("Transporte actualizado: el costo de los productos se recalculó.");
    });
  }

  // Sin permiso y sin transporte aparte no hay nada que mostrar.
  if (!canEdit && !cost.trim()) return null;
  return (
    <FreightRow
      value={value}
      rate={rate}
      onValue={setValue}
      onRate={setRate}
      error={error}
      readOnly={!canEdit}
      action={
        !canEdit ? undefined : (
        <Button type="button" className="h-9" disabled={!dirty || pending} onClick={save}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
        )
      }
    />
  );
}
