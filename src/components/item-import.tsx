"use client";

import { useMemo, useRef, useState } from "react";
import { matchesSearch } from "@/lib/search";
import { useRouter } from "next/navigation";
import { FileUploadIcon } from "@hugeicons/core-free-icons";
import { HeaderAction } from "@/components/header-action";
import { CHIP } from "@/components/filter-chip";
import { SearchInput } from "@/components/search-input";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { importItems, matchItems, type ImportOutcome } from "@/lib/item-import-actions";
import {
  MATCH_LABEL, MAX_IMPORT_ROWS, TARGETS, TARGET_BY_KEY, TEMPLATE,
  buildRows, columnLetter, findRepeats, guessHeaderRow, guessMapping, headersOf, normalizeGrid, payloadOf, resultCsv,
  type Existing, type Grid, type Mapping, type RowAction, type Target,
} from "@/lib/item-import";
import { splitCsv } from "@/lib/item-csv";
import { readSheet } from "@/lib/sheet-actions";
import { formatCents } from "@/lib/money";
import { cn } from "@/lib/utils";

type Step = "file" | "columns" | "review" | "done";
type Filter = "all" | "create" | "existing" | "repeat" | "error" | "skip";
type ExistingMode = "skip" | "fill" | "replace";

const STEPS: { key: Exclude<Step, "done">; label: string }[] = [
  { key: "file", label: "Archivo" },
  { key: "columns", label: "Columnas" },
  { key: "review", label: "Revisión" },
];
const ACTION_LABEL: Record<RowAction, string> = { create: "Crear", fill: "Completar vacíos", replace: "Reemplazar datos", skip: "Omitir" };
const EXISTING_HELP: Record<ExistingMode, string> = {
  skip: "No se tocan: quedan como están en la bodega.",
  fill: "Se completan solo los datos que el item tiene vacíos.",
  replace: "Se ponen los datos del archivo; lo que la fila no trae no se borra.",
};
const PAGE = 150;

// Lee el CSV como UTF-8 y, si trae caracteres rotos (archivos de Excel viejo en Windows), como Windows-1252.
async function readCsv(file: File): Promise<Grid> {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder("utf-8").decode(buf);
  if (text.includes("�")) text = new TextDecoder("windows-1252").decode(buf);
  return splitCsv(text);
}

// Importar items a la bodega desde CSV o Excel, en cuatro pasos:
//  1. Archivo: se elige y se marca la fila de encabezados (lo de arriba se omite).
//  2. Columnas: cada columna del archivo se concilia con un campo del item, o se omite.
//  3. Revisión: cada fila con su estado (nueva, ya existe, repetida en el archivo, con problema) y qué hacer con ella.
//  4. Resultado: creados, actualizados, omitidos y con problema, con un reporte para descargar.
export function ItemImport({ org }: { org: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("file");
  const [fileName, setFileName] = useState("");
  const [reading, setReading] = useState(false);
  const [grid, setGrid] = useState<Grid>([]);
  const [headerRow, setHeaderRow] = useState<number | null>(0);
  const [mapping, setMapping] = useState<Mapping>([]);
  const [error, setError] = useState("");
  // Revisión.
  const [matches, setMatches] = useState<Record<number, Existing>>({});
  const [matching, setMatching] = useState(false);
  const [existingMode, setExistingMode] = useState<ExistingMode>("skip");
  const [addToStocked, setAddToStocked] = useState(false);
  const [overrides, setOverrides] = useState<Record<number, RowAction>>({});
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  // Resultado.
  const [saving, setSaving] = useState(false);
  const [outcomes, setOutcomes] = useState<ImportOutcome[]>([]);
  const [cutError, setCutError] = useState("");

  function reset() {
    setStep("file"); setFileName(""); setReading(false); setGrid([]); setHeaderRow(0); setMapping([]); setError("");
    setMatches({}); setMatching(false); setAddToStocked(false); setExistingMode("skip"); setOverrides({}); setFilter("all"); setQuery(""); setLimit(PAGE);
    setSaving(false); setOutcomes([]); setCutError("");
    if (input.current) input.current.value = "";
  }

  async function pick(file: File) {
    reset();
    setFileName(file.name);
    setReading(true);
    try {
      let table: Grid;
      if (/\.xlsx$/i.test(file.name)) {
        const fd = new FormData();
        fd.set("file", file);
        const res = await readSheet(fd);
        if (!res.rows) throw new Error(res.error ?? "No se pudo leer el archivo.");
        table = res.rows;
      } else if (/\.(csv|txt)$/i.test(file.name)) {
        table = await readCsv(file);
      } else {
        throw new Error(/\.xls$/i.test(file.name) ? "El formato .xls (Excel antiguo) no se puede leer: guárdalo como .xlsx o .csv." : "Elige un archivo .xlsx o .csv.");
      }
      const g = normalizeGrid(table);
      if (g.length === 0) throw new Error("El archivo no tiene filas.");
      if (g.length - 1 > MAX_IMPORT_ROWS) throw new Error(`El archivo tiene ${g.length - 1} filas: el máximo es ${MAX_IMPORT_ROWS} por importación. Divídelo en partes.`);
      const h = guessHeaderRow(g);
      setGrid(g);
      setHeaderRow(h);
      setMapping(guessMapping(g[h]));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo leer el archivo.");
    } finally {
      setReading(false);
    }
  }

  function chooseHeader(next: number | null) {
    setHeaderRow(next);
    setMapping(next === null ? (grid[0] ?? []).map(() => null) : guessMapping(grid[next]));
  }

  function template() {
    const url = URL.createObjectURL(new Blob(["﻿" + TEMPLATE], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "plantilla-items.csv" });
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---------------------------------------------------------------- Columnas
  const headers = useMemo(() => headersOf(grid, headerRow), [grid, headerRow]);
  const dataStart = headerRow === null ? 0 : headerRow + 1;
  const samples = (c: number) => {
    const out: string[] = [];
    for (let r = dataStart; r < grid.length && out.length < 3; r++) if (grid[r][c]) out.push(grid[r][c]);
    return out;
  };
  const usedBy = (t: Target) => mapping.filter((m) => m === t).length;
  const dupTargets = TARGETS.filter((t) => usedBy(t.key) > 1);
  const nameMapped = mapping.includes("name");
  const mappedCount = mapping.filter(Boolean).length;

  function setColumn(i: number, t: Target | null) {
    setMapping((cur) => cur.map((m, j) => (j === i ? t : m)));
  }

  async function toReview() {
    setStep("review");
    setOverrides({});
    setFilter("all");
    setQuery("");
    setLimit(PAGE);
    setMatching(true);
    setError("");
    const built = buildRows(grid, headerRow, mapping);
    const keys = built.flatMap((r, i) => (r.error ? [] : [{ i, sku: r.sku, internal_code: r.internalCode, barcode: r.barcode, parts: r.parts, name: r.name }]));
    const res = await matchItems(org, keys);
    setMatching(false);
    if (res.error) setError(res.error);
    setMatches(res.matches ?? {});
  }

  // ---------------------------------------------------------------- Revisión
  const rows = useMemo(() => (step === "review" || step === "done" ? buildRows(grid, headerRow, mapping) : []), [step, grid, headerRow, mapping]);
  const repeats = useMemo(() => findRepeats(rows), [rows]);

  // Acción de cada fila: con problema, nunca se importa; si la persona eligió algo, eso; repetida en el archivo, se omite; ya
  // existe, lo elegido para las existentes; si no, se crea.
  const actionOf = (i: number): RowAction => {
    if (rows[i].error) return "skip";
    if (overrides[i]) return overrides[i];
    if (repeats[i] !== null) return "skip";
    if (matches[i]) return existingMode;
    return "create";
  };
  const optionsOf = (i: number): RowAction[] => {
    if (rows[i].error) return [];
    const m = matches[i];
    // Un mismo nombre o n.º de parte no garantiza que sea el mismo item: también se puede crear aparte.
    if (m) return m.by === "name" || m.by === "part" ? ["skip", "fill", "replace", "create"] : ["skip", "fill", "replace"];
    return ["create", "skip"];
  };
  const kindOf = (i: number): Exclude<Filter, "all" | "skip"> =>
    rows[i].error ? "error" : repeats[i] !== null ? "repeat" : matches[i] ? "existing" : "create";

  const actions = rows.map((_, i) => actionOf(i));
  const counts: Record<Filter, number> = { all: rows.length, create: 0, existing: 0, repeat: 0, error: 0, skip: 0 };
  rows.forEach((_, i) => {
    counts[kindOf(i)]++;
    if (actions[i] === "skip") counts.skip++;
  });
  // Filas con cantidad en el archivo cuyo item ya existe: con inventario no se les suma (se avisa); sin él, solo se carga si se actualiza.
  const stockKept = rows.flatMap((r, i) => (r.quantity !== null && !r.error && matches[i]?.hasStock && !addToStocked && actions[i] !== "skip" && actions[i] !== "create" ? [i] : []));
  const stockedWithQty = rows.filter((r, i) => r.quantity !== null && !r.error && matches[i]?.hasStock && actions[i] !== "skip" && actions[i] !== "create").length;
  const stockLost = rows.flatMap((r, i) => (r.quantity !== null && !r.error && matches[i] && !matches[i].hasStock && actions[i] === "skip" && repeats[i] === null ? [i] : []));
  const toCreate = actions.filter((a) => a === "create").length;
  const toUpdate = actions.filter((a) => a === "fill" || a === "replace").length;

  const visible = rows.flatMap((r, i) => {
    if (filter === "skip" ? actions[i] !== "skip" : filter !== "all" && kindOf(i) !== filter) return [];
    if (!matchesSearch([r.line, r.name, r.sku, r.internalCode, r.barcode, ...r.parts], query)) return [];
    return [i];
  });
  const choosable = visible.filter((i) => !rows[i].error);
  const allIn = choosable.length > 0 && choosable.every((i) => actions[i] !== "skip");

  // Incluir una fila: su acción por defecto si no es «omitir»; si lo es, la primera que la importa.
  const includeAction = (i: number): RowAction => {
    const opts = optionsOf(i).filter((a) => a !== "skip");
    if (matches[i]) return existingMode !== "skip" ? existingMode : "fill";
    return opts[0] ?? "create";
  };
  function setIncluded(ids: number[], on: boolean) {
    setOverrides((cur) => {
      const next = { ...cur };
      for (const i of ids) next[i] = on ? includeAction(i) : "skip";
      return next;
    });
  }

  async function run() {
    const payload = rows.flatMap((r, i) => {
      const a = actions[i];
      return a === "skip" ? [] : [{ ...payloadOf(i, r, a, matches[i]?.id ?? null), stock_add_existing: addToStocked, stock_note: `Importación: ${fileName}` }];
    });
    if (!payload.length || saving) return;
    setSaving(true);
    setError("");
    const res = await importItems(org, payload);
    setSaving(false);
    setOutcomes(res.outcomes);
    setCutError(res.error ?? "");
    setStep("done");
    if (res.outcomes.some((o) => o.status !== "error")) router.refresh();
  }

  // ---------------------------------------------------------------- Resultado
  const outcomeOf = new Map(outcomes.map((o) => [o.i, o]));
  const created = outcomes.filter((o) => o.status === "created").length;
  const updated = outcomes.filter((o) => o.status === "updated").length;
  const failed = outcomes.filter((o) => o.status === "error");
  const warned = outcomes.filter((o) => o.status !== "error" && o.warning);
  const sentCount = actions.filter((a) => a !== "skip").length;
  const notReached = Math.max(0, sentCount - outcomes.length);

  function report() {
    const lines = rows.map((r, i) => {
      const o = outcomeOf.get(i);
      const a = actions[i];
      const result = o ? (o.status === "created" ? "Creado" : o.status === "updated" ? "Actualizado" : "Con problema") : a === "skip" ? "Omitido" : "No se procesó";
      const detail = o?.error ?? o?.warning ?? (a === "skip" ? (r.error ?? (repeats[i] !== null ? `Repetido de la fila ${rows[repeats[i]!].line}` : matches[i] ? `Ya existe (${MATCH_LABEL[matches[i].by]}): ${matches[i].name}` : "Omitido a mano")) : cutError);
      return { line: r.line, name: r.name, sku: r.sku, result, detail };
    });
    const url = URL.createObjectURL(new Blob(["﻿" + resultCsv(lines)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `importacion-items-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---------------------------------------------------------------- Pantalla
  const stepIndex = STEPS.findIndex((s) => s.key === step);
  const FILTERS: { key: Filter; label: string; dot?: string }[] = [
    { key: "all", label: "Todas" },
    { key: "create", label: "Nuevas", dot: "bg-state-delivered" },
    { key: "existing", label: "Ya existen", dot: "bg-state-quoted" },
    { key: "repeat", label: "Repetidas en el archivo", dot: "bg-state-partial" },
    { key: "error", label: "Con problema", dot: "bg-destructive" },
    { key: "skip", label: "Se omiten" },
  ];

  return (
    <>
      {/* En el encabezado, a la izquierda de «Nuevo item». */}
      <HeaderAction icon={FileUploadIcon} label="Importar" title="Importar items desde Excel o CSV" onClick={() => setOpen(true)} secondary />
      <Sheet open={open} onOpenChange={(next, details) => {
        if (next) return setOpen(true);
        if (details.reason === "outside-press" || saving) return details.cancel();
        setOpen(false); reset();
      }}>
        <SheetContent side="bottom" className="data-[side=bottom]:h-svh data-[side=bottom]:border-t-0 gap-0">
          <SheetHeader className="flex-row flex-wrap items-center justify-between gap-3 border-b">
            <SheetTitle>Importar items a la bodega</SheetTitle>
            <SheetDescription className="sr-only">Elige un archivo, concilia sus columnas con los campos del item, revisa cada fila e impórtalas.</SheetDescription>
            {step !== "done" && (
              <ol aria-label="Pasos" className="mr-8 flex items-center gap-1 text-xs">
                {STEPS.map((s, i) => (
                  <li key={s.key} aria-current={s.key === step ? "step" : undefined} className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1", s.key === step ? "bg-foreground text-background font-semibold" : i < stepIndex ? "text-foreground" : "text-muted-foreground")}>
                    <span className="num">{i + 1}</span>{s.label}
                  </li>
                ))}
              </ol>
            )}
          </SheetHeader>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {/* ------------------------------------------------ 1. Archivo */}
            {step === "file" && (
              <div className="flex flex-col gap-5 p-6">
                <div className="flex flex-col gap-2">
                  <p className="max-w-2xl text-sm text-muted-foreground">
                    Sube un Excel (.xlsx) o un CSV con una fila por item. Puede venir de otro sistema: en el siguiente paso eliges qué
                    columna va a cada campo. Hasta {MAX_IMPORT_ROWS.toLocaleString("es-EC")} filas por vez.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" disabled={reading} onClick={() => input.current?.click()}>{reading ? "Leyendo…" : fileName ? "Elegir otro archivo" : "Elegir archivo"}</Button>
                    <Button type="button" variant="ghost" onClick={template}>Descargar plantilla</Button>
                    {fileName && <span className="font-mono text-xs text-muted-foreground">{fileName}</span>}
                    <input ref={input} type="file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Archivo a importar" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); }} />
                  </div>
                  {error && <FieldError>{error}</FieldError>}
                </div>

                {grid.length > 0 && (
                  <section className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold">¿En qué fila están los encabezados?</h3>
                        <p className="text-xs text-muted-foreground">Toca la fila con los nombres de las columnas. Las filas de arriba (títulos, logos, fechas) se omiten.</p>
                      </div>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" className="size-4" checked={headerRow === null} onChange={(e) => chooseHeader(e.target.checked ? null : guessHeaderRow(grid))} />
                        El archivo no tiene encabezados
                      </label>
                    </div>
                    <div className="overflow-x-auto rounded-lg border">
                      <table className="w-full text-xs">
                        <tbody>
                          {grid.slice(0, 12).map((r, ri) => {
                            const isHead = headerRow === ri;
                            const above = headerRow !== null && ri < headerRow;
                            return (
                              <tr
                                key={ri}
                                onClick={() => chooseHeader(ri)}
                                className={cn("cursor-pointer border-b last:border-b-0 hover:bg-accent/60", isHead && "bg-foreground/[0.06] font-semibold", above && "text-muted-foreground line-through decoration-muted-foreground/40")}
                              >
                                <td className="w-24 px-3 py-1.5 whitespace-nowrap">
                                  <label className="flex items-center gap-2">
                                    <input type="radio" name="header-row" className="size-3.5" checked={isHead} onChange={() => chooseHeader(ri)} aria-label={`Encabezados en la fila ${ri + 1}`} />
                                    <span className="num text-muted-foreground">{ri + 1}</span>
                                  </label>
                                </td>
                                {r.map((c, ci) => <td key={ci} className="max-w-56 truncate px-2 py-1.5" title={c}>{c}</td>)}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {grid.length - dataStart} {grid.length - dataStart === 1 ? "fila de datos" : "filas de datos"}{grid.length > 12 ? ` · se muestran las 12 primeras filas del archivo` : ""}.
                    </p>
                  </section>
                )}
              </div>
            )}

            {/* ------------------------------------------------ 2. Columnas */}
            {step === "columns" && (
              <div className="flex flex-col gap-4 p-6">
                <p className="max-w-2xl text-sm text-muted-foreground">
                  Elige a qué campo del item va cada columna del archivo. Las que reconocimos ya vienen elegidas; las demás quedan en
                  «Omitir». El nombre es obligatorio.
                </p>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted text-left text-xs">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Columna del archivo</th>
                        <th className="px-3 py-2 font-semibold">Ejemplos</th>
                        <th className="w-72 px-3 py-2 font-semibold">Va al campo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {headers.map((h, i) => {
                        const t = mapping[i] ?? null;
                        const clash = t !== null && usedBy(t) > 1;
                        const ex = samples(i);
                        return (
                          <tr key={i} className={cn("border-b last:border-b-0 align-top", !t && "text-muted-foreground")}>
                            <td className="px-3 py-2">
                              <span className="num mr-2 text-xs text-muted-foreground">{columnLetter(i)}</span>
                              <span className={cn(t && "font-medium text-foreground")}>{h}</span>
                            </td>
                            <td className="max-w-md px-3 py-2 text-xs">
                              {ex.length ? ex.map((e, k) => <span key={k} className="block truncate" title={e}>{e}</span>) : <span className="italic">Vacía</span>}
                            </td>
                            <td className="px-3 py-2">
                              <NativeSelect className="w-full" aria-label={`Campo para la columna ${h}`} aria-invalid={clash || undefined} value={t ?? ""} onChange={(e) => setColumn(i, (e.target.value || null) as Target | null)}>
                                <option value="">— Omitir esta columna —</option>
                                {TARGETS.map((x) => (
                                  <option key={x.key} value={x.key}>{x.label}{x.required ? " (obligatorio)" : ""}{x.hint ? ` · ${x.hint}` : ""}</option>
                                ))}
                              </NativeSelect>
                              {clash && <p className="pt-1 text-xs text-destructive">Otra columna ya va a «{TARGET_BY_KEY[t].label}».</p>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted-foreground">
                  {mappedCount} de {headers.length} columnas se cargan.{" "}
                  {!nameMapped && <span className="text-destructive">Falta elegir la columna del nombre.</span>}
                </p>
              </div>
            )}

            {/* ------------------------------------------------ 3. Revisión */}
            {step === "review" && (
              <div className="flex flex-col">
                <div className="flex flex-col gap-3 border-b p-4">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <label className="flex items-center gap-2 text-sm">
                      <span className="font-medium">Si el item ya existe en la bodega:</span>
                      <NativeSelect value={existingMode} onChange={(e) => setExistingMode(e.target.value as ExistingMode)} aria-label="Qué hacer con los items que ya existen">
                        <option value="skip">Omitir</option>
                        <option value="fill">Completar datos vacíos</option>
                        <option value="replace">Reemplazar con el archivo</option>
                      </NativeSelect>
                    </label>
                    <span className="text-xs text-muted-foreground">{EXISTING_HELP[existingMode]} Las repetidas en el archivo se omiten (queda la primera).</span>
                  </div>
                  <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none]" role="group" aria-label="Filtrar filas">
                    {FILTERS.map((f) => (
                      <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => { setFilter(f.key); setLimit(PAGE); }} className={cn(CHIP(filter === f.key), counts[f.key] === 0 && filter !== f.key && "opacity-60")}>
                        {f.dot && <span aria-hidden className={cn("size-2 rounded-full", f.dot)} />}
                        {f.label}
                        <span className="num text-xs opacity-70">{counts[f.key]}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex h-12 items-stretch border-b bg-popover">
                  <SearchInput label="Buscar en el archivo" placeholder="Buscar por fila, nombre, SKU o código" value={query} onChange={(v) => { setQuery(v); setLimit(PAGE); }} />
                </div>
                {!matching && stockedWithQty > 0 && (
                  <label className="m-4 flex max-w-3xl items-start gap-2 rounded-lg border p-3 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4" checked={addToStocked} onChange={(e) => setAddToStocked(e.target.checked)} />
                    <span>
                      <strong>Sumar la cantidad como lote nuevo</strong> en los {stockedWithQty} items que ya tienen inventario (se guarda con su propio costo y la nota «Importación: {fileName}»).
                      <span className="block text-xs text-muted-foreground">Si importas este mismo archivo otra vez, no se vuelve a sumar a un item que ya recibió ese lote.</span>
                    </span>
                  </label>
                )}
                {!matching && (stockKept.length > 0 || stockLost.length > 0) && (
                  <div role="status" className="m-4 flex flex-col gap-1 rounded-lg border border-state-partial/40 bg-state-partial/5 p-3 text-sm">
                    {stockKept.length > 0 && <p><strong>{stockKept.length}</strong> {stockKept.length === 1 ? "fila trae" : "filas traen"} cantidad pero el item ya tiene inventario: <strong>no se sumará</strong> (se guardan solo sus otros datos).</p>}
                    {stockLost.length > 0 && <p><strong>{stockLost.length}</strong> {stockLost.length === 1 ? "item existe" : "items existen"} sin inventario y {stockLost.length === 1 ? "está" : "están"} en «Omitir»: su cantidad <strong>no se cargará</strong>. Cámbialos a «Completar vacíos» si quieres cargarla.</p>}
                  </div>
                )}
                {error && <div className="p-4"><FieldError>{error} Puedes importar igual: lo que ya exista y choque por SKU aparecerá como problema.</FieldError></div>}
                {matching ? (
                  <p role="status" className="p-6 text-sm text-muted-foreground">Revisando qué items ya están en la bodega…</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 z-10 bg-muted text-left text-xs">
                        <tr>
                          <th className="w-10 px-3 py-2">
                            <input type="checkbox" className="size-4 align-middle" checked={allIn} disabled={choosable.length === 0} onChange={() => setIncluded(choosable, !allIn)} aria-label="Incluir u omitir todas las filas que se ven" />
                          </th>
                          <th className="px-2 py-2 font-semibold">Fila</th>
                          <th className="px-2 py-2 font-semibold">Nombre</th>
                          <th className="px-2 py-2 font-semibold">SKU / códigos</th>
                          <th className="px-2 py-2 font-semibold">Otros datos</th>
                          <th className="px-2 py-2 font-semibold">Estado</th>
                          <th className="w-52 px-3 py-2 font-semibold">Acción</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visible.length === 0 && (
                          <tr><td colSpan={7} className="p-10 text-center text-sm text-muted-foreground">Ninguna fila con este filtro.</td></tr>
                        )}
                        {visible.slice(0, limit).map((i) => {
                          const r = rows[i];
                          const a = actions[i];
                          const m = matches[i];
                          const rep = repeats[i];
                          const opts = optionsOf(i);
                          const codes = [r.sku && `SKU ${r.sku}`, r.internalCode && `Cód. ${r.internalCode}`, r.barcode && `Barras ${r.barcode}`, ...r.parts.map((p) => `N.º ${p}`)].filter(Boolean) as string[];
                          const extra = [r.unit, r.line_, r.category, r.retailCents !== null ? formatCents(r.retailCents) : "", r.quantity !== null ? `${r.quantity} u.` : "", r.costCents !== null ? `Costo ${formatCents(r.costCents)}` : "", r.margin !== null ? `${r.margin} %` : ""].filter(Boolean);
                          return (
                            <tr key={i} className={cn("border-b align-top", a === "skip" && "text-muted-foreground", r.error && "bg-destructive/5")}>
                              <td className="px-3 py-2">
                                <input type="checkbox" className="size-4 align-middle" checked={a !== "skip"} disabled={!!r.error} onChange={(e) => setIncluded([i], e.target.checked)} aria-label={`Incluir la fila ${r.line}`} />
                              </td>
                              <td className="num px-2 py-2 text-muted-foreground">{r.line}</td>
                              <td className="max-w-80 px-2 py-2">
                                <span className={cn("block", a === "skip" && "line-through decoration-muted-foreground/40")}>{r.name || <em>Sin nombre</em>}</span>
                                {r.tdrName && <span className="block text-xs text-muted-foreground">TDR: {r.tdrName}</span>}
                              </td>
                              <td className="px-2 py-2 font-mono text-xs">{codes.length ? codes.map((c) => <span key={c} className="block">{c}</span>) : <span className="text-muted-foreground">—</span>}</td>
                              <td className="px-2 py-2 text-xs text-muted-foreground">{extra.join(" · ") || "—"}</td>
                              <td className="px-2 py-2 text-xs">
                                {r.error ? <span className="text-destructive">{r.error}</span>
                                  : rep !== null ? <span className="text-state-partial">Repetida de la fila {rows[rep].line}</span>
                                  : m ? <span><span className="text-state-quoted">Ya existe</span> <span className="text-muted-foreground">({MATCH_LABEL[m.by]}): {m.name}{m.sku ? ` · ${m.sku}` : ""}</span>{r.quantity !== null && <span className={cn("block", m.hasStock ? "text-state-partial" : "text-muted-foreground")}>{m.hasStock ? (addToStocked && a !== "skip" && a !== "create" ? "Ya tiene inventario: se suma como lote nuevo" : "Ya tiene inventario: no se suma la cantidad") : "Sin inventario: se carga la cantidad si se actualiza"}</span>}</span>
                                  : <span className="text-state-delivered">Nueva</span>}
                              </td>
                              <td className="px-3 py-2">
                                {opts.length > 0 ? (
                                  <NativeSelect className="w-full" size="sm" value={a} onChange={(e) => setOverrides((cur) => ({ ...cur, [i]: e.target.value as RowAction }))} aria-label={`Acción para la fila ${r.line}`}>
                                    {opts.map((o) => <option key={o} value={o}>{ACTION_LABEL[o]}</option>)}
                                  </NativeSelect>
                                ) : <span className="text-xs text-muted-foreground">No se importa</span>}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {visible.length > limit && (
                      <div className="flex justify-center p-4">
                        <Button type="button" variant="outline" onClick={() => setLimit((l) => l + PAGE)}>Mostrar {Math.min(PAGE, visible.length - limit)} filas más ({visible.length - limit} sin mostrar)</Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* ------------------------------------------------ 4. Resultado */}
            {step === "done" && (
              <div className="flex flex-col gap-5 p-6">
                <div role="status" className="grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: "Creados", value: created },
                    { label: "Actualizados", value: updated },
                    { label: "Omitidos", value: counts.skip },
                    { label: "Con problema", value: failed.length + notReached, bad: failed.length + notReached > 0 },
                  ].map((s) => (
                    <div key={s.label} className="rounded-lg border p-4">
                      <p className="text-xs text-muted-foreground">{s.label}</p>
                      <p className={cn("num pt-1 text-2xl font-semibold", s.bad && "text-destructive")}>{s.value}</p>
                    </div>
                  ))}
                </div>
                {cutError && <FieldError>{cutError}{notReached ? ` Quedaron ${notReached} filas sin procesar.` : ""}</FieldError>}
                {warned.length > 0 && (
                  <section className="flex max-w-3xl flex-col gap-2">
                    <h3 className="text-sm font-semibold">Guardados con aviso</h3>
                    <ul className="divide-y rounded-lg border text-sm">
                      {warned.slice(0, 50).map((o) => (
                        <li key={o.i} className="flex gap-3 px-3 py-2">
                          <span className="num w-14 shrink-0 text-muted-foreground">Fila {rows[o.i]?.line}</span>
                          <span className="min-w-0 flex-1 truncate">{rows[o.i]?.name}</span>
                          <span className="shrink-0 text-state-partial">{o.warning}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {failed.length > 0 && (
                  <section className="flex max-w-3xl flex-col gap-2">
                    <h3 className="text-sm font-semibold">Filas que no se guardaron</h3>
                    <ul className="divide-y rounded-lg border text-sm">
                      {failed.slice(0, 50).map((o) => (
                        <li key={o.i} className="flex gap-3 px-3 py-2">
                          <span className="num w-14 shrink-0 text-muted-foreground">Fila {rows[o.i]?.line}</span>
                          <span className="min-w-0 flex-1 truncate">{rows[o.i]?.name}</span>
                          <span className="shrink-0 text-destructive">{o.error}</span>
                        </li>
                      ))}
                    </ul>
                    {failed.length > 50 && <p className="text-xs text-muted-foreground">Y {failed.length - 50} más: están en el reporte.</p>}
                  </section>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" onClick={report}>Descargar reporte</Button>
                  <Button type="button" variant="ghost" onClick={reset}>Importar otro archivo</Button>
                </div>
              </div>
            )}
          </div>

          {/* Pie: atrás / siguiente, con el resumen de lo que va a pasar. */}
          {step !== "done" ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t p-4">
              <p className="min-w-0 text-sm text-muted-foreground">
                {step === "file" && (grid.length ? `${grid.length - dataStart} filas de datos · ${headers.length} columnas` : "Sin archivo")}
                {step === "columns" && (dupTargets.length ? <span className="text-destructive">Hay campos elegidos en dos columnas: {dupTargets.map((t) => t.label).join(", ")}.</span> : `${mappedCount} columnas se cargan · ${headers.length - mappedCount} se omiten`)}
                {step === "review" && !matching && (
                  <>
                    <span className="font-medium text-foreground">{toCreate}</span> se crean · <span className="font-medium text-foreground">{toUpdate}</span> se actualizan · {counts.skip} se omiten
                  </>
                )}
              </p>
              <div className="flex gap-2">
                {step !== "file" && <Button type="button" variant="ghost" disabled={saving} onClick={() => setStep(step === "review" ? "columns" : "file")}>Atrás</Button>}
                {step === "file" && <Button type="button" disabled={grid.length - dataStart <= 0} onClick={() => setStep("columns")}>Continuar</Button>}
                {step === "columns" && <Button type="button" disabled={!nameMapped || dupTargets.length > 0} onClick={() => void toReview()}>Revisar filas</Button>}
                {step === "review" && (
                  <Button type="button" variant="brand" disabled={matching || saving || toCreate + toUpdate === 0} onClick={() => void run()}>
                    {saving ? "Importando…" : `Importar ${toCreate + toUpdate} ${toCreate + toUpdate === 1 ? "item" : "items"}`}
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex justify-end border-t p-4">
              <Button type="button" onClick={() => { setOpen(false); reset(); }}>Cerrar</Button>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
