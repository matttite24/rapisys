"use client";

import { startTransition, useState } from "react";
import { toast } from "sonner";
import { FormField } from "@/components/form-field";
import { NativeSelect } from "@/components/ui/native-select";
import { addMonths, monthLabel, monthOf, periodOptions, suggestsPrevious } from "@/lib/months";
import { setPurchasePeriod } from "@/lib/purchase-actions";
import { cn } from "@/lib/utils";

// Opciones del período: el mes de la fecha de la factura va como vacío (es lo normal y sigue a la fecha si se corrige).
function PeriodSelect({ date, value, onChange, ...props }: { date: string; value: string; onChange: (v: string) => void } & Omit<React.ComponentProps<typeof NativeSelect>, "value" | "onChange">) {
  const own = monthOf(date);
  return (
    <NativeSelect {...props} value={value === own ? "" : value} onChange={(e) => onChange(e.target.value)}>
      {periodOptions(date, value).map((ym) => <option key={ym} value={ym === own ? "" : ym}>{monthLabel(ym)}</option>)}
    </NativeSelect>
  );
}

// Campo de los formularios de factura: el mes al que se carga en los reportes, con un atajo si se emitió al empezar el mes.
export function PeriodField({ date, value, onChange }: { date: string; value: string; onChange: (v: string) => void }) {
  if (!date) return null;
  const previous = addMonths(monthOf(date), -1);
  return (
    <div className="flex flex-col gap-1.5">
      <FormField name="period" label="Período al que se carga">
        {(a11y) => <PeriodSelect {...a11y} className="w-full" date={date} value={value} onChange={onChange} />}
      </FormField>
      {!value && suggestsPrevious(date) && (
        <p className="text-xs text-muted-foreground">
          Se emitió al empezar el mes.{" "}
          <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => onChange(previous)}>
            Cargar a {monthLabel(previous).toLowerCase()}
          </button>
        </p>
      )}
    </div>
  );
}

// Período de una factura en la lista: se cambia ahí mismo y se guarda solo.
export function PeriodCell({ org, contractId, purchaseId, number, date, period, canEdit }: { org: string; contractId: string; purchaseId: string; number: string; date: string; period: string; canEdit: boolean }) {
  // Lo elegido mientras se guarda; al llegar el dato nuevo manda otra vez el del servidor.
  const [pending, setPending] = useState<string | null>(null);
  const value = pending ?? period;
  const moved = value !== "" && value !== monthOf(date);
  if (!canEdit) return <span className={cn("whitespace-nowrap", moved && "font-medium")}>{monthLabel(value || monthOf(date))}</span>;
  return (
    <PeriodSelect
      aria-label={`Período de la factura ${number}`}
      title={moved ? "Se carga a un mes distinto del de su fecha" : undefined}
      className={cn("w-40", moved ? "font-medium" : "text-muted-foreground")}
      disabled={pending !== null}
      date={date}
      value={value}
      onChange={(next) => {
        setPending(next);
        startTransition(async () => {
          const res = await setPurchasePeriod(org, contractId, purchaseId, next);
          startTransition(() => setPending(null));
          if (res?.error) toast.error(res.error);
          else toast.success(`Factura ${number}: se carga a ${monthLabel(next || monthOf(date)).toLowerCase()}.`);
        });
      }}
    />
  );
}
