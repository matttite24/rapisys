"use client";

import { startTransition, useMemo, useRef, useState } from "react";
import { Cancel01Icon, FileUploadIcon, ImageUploadIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { CELL_ROW } from "@/components/cell-header";
import { HeaderAction } from "@/components/header-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getStatementLedger, importStatement } from "@/lib/bank-actions";
import { ENTRY_TYPES, entryTypesFor, guessEntryType, isEntryType, type EntryType } from "@/lib/bank-entries";
import { matchLines, parseStatement, sameAccount, type LineMatch, type Statement } from "@/lib/bank-statement";
import { readStatementFile } from "@/lib/bank-statement-file";
import { formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import type { MovementKind } from "@/lib/banks";
import { cn } from "@/lib/utils";

type Step = "start" | "reading" | "review";
type Row = { line: Statement["lines"][number]; match: LineMatch | null; type: EntryType; asNew: boolean; skip: boolean };

// Botón «Importar» del encabezado y cajón para cargar el estado de cuenta del banco: lo que el sistema ya tiene se concilia solo y
// lo que falta se crea como movimiento (ya conciliado, porque sale del banco). Lo repetido se omite.
export function BankImport({ org, accountId, accountNumber }: { org: string; accountId: string; accountNumber: string }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("start");
  const [fileName, setFileName] = useState("");
  const [statement, setStatement] = useState<Statement>();
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const [otherAccountOk, setOtherAccountOk] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function reset() {
    setStep("start");
    setFileName("");
    setStatement(undefined);
    setRows([]);
    setError(undefined);
    setOtherAccountOk(false);
    setSaving(false);
  }

  async function start(file: File) {
    setError(undefined);
    setFileName(file.name);
    setStep("reading");
    try {
      const parsed = parseStatement(await readStatementFile(file));
      if (parsed.error) throw new Error(parsed.error);
      if (parsed.lines.length > 1000) throw new Error("El estado de cuenta trae más de 1.000 movimientos. Impórtalo por partes (por mes).");
      const ledger = await getStatementLedger(accountId, parsed.lines);
      if (!ledger.rows) throw new Error(ledger.error ?? "No se pudo comparar con los movimientos de la cuenta.");
      const matches = matchLines(parsed.lines, ledger.rows);
      setStatement(parsed);
      setRows(parsed.lines.map((line, i) => ({ line, match: matches[i], type: guessEntryType(line.description, line.direction), asNew: false, skip: false })));
      setStep("review");
    } catch (e) {
      console.error("Importar estado de cuenta", e);
      setError(e instanceof Error && e.message ? e.message : "No se pudo leer el archivo. Inténtalo de nuevo.");
      setStep("start");
    }
  }

  const patch = (i: number, change: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const isMatched = (r: Row) => r.match !== null && !r.asNew;
  const summary = useMemo(() => {
    const matched = rows.filter(isMatched);
    const fresh = rows.filter((r) => !isMatched(r) && !r.skip);
    return {
      matched: matched.length,
      toReconcile: matched.filter((r) => !r.match?.reconciled).length,
      fresh: fresh.length,
      freshIn: fresh.filter((r) => r.line.direction === "in").reduce((s, r) => s + r.line.amount_cents, 0),
      freshOut: fresh.filter((r) => r.line.direction === "out").reduce((s, r) => s + r.line.amount_cents, 0),
    };
  }, [rows]);

  const accountCheck = statement ? sameAccount(statement.account, accountNumber) : null;
  const blocked = accountCheck === false && !otherAccountOk;
  const nothingToDo = summary.fresh === 0 && summary.toReconcile === 0;

  function save() {
    if (saving || blocked || nothingToDo) return;
    setSaving(true);
    const entries = rows
      .filter((r) => !isMatched(r) && !r.skip)
      .map((r) => ({
        type: r.type,
        direction: r.line.direction,
        amount_cents: r.line.amount_cents,
        moved_on: r.line.date,
        concept: r.line.description,
        reference: r.line.doc,
      }));
    const reconcile = rows
      .filter((r) => isMatched(r) && !r.match?.reconciled)
      .map((r) => ({ kind: r.match!.kind as MovementKind, id: r.match!.id }));
    startTransition(async () => {
      const res = await importStatement(org, accountId, entries, reconcile);
      setSaving(false);
      if (res.error) return setError(res.error);
      toast.success(`Estado de cuenta importado: ${res.created ?? 0} movimientos nuevos y ${res.reconciled ?? 0} conciliados.`);
      setOpen(false);
      reset();
    });
  }

  return (
    <>
      <HeaderAction icon={FileUploadIcon} label="Importar" onClick={() => setOpen(true)} secondary />
      <Sheet
        open={open}
        onOpenChange={(next, details) => {
          if (next) return setOpen(true);
          // Con el archivo leído, un clic afuera no cierra: se pierde la revisión con demasiada facilidad.
          if (details.reason === "outside-press" && step === "review") return details.cancel();
          setOpen(false);
          reset();
        }}
      >
        <SheetContent showCloseButton={false} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-4xl">
          <SheetHeader className={cn(CELL_ROW, "flex-row justify-between gap-3 px-4 pr-4 shadow-bar")}>
            <SheetTitle className="caps-md min-w-0 truncate font-medium">Importar estado de cuenta</SheetTitle>
            <SheetClose render={<Button type="button" variant="ghost" size="icon" aria-label="Cerrar" />}>
              <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
            </SheetClose>
          </SheetHeader>
          <SheetDescription className="sr-only">
            Sube el estado de cuenta del banco. Lo que el sistema ya tiene se concilia y lo que falta se crea como movimiento.
          </SheetDescription>

          {step !== "review" && (
            <div className="min-h-0 flex-1 overflow-y-auto p-6">
              {step === "reading" ? (
                <p role="status" className="text-sm text-muted-foreground">Leyendo <span className="font-mono">{fileName}</span>…</p>
              ) : (
                <>
                  <p className="pb-4 text-sm text-muted-foreground">
                    Sube el estado de cuenta que descargas del banco (.xls, .xlsx o .csv). Se compara con los movimientos de esta cuenta: lo que el sistema
                    ya tiene se concilia solo y se omite; lo que falta se crea como movimiento. Si lo vuelves a subir, no se duplica nada.
                  </p>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragging(false);
                      const file = e.dataTransfer.files[0];
                      if (file) void start(file);
                    }}
                    className={cn("flex flex-col items-center gap-4 border border-dashed px-6 py-16 text-center", dragging ? "border-primary bg-primary/5" : "bg-muted/40")}
                  >
                    <HugeiconsIcon icon={ImageUploadIcon} className="size-10 text-muted-foreground" />
                    <p className="font-medium">Arrastra aquí el estado de cuenta</p>
                    <Button type="button" variant="outline" className="h-8" onClick={() => fileInput.current?.click()}>
                      Elegir archivo
                    </Button>
                    <input
                      ref={fileInput}
                      type="file"
                      accept=".xls,.xlsx,.csv,.html,.htm,text/csv"
                      aria-label="Elegir el estado de cuenta"
                      className="sr-only"
                      tabIndex={-1}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void start(file);
                      }}
                    />
                  </div>
                  {error && <div className="pt-4"><FieldError>{error}</FieldError></div>}
                </>
              )}
            </div>
          )}

          {step === "review" && statement && (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="flex flex-col gap-3 border-b p-4 text-sm">
                  <p>
                    <span className="font-mono">{fileName}</span> · cuenta <span className="font-mono">{statement.account || "—"}</span>
                    {statement.cutDate && <> · corte al {formatIso(statement.cutDate)}</>} · {rows.length} movimientos
                  </p>
                  {accountCheck === false && (
                    <div role="alert" className="flex flex-col gap-2 border border-destructive/40 bg-destructive/5 p-3 text-destructive">
                      <p>El archivo es de la cuenta {statement.account}, y esta cuenta termina en {accountNumber}. Verifica que subiste el estado correcto.</p>
                      <label className="flex items-center gap-2 text-foreground">
                        <input type="checkbox" checked={otherAccountOk} onChange={(e) => setOtherAccountOk(e.target.checked)} />
                        Es esta cuenta, importar de todos modos
                      </label>
                    </div>
                  )}
                  {statement.balanced === false && (
                    <p role="alert" className="border border-amber-500/40 bg-amber-500/10 p-3">
                      Los saldos del archivo no cuadran (saldo anterior {formatCents(statement.openingCents ?? 0)} + movimientos ≠ saldo actual {formatCents(statement.closingCents ?? 0)}).
                      Puede faltar alguna fila: revisa antes de importar.
                    </p>
                  )}
                  {statement.balanced === true && (
                    <p className="text-muted-foreground">
                      Los saldos cuadran: {formatCents(statement.openingCents ?? 0)} → {formatCents(statement.closingCents ?? 0)}.
                    </p>
                  )}
                  <dl className="flex flex-wrap gap-x-8 gap-y-2">
                    <div><dt className="caps text-muted-foreground">Ya están en el sistema</dt><dd className="num font-mono">{summary.matched} <span className="text-xs text-muted-foreground">({summary.toReconcile} por conciliar)</span></dd></div>
                    <div><dt className="caps text-muted-foreground">Nuevos</dt><dd className="num font-mono">{summary.fresh}</dd></div>
                    <div><dt className="caps text-muted-foreground">Entra (nuevos)</dt><dd className="num font-mono">{formatCents(summary.freshIn)}</dd></div>
                    <div><dt className="caps text-muted-foreground">Sale (nuevos)</dt><dd className="num font-mono">{formatCents(summary.freshOut)}</dd></div>
                  </dl>
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-surface-strong/60 text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Fecha</th>
                      <th className="px-2 py-2 font-medium">Descripción</th>
                      <th className="px-2 py-2 font-medium">Qué se hace</th>
                      <th className="px-4 py-2 text-right font-medium">Monto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.line.index} className={cn("border-b align-top", (isMatched(r) || r.skip) && "bg-muted/30 text-muted-foreground")}>
                        <td className="num whitespace-nowrap px-4 py-2">{formatIso(r.line.date)}</td>
                        <td className="min-w-48 px-2 py-2">
                          {r.line.description || "—"}
                          {r.line.doc && <p className="font-mono text-xs text-muted-foreground">Doc. {r.line.doc}</p>}
                        </td>
                        <td className="min-w-56 px-2 py-2">
                          {isMatched(r) ? (
                            <div className="flex flex-col items-start gap-1">
                              <Badge variant="stock">{r.match!.reconciled ? "Ya conciliado" : "Ya está: se concilia"}</Badge>
                              <span className="max-w-64 truncate text-xs" title={r.match!.concept}>{r.match!.concept} · {formatIso(r.match!.on_date)}</span>
                              <button type="button" className="text-xs underline underline-offset-4" onClick={() => patch(i, { asNew: true })}>No es el mismo, crear nuevo</button>
                            </div>
                          ) : (
                            <div className="flex flex-col items-start gap-1">
                              <NativeSelect
                                aria-label={`Tipo de la fila ${r.line.index}`}
                                className="w-full"
                                value={r.type}
                                disabled={r.skip}
                                onChange={(e) => isEntryType(e.target.value) && patch(i, { type: e.target.value })}
                              >
                                {entryTypesFor(r.line.direction).map((k) => <option key={k} value={k}>{ENTRY_TYPES[k].label}</option>)}
                              </NativeSelect>
                              <div className="flex gap-3 text-xs">
                                <button type="button" className="underline underline-offset-4" onClick={() => patch(i, { skip: !r.skip })}>{r.skip ? "Incluir" : "Omitir"}</button>
                                {r.match && <button type="button" className="underline underline-offset-4" onClick={() => patch(i, { asNew: false, skip: false })}>Usar el del sistema</button>}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className={cn("num whitespace-nowrap px-4 py-2 text-right", r.skip && "line-through")}>
                          {r.line.direction === "out" ? "−" : "+"}{formatCents(r.line.amount_cents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {error && <div className="px-6 pt-3"><FieldError>{error}</FieldError></div>}
              <div className="flex h-(--footer-height) shrink-0 items-center justify-between gap-2 border-t bg-background px-6">
                <Button type="button" variant="ghost" onClick={reset} disabled={saving}>Elegir otro archivo</Button>
                <Button type="button" variant="brand" onClick={save} disabled={saving || blocked || nothingToDo}>
                  {saving ? "Importando…" : nothingToDo ? "Nada que importar" : `Crear ${summary.fresh} y conciliar ${summary.toReconcile}`}
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
