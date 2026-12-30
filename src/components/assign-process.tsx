"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { NativeSelect } from "@/components/ui/native-select";
import { getProcessOptions, setEntriesProcess } from "@/lib/bank-link-actions";
import type { ProcessOption } from "@/lib/bank-links";

// Asignar a un proceso, de una vez, las salidas marcadas en la tabla de la cuenta.
export function AssignProcess({ org, ids, disabled, onDone }: { org: string; ids: string[]; disabled?: boolean; onDone: () => void }) {
  const [options, setOptions] = useState<ProcessOption[]>([]);
  const [pending, start] = useTransition();
  useEffect(() => {
    let live = true;
    void getProcessOptions(org).then((r) => {
      if (!live) return;
      if (r.error) toast.error(r.error);
      setOptions(r.rows ?? []);
    });
    return () => { live = false; };
  }, [org]);

  function assign(contractId: string) {
    start(async () => {
      const r = await setEntriesProcess(org, ids, contractId);
      if (r.error) return void toast.error(r.error);
      toast.success(r.linked === 1 ? "1 salida asignada al proceso." : `${r.linked} salidas asignadas al proceso.`);
      onDone();
    });
  }

  return (
    <NativeSelect aria-label="Asignar a un proceso" className="w-64" value="" disabled={disabled || pending} onChange={(e) => e.target.value && assign(e.target.value)}>
      <option value="">{pending ? "Asignando…" : `Asignar ${ids.length} a un proceso…`}</option>
      {options.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
    </NativeSelect>
  );
}
