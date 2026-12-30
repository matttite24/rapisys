"use client";

import { startTransition, useState } from "react";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
import { Button } from "@/components/ui/button";
import { cashCheque, voidCheque, type ChequeSource } from "@/lib/cheque-actions";
import { todayEcuador } from "@/lib/dates";

// Lo que se hace con un cheque por cobrar: marcarlo cobrado (con la fecha real) o anularlo.
export function ChequeActions({ org, source, id }: { org: string; source: ChequeSource; id: string }) {
  const [mode, setMode] = useState<"cash" | "void" | null>(null);
  const [date, setDate] = useState(todayEcuador);
  const [busy, setBusy] = useState(false);

  const run = (action: () => ReturnType<typeof cashCheque>, done: string) => {
    setBusy(true);
    startTransition(async () => {
      const r = await action();
      setBusy(false);
      if (r.error) return void toast.error(r.error);
      setMode(null);
      toast.success(done);
    });
  };

  if (mode === "cash") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="w-40"><DatePicker name="cashed_on" aria-label="Fecha en que se cobró" value={date} onChange={setDate} /></span>
        <Button size="sm" variant="brand" disabled={busy} onClick={() => run(() => cashCheque(org, source, id, date), "Cheque marcado como cobrado.")}>
          {busy ? "Guardando…" : "Confirmar cobro"}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode(null)}>Cancelar</Button>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setMode("cash")}>Marcar cobrado</Button>
      <Button
        size="sm"
        variant={mode === "void" ? "destructive" : "ghost"}
        disabled={busy}
        onBlur={() => setMode(null)}
        onClick={() => (mode === "void" ? run(() => voidCheque(org, source, id), "Cheque anulado.") : setMode("void"))}
      >
        {mode === "void" ? "Confirmar anulación" : "Anular"}
      </Button>
    </span>
  );
}
