"use client";

import { startTransition, useState } from "react";
import { toast } from "sonner";
import { PageSection } from "@/components/page-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { readStatementFile } from "@/lib/bank-statement-file";
import { addLegacyProcesses, deleteLegacyProcess } from "@/lib/legacy-actions";
import { legacyNames, type LegacyProcess } from "@/lib/legacy";

// Lista de procesos anteriores al sistema: se pegan los nombres (o se cargan de un Excel o CSV) y luego se usan al conciliar.
export function LegacyProcesses({ org, rows, canEdit }: { org: string; rows: LegacyProcess[]; canEdit: boolean }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const fresh = legacyNames(text, rows.map((r) => r.name)).length;
  const shown = rows.filter((r) => r.name.toLocaleLowerCase("es").includes(q.trim().toLocaleLowerCase("es")));

  // Del archivo se toma la primera columna; el encabezado («Nombre», «Proceso») se salta. Queda en el cuadro para revisarlo.
  async function load(file: File) {
    try {
      const grid = await readStatementFile(file);
      const names = grid.map((r) => (r[0] ?? "").trim()).filter((n, i) => n && !(i === 0 && /^(nombre|proceso|procesos)/i.test(n)));
      if (names.length === 0) return void toast.error("El archivo no tiene nombres en la primera columna.");
      setText((t) => [t.trim(), ...names].filter(Boolean).join("\n"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo leer el archivo.");
    }
  }

  function add() {
    if (busy || fresh === 0) return;
    setBusy(true);
    startTransition(async () => {
      const r = await addLegacyProcesses(org, text);
      setBusy(false);
      if (r.error) return void toast.error(r.error);
      toast.success(r.added === 1 ? "Proceso agregado." : `${r.added} procesos agregados.`);
      setText("");
    });
  }

  function remove(id: string) {
    startTransition(async () => {
      const r = await deleteLegacyProcess(org, id);
      if (r.error) return void toast.error(r.error);
      toast.success("Proceso eliminado.");
    });
  }

  return (
    <>
      {canEdit && (
        <PageSection label="Subir nombres" className="p-0">
          <div className="flex flex-col gap-3 p-6">
            <label htmlFor="legacy-names" className="text-sm text-muted-foreground">
              Procesos anteriores al sistema, uno por línea. Sirven para clasificar los movimientos del banco de esa época; no crean procesos ni cambian saldos.
            </label>
            <textarea id="legacy-names" rows={6} value={text} onChange={(e) => setText(e.target.value)} className="w-full rounded-md border border-input bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40" placeholder={"Mantenimiento vehículos 2025\nAdquisición de repuestos Puyo"} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="text-sm text-muted-foreground">
                O carga un Excel o CSV (primera columna):{" "}
                <input type="file" accept=".xlsx,.csv,.txt" className="text-sm" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void load(f); }} />
              </label>
              <Button type="button" variant="brand" disabled={busy || fresh === 0} onClick={add}>
                {busy ? "Guardando…" : fresh === 0 ? "Agregar" : `Agregar ${fresh}`}
              </Button>
            </div>
          </div>
        </PageSection>
      )}
      <PageSection label={`${rows.length} ${rows.length === 1 ? "proceso anterior" : "procesos anteriores"}`} className="p-0">
        {rows.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground">Todavía no hay procesos anteriores.</p>
        ) : (
          <>
            <div className="border-b p-4"><Input type="search" aria-label="Buscar proceso anterior" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" /></div>
            <ul className="divide-y">
              {shown.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-6 py-2 text-sm">
                  <span className="min-w-0 truncate">{r.name}</span>
                  {canEdit && <Button type="button" size="sm" variant="ghost" aria-label={`Eliminar ${r.name}`} onClick={() => remove(r.id)}>Eliminar</Button>}
                </li>
              ))}
              {shown.length === 0 && <li className="px-6 py-4 text-sm text-muted-foreground">Ninguno coincide con la búsqueda.</li>}
            </ul>
          </>
        )}
      </PageSection>
    </>
  );
}
