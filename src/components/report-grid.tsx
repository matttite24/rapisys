"use client";

import { Fragment, useMemo, useState } from "react";
import { ArrowDown01Icon, ArrowRight01Icon, ArrowUp01Icon, Bookmark01Icon, Cancel01Icon, Download01Icon, FilterIcon, LayoutTable01Icon, Pdf01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
import { FolderTabs } from "@/components/folder-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useGridViews } from "@/components/use-grid-views";
import { applyView, EMPTY_VIEW, filterValue, gridOf, moveCol, needsValue, OP_LABEL, opsFor, orderedCols, type FilterOp, type GridCol, type GridFilter, type GridRow, type GridView } from "@/lib/grid-view";
import { downloadFile } from "@/lib/download-file";
import { isNumericCol, showCell } from "@/lib/report-cells";
import type { ReportDoc } from "@/lib/report-docs";
import type { TableSheet } from "@/lib/table-excel";
import { cn } from "@/lib/utils";

const STEP = 300;
// Vistas que ya vienen armadas con la plantilla.
type Preset = { name: string; view: GridView };
// Más columnas no se leen en una hoja A4 apaisada.
const PDF_COLS = 14;

// Un reporte en pantalla como vista de base de datos: una pestaña por hoja y, en cada una, columnas a elección, filtros, orden y grupos.
// `exportBase` es la dirección del reporte y `query` lo elegido en su panel (fechas, corte…): el archivo sale de los mismos datos.
export function ReportGrid({ doc, report, scope, exportBase, query, presets }: { doc: ReportDoc; report: string; scope: string; exportBase: string; query: string; presets?: Preset[] }) {
  const [active, setActive] = useState(doc.sheets[0]?.name ?? "");
  const sheet = doc.sheets.find((s) => s.name === active) ?? doc.sheets[0];
  return (
    <div className="flex h-full min-h-96 flex-col">
      <h1 className="sr-only">{doc.title}</h1>
      {doc.sheets.length > 1 && (
        <FolderTabs label="Hojas del reporte" tabs={doc.sheets.map((s) => ({ key: s.name, label: s.name, count: s.rows.length }))} activeKey={sheet.name} onSelect={setActive} />
      )}
      {doc.sheets.length > 1 && <WholeExport exportBase={exportBase} query={query} />}
      {doc.warning && <p role="status" className="border-b px-4 py-2 text-sm font-semibold text-destructive">{doc.warning}</p>}
      <p className="flex flex-wrap gap-x-5 gap-y-1 border-b px-4 py-2 text-xs text-muted-foreground">
        {doc.info.map(([k, v]) => <span key={k}>{k}: <span className="text-foreground">{v}</span></span>)}
      </p>
      {sheet && <SheetGrid key={sheet.name} sheet={sheet} report={report} scope={scope} exportBase={exportBase} query={query} presets={presets} />}
    </div>
  );
}

function SheetGrid({ sheet, report, scope, exportBase, query, presets = [] }: { sheet: TableSheet; report: string; scope: string; exportBase: string; query: string; presets?: Preset[] }) {
  const { view, setView, saved, save, remove } = useGridViews(report, sheet.name, scope);
  const { cols, rows } = useMemo(() => gridOf(sheet), [sheet]);
  const result = useMemo(() => applyView(cols, rows, view), [cols, rows, view]);
  const [limit, setLimit] = useState(STEP);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const patch = (p: Partial<GridView>) => setView({ ...view, ...p });
  const changed = JSON.stringify(view) !== JSON.stringify(EMPTY_VIEW);

  // Clic en un encabezado: ascendente, descendente y sin orden.
  const sortBy = (id: string) =>
    patch({ sort: view.sort?.col !== id ? { col: id, dir: "asc" } : view.sort.dir === "asc" ? { col: id, dir: "desc" } : null });
  const toggleGroup = (label: string) =>
    setClosed((cur) => {
      const next = new Set(cur);
      if (!next.delete(label)) next.add(label);
      return next;
    });
  const setFilter = (i: number, f: GridFilter) => patch({ filters: view.filters.map((x, k) => (k === i ? f : x)) });

  // Se pintan por tandas: un reporte puede traer miles de filas. Los totales cuentan siempre todas.
  const blocks = (result.groups ?? [{ label: "", rows: result.rows, totals: result.totals }]).reduce<{ left: number; list: { label: string; count: number; totals: Map<string, number>; rows: GridRow[] }[] }>(
    (acc, g) => {
      const open = result.groups && closed.has(g.label) ? [] : g.rows.slice(0, acc.left);
      return { left: acc.left - open.length, list: [...acc.list, { label: g.label, count: g.rows.length, totals: g.totals, rows: open }] };
    },
    { left: limit, list: [] },
  ).list;
  const openRows = result.groups ? result.groups.reduce((t, g) => t + (closed.has(g.label) ? 0 : g.rows.length), 0) : result.rows.length;
  const span = Math.max(1, result.cols.length);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <Input type="search" aria-label="Buscar en la tabla" placeholder="Buscar…" value={view.search} onChange={(e) => patch({ search: e.target.value })} className="w-full sm:w-56" />
        <Button type="button" variant="outline" onClick={() => patch({ filters: [...view.filters, { col: cols[0].id, op: opsFor(cols[0])[0], value: "" }] })}>
          <HugeiconsIcon icon={FilterIcon} aria-hidden /> Agregar filtro
        </Button>
        <ColumnsMenu cols={cols} view={view} setView={setView} />
        <NativeSelect aria-label="Agrupar por" value={view.group} onChange={(e) => { setClosed(new Set()); patch({ group: e.target.value }); }}>
          <option value="">Sin agrupar</option>
          {cols.map((c) => <option key={c.id} value={c.id}>Agrupar por {c.id}</option>)}
        </NativeSelect>
        <ViewsMenu saved={saved} onApply={(v) => { setClosed(new Set()); setView(v); }} onSave={save} onRemove={remove} />
        <ExportButtons sheet={sheet.name} view={view} columns={result.cols.length} exportBase={exportBase} query={query} />
        {changed && <Button type="button" variant="ghost" onClick={() => setView(EMPTY_VIEW)}>Restablecer</Button>}
        <span aria-live="polite" className="num ml-auto text-xs text-muted-foreground">
          {result.rows.length === rows.length ? `${rows.length} filas` : `${result.rows.length} de ${rows.length} filas`}
        </span>
      </div>

      {presets.length > 0 && (
        <div role="group" aria-label="Vistas listas" className="flex flex-wrap items-center gap-1.5 border-b px-4 py-2 text-xs text-muted-foreground">
          Vistas listas:
          {presets.map((p) => {
            const on = JSON.stringify(view) === JSON.stringify(p.view);
            return (
              <Button key={p.name} type="button" size="sm" variant={on ? "secondary" : "ghost"} aria-pressed={on} onClick={() => { setClosed(new Set()); setView(p.view); }}>
                {p.name}
              </Button>
            );
          })}
        </div>
      )}

      {view.filters.length > 0 && (
        <ul aria-label="Filtros" className="flex flex-wrap gap-2 border-b bg-muted/30 px-4 py-2">
          {view.filters.map((f, i) => (
            <FilterRow key={i} filter={f} cols={cols} rows={rows} onChange={(x) => setFilter(i, x)} onRemove={() => patch({ filters: view.filters.filter((_, k) => k !== i) })} />
          ))}
        </ul>
      )}

      <div tabIndex={0} role="region" aria-label={sheet.title} className="min-h-0 flex-1 overflow-auto focus-visible:outline-none">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 z-10 bg-surface-strong">
            <tr>
              {result.cols.map((c) => {
                const dir = view.sort?.col === c.id ? view.sort.dir : null;
                return (
                  <th key={c.id} scope="col" aria-sort={dir ? (dir === "asc" ? "ascending" : "descending") : "none"} className="border-r border-b p-0 text-xs font-medium text-muted-foreground last:border-r-0">
                    <button type="button" onClick={() => sortBy(c.id)} className={cn("flex min-h-10 w-full items-center gap-1 px-3 py-1.5 whitespace-nowrap hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none focus-visible:ring-inset", isNumericCol(c) && "justify-end")}>
                      {c.id}
                      {dir && <HugeiconsIcon icon={dir === "asc" ? ArrowUp01Icon : ArrowDown01Icon} className="size-3.5" aria-hidden />}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {result.rows.length === 0 || result.cols.length === 0 ? (
              <tr>
                <td colSpan={span} className="px-4 py-10 text-center text-muted-foreground">
                  {result.cols.length === 0 ? "Elige al menos una columna." : rows.length === 0 ? (sheet.empty ?? "Sin datos.") : "Ninguna fila cumple los filtros."}
                </td>
              </tr>
            ) : blocks.map((g) => (
              <Fragment key={g.label}>
                {result.groups && (
                  <tr className="bg-muted/60 font-medium">
                    {result.cols.map((c, i) => (
                      <td key={c.id} className={cn("border-b px-3 py-2 whitespace-nowrap", isNumericCol(c) && "num text-right")}>
                        {i === 0 && (
                          <button type="button" aria-expanded={!closed.has(g.label)} onClick={() => toggleGroup(g.label)} className="inline-flex items-center gap-1.5 text-left">
                            <HugeiconsIcon icon={closed.has(g.label) ? ArrowRight01Icon : ArrowDown01Icon} className="size-3.5" aria-hidden />
                            {g.label} <span className="num text-xs text-muted-foreground">({g.count})</span>
                          </button>
                        )}
                        {c.sum && <span className={i === 0 ? "ml-3" : undefined}>{showCell(g.totals.get(c.id) ?? null, c.fmt)}</span>}
                      </td>
                    ))}
                  </tr>
                )}
                {g.rows.map((r) => (
                  <tr key={r.index} className={cn("hover:bg-muted/40", r.muted && "text-muted-foreground italic")}>
                    {result.cols.map((c) => {
                      const text = showCell(r.cells[c.index], c.fmt);
                      return (
                        <td key={c.id} title={text.length > 40 ? text : undefined} className={cn("max-w-80 truncate border-r border-b px-3 py-2 last:border-r-0", isNumericCol(c) && "num text-right", c.fmt === "text" && "font-mono text-xs")}>
                          {text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
          {result.rows.length > 0 && result.cols.some((c) => c.sum) && (
            <tfoot className="sticky bottom-0 bg-surface-strong font-semibold">
              <tr>
                {result.cols.map((c, i) => (
                  <td key={c.id} className={cn("border-t px-3 py-2 whitespace-nowrap", isNumericCol(c) && "num text-right")}>
                    {c.sum ? showCell(result.totals.get(c.id) ?? null, c.fmt) : i === 0 ? "Total" : ""}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
        {openRows > limit && (
          <div className="p-4 text-center">
            <Button type="button" variant="outline" onClick={() => setLimit(limit + STEP)}>Mostrar más ({openRows - limit} filas)</Button>
          </div>
        )}
        {(sheet.notes ?? []).length > 0 && (
          <details className="border-t px-4 py-3 text-xs text-muted-foreground">
            <summary className="cursor-pointer">Cómo leer esta tabla</summary>
            <ul className="mt-2 max-w-4xl list-disc space-y-1 pl-4">{sheet.notes!.map((n) => <li key={n}>{n}</li>)}</ul>
          </details>
        )}
      </div>
    </>
  );
}

function FilterRow({ filter, cols, rows, onChange, onRemove }: { filter: GridFilter; cols: GridCol[]; rows: GridRow[]; onChange: (f: GridFilter) => void; onRemove: () => void }) {
  const col = cols.find((c) => c.id === filter.col);
  const isText = col ? !isNumericCol(col) && col.fmt !== "date" : false;
  // Valores que ya hay en la columna, para elegir con «es igual a».
  const options = useMemo(
    () => (col && isText && filter.op === "eq" ? [...new Set(rows.map((r) => showCell(r.cells[col.index], col.fmt)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es")) : []),
    [col, isText, filter.op, rows],
  );
  const invalid = Boolean(col && needsValue(filter.op) && filter.value.trim() && filterValue(col, filter.value) === null);
  return (
    <li className="flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border bg-card p-1.5">
      <NativeSelect
        aria-label="Columna del filtro"
        value={col ? filter.col : ""}
        onChange={(e) => {
          const next = cols.find((c) => c.id === e.target.value);
          if (next) onChange({ col: next.id, op: opsFor(next)[0], value: "" });
        }}
      >
        {!col && <option value="">Columna no disponible</option>}
        {cols.map((c) => <option key={c.id} value={c.id}>{c.id}</option>)}
      </NativeSelect>
      {col && (
        <NativeSelect aria-label="Condición" value={filter.op} onChange={(e) => onChange({ ...filter, op: e.target.value as FilterOp })}>
          {opsFor(col).map((op) => <option key={op} value={op}>{OP_LABEL[op]}</option>)}
        </NativeSelect>
      )}
      {col && needsValue(filter.op) && (
        col.fmt === "date" ? (
          <div className="w-40"><DatePicker name="filtro" placeholder="Fecha" value={filter.value} onChange={(v) => onChange({ ...filter, value: v })} /></div>
        ) : isText && filter.op === "eq" ? (
          <NativeSelect aria-label="Valor" className="max-w-64" value={filter.value} onChange={(e) => onChange({ ...filter, value: e.target.value })}>
            <option value="">Elige un valor</option>
            {filter.value && !options.includes(filter.value) && <option value={filter.value}>{filter.value}</option>}
            {options.map((o) => <option key={o} value={o}>{o}</option>)}
          </NativeSelect>
        ) : (
          <Input aria-label="Valor" aria-invalid={invalid || undefined} title={invalid ? "Escribe un número, por ejemplo 1250,50" : undefined} inputMode={isText ? undefined : "decimal"} placeholder={isText ? "Texto" : "Número"} value={filter.value} onChange={(e) => onChange({ ...filter, value: e.target.value })} className="w-36" />
        )
      )}
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Quitar filtro" onClick={onRemove}><HugeiconsIcon icon={Cancel01Icon} aria-hidden /></Button>
    </li>
  );
}

function ColumnsMenu({ cols, view, setView }: { cols: GridCol[]; view: GridView; setView: (v: GridView) => void }) {
  const list = orderedCols(cols, view);
  const shown = cols.filter((c) => !view.hidden.includes(c.id)).length;
  const toggle = (id: string) => setView({ ...view, hidden: view.hidden.includes(id) ? view.hidden.filter((x) => x !== id) : [...view.hidden, id] });
  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" variant="outline" />}>
        <HugeiconsIcon icon={LayoutTable01Icon} aria-hidden /> Columnas <span className="num text-muted-foreground">{shown}/{cols.length}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-2">
        <div className="flex items-center justify-between">
          <PopoverTitle>Columnas</PopoverTitle>
          <span>
            <Button type="button" variant="ghost" size="sm" onClick={() => setView({ ...view, hidden: [] })}>Todas</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setView({ ...view, hidden: cols.map((c) => c.id) })}>Ninguna</Button>
          </span>
        </div>
        <ul className="max-h-80 overflow-y-auto">
          {list.map((c, i) => (
            <li key={c.id} className="flex items-center rounded-md hover:bg-accent/60">
              <label className="flex min-h-9 min-w-0 flex-1 items-center gap-2 px-2">
                <input type="checkbox" className="size-4 shrink-0" checked={!view.hidden.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="truncate">{c.id}</span>
              </label>
              <Button type="button" variant="ghost" size="icon-xs" disabled={i === 0} aria-label={`Subir ${c.id}`} onClick={() => setView(moveCol(cols, view, c.id, -1))}><HugeiconsIcon icon={ArrowUp01Icon} aria-hidden /></Button>
              <Button type="button" variant="ghost" size="icon-xs" disabled={i === list.length - 1} aria-label={`Bajar ${c.id}`} onClick={() => setView(moveCol(cols, view, c.id, 1))}><HugeiconsIcon icon={ArrowDown01Icon} aria-hidden /></Button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function ViewsMenu({ saved, onApply, onSave, onRemove }: { saved: { name: string; view: GridView }[]; onApply: (v: GridView) => void; onSave: (name: string) => void; onRemove: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" variant="outline" />}>
        <HugeiconsIcon icon={Bookmark01Icon} aria-hidden /> Mis vistas {saved.length > 0 && <span className="num text-muted-foreground">{saved.length}</span>}
      </PopoverTrigger>
      <PopoverContent align="start" className="gap-3">
        <PopoverTitle>Mis vistas</PopoverTitle>
        {saved.length === 0 ? <p className="text-muted-foreground">Guarda las columnas, filtros, orden y grupo que tienes ahora para volver a usarlos.</p> : (
          <ul className="max-h-60 overflow-y-auto">
            {saved.map((s) => (
              <li key={s.name} className="flex items-center rounded-md hover:bg-accent/60">
                <button type="button" onClick={() => onApply(s.view)} className="min-h-9 min-w-0 flex-1 truncate px-2 text-left">{s.name}</button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={`Borrar la vista ${s.name}`} onClick={() => onRemove(s.name)}><HugeiconsIcon icon={Cancel01Icon} aria-hidden /></Button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            onSave(name.trim());
            setName("");
          }}
        >
          <Input aria-label="Nombre de la vista" placeholder="Nombre de la vista" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim()}>Guardar</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

// Con varias hojas, «Excel» de la barra baja solo la que se ve; esto baja el informe entero.
function WholeExport({ exportBase, query }: { exportBase: string; query: string }) {
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      await downloadFile(`${exportBase}/excel${query ? `?${query}` : ""}`, "informe.xlsx");
      toast.success("Excel descargado.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo exportar.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex justify-end border-b px-4 py-2">
      <Button type="button" variant="outline" size="sm" disabled={busy} title="Descargar todas las hojas, sin los ajustes de la vista" onClick={() => void run()}>
        <HugeiconsIcon icon={Download01Icon} aria-hidden /> {busy ? "Generando…" : "Excel completo (todas las hojas)"}
      </Button>
    </div>
  );
}

// Descarga lo que se ve: esta hoja con sus columnas, filtros, orden y grupos.
function ExportButtons({ sheet, view, columns, exportBase, query }: { sheet: string; view: GridView; columns: number; exportBase: string; query: string }) {
  const [busy, setBusy] = useState(false);
  async function run(kind: "excel" | "pdf") {
    const params = new URLSearchParams(query);
    params.set("hoja", sheet);
    params.set("vista", JSON.stringify(view));
    setBusy(true);
    try {
      await downloadFile(`${exportBase}/${kind}?${params}`, kind === "pdf" ? "vista.pdf" : "vista.xlsx");
      toast.success(kind === "pdf" ? "PDF descargado." : "Excel descargado.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo exportar.");
    } finally {
      setBusy(false);
    }
  }
  const tooWide = columns > PDF_COLS;
  return (
    <>
      <Button type="button" variant="outline" disabled={busy || columns === 0} title="Descargar esta vista en Excel" onClick={() => void run("excel")}>
        <HugeiconsIcon icon={Download01Icon} aria-hidden /> Excel
      </Button>
      <span title={tooWide ? `Para el PDF, deja ${PDF_COLS} columnas o menos` : "Descargar esta vista en PDF"}>
        <Button type="button" variant="outline" disabled={busy || columns === 0 || tooWide} onClick={() => void run("pdf")}>
          <HugeiconsIcon icon={Pdf01Icon} aria-hidden /> PDF
        </Button>
      </span>
    </>
  );
}
