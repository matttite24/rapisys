"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Analytics01Icon, Coins01Icon, Cancel01Icon, Car01Icon, ChartAnalysisIcon, CheckListIcon, CreditCardIcon, DeliveryTruck01Icon, ShoppingCart01Icon, Download01Icon, Pdf01Icon, File01Icon, Invoice01Icon, LayoutTable01Icon, Money03Icon, Package01Icon, ViewIcon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Button, buttonVariants } from "@/components/ui/button";
import { DatePicker } from "@/components/date-picker";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { columnsFor } from "@/lib/billing-columns";
import { DELIVERY_COLUMNS } from "@/lib/delivery-columns";
import { formatIso, todayEcuador } from "@/lib/dates";
import { recentMonths } from "@/lib/months";
import { downloadFile } from "@/lib/download-file";
import { COVERED_REPORTS, REPORT_TEMPLATES } from "@/lib/report-templates";
import { REPORTS, missingField, reportPdfUrl, type ColumnSet, type ReportDef, type ReportValues } from "@/lib/reports";

export type ReportDelivery = { id: string; number: number; date: string };

const deliveryName = (d: ReportDelivery) => `ENT-${String(d.number).padStart(3, "0")} · ${formatIso(d.date)}`;

// Columnas de cada conjunto, con la misma llave de memoria que usaban los diálogos de Exportar.
const COLUMN_SETS: Record<ColumnSet, { storage: string; columns: { key: string; title: string }[] }> = {
  "billing-all": { storage: "rapisys:export-columns:billing-all", columns: columnsFor(true) },
  billing: { storage: "rapisys:export-columns:billing", columns: columnsFor(false) },
  delivery: { storage: "rapisys:export-columns:delivery", columns: [...DELIVERY_COLUMNS] },
};

function savedColumns(set: ColumnSet): string[] {
  const { storage, columns } = COLUMN_SETS[set];
  const all = columns.map((c) => c.key);
  try {
    const saved = JSON.parse(localStorage.getItem(storage) ?? "null") as string[] | null;
    const valid = saved?.filter((k) => all.includes(k));
    if (valid && valid.length) return valid;
  } catch {
    /* sin almacenamiento: todas */
  }
  return all;
}

const ICONS: Record<string, IconSvgElement> = {
  "base-items": LayoutTable01Icon,
  "adquisicion-pagos": Coins01Icon,
  "cobro-entregas": Wallet01Icon,
  "cobro-entrega": Analytics01Icon,
  "hoja-entrega": DeliveryTruck01Icon,
  "facturas-pagos": Invoice01Icon,
  "por-pagar": CreditCardIcon,
  "compras-productos": ShoppingCart01Icon,
  "gastos-anticipos": Money03Icon,
  utilidad: ChartAnalysisIcon,
  "costo-activo": Car01Icon,
  abastecimiento: CheckListIcon,
  "items-entregados": Package01Icon,
};

// Qué se puede configurar en cada reporte, en pocas palabras, para la tarjeta.
function optionTags(def: ReportDef): string[] {
  const f = def.fields;
  return [
    f.deliveries === "one" ? "Una entrega" : f.deliveries === "many" ? "Entregas" : "",
    f.dates ? "Fechas" : "",
    f.payState ? "Estado de pago" : "",
    f.cut ? "Corte por fecha" : "",
    f.columns ? "Columnas" : "",
  ].filter(Boolean);
}

// Reportes del proceso en tarjetas: título y explicación; al tocar una se abre el panel para configurarla y generar el archivo.
export function ContractReports({ base, deliveries }: { base: string; deliveries: ReportDelivery[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = REPORTS.find((r) => r.id === openId) ?? null;
  return (
    <>
      <section aria-labelledby="tabla-de-trabajo" className="border-b p-4">
        <h2 id="tabla-de-trabajo" className="text-base font-semibold">Tabla de trabajo</h2>
        <p className="mt-1 text-sm text-muted-foreground">Elige qué es cada fila. Dentro filtras, agrupas y exportas a Excel o PDF.</p>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {REPORT_TEMPLATES.map((t) => (
            <li key={t.id} className="flex">
              <Link href={`${base}/reportes/${t.id}/ver`} prefetch={false} className="flex w-full flex-col gap-1.5 rounded-xl border bg-card p-4 transition-colors hover:border-foreground/30 hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none">
                <span className="font-semibold">{t.title}</span>
                <span className="text-sm leading-relaxed text-muted-foreground">{t.row}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <h2 className="px-4 pt-4 text-base font-semibold">Documentos y otros reportes</h2>
      <ul className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
        {REPORTS.filter((r) => !COVERED_REPORTS.has(r.id)).map((r) => {
          const tags = optionTags(r);
          return (
            <li key={r.id} className="flex">
              <button type="button" onClick={() => setOpenId(r.id)} className="group/report flex w-full flex-col gap-4 rounded-xl border bg-card p-5 text-left transition-colors hover:border-foreground/30 hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none">
                <span className={`flex size-10 items-center justify-center rounded-lg ${r.id === "adquisicion-pagos" ? "bg-amber-400/20 text-amber-600 dark:text-amber-400" : "bg-primary/10 text-primary"}`}>
                  <HugeiconsIcon icon={ICONS[r.id] ?? File01Icon} className="size-5" />
                </span>
                <span className="flex-1">
                  <span className="block text-base font-semibold">{r.title}</span>
                  <span className="mt-1.5 block text-sm leading-relaxed text-muted-foreground">{r.description}</span>
                </span>
                <span className="flex items-center justify-between gap-3 border-t pt-3 text-xs text-muted-foreground">
                  <span className="flex flex-wrap gap-1.5">
                    {tags.length === 0
                      ? <span className="rounded-md bg-muted px-2 py-0.5">Sin opciones</span>
                      : tags.map((t) => <span key={t} className="rounded-md bg-muted px-2 py-0.5">{t}</span>)}
                  </span>
                  <span className="font-medium text-foreground group-hover/report:underline">Configurar</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <ReportSheet def={open} base={base} deliveries={deliveries} onClose={() => setOpenId(null)} />
    </>
  );
}

// El panel lateral de un reporte: parámetros, qué incluye y el paso siguiente (revisarlo en pantalla o, en los documentos, descargarlo). Lo usan la pestaña Reportes y los
// botones «Exportar» de otras pantallas (por ejemplo Compras). `def` vacío = cerrado.
export function ReportSheet({ def, base, deliveries = [], onClose }: { def: ReportDef | null; base: string; deliveries?: ReportDelivery[]; onClose: () => void }) {
  return (
    <Sheet open={def !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {/* Se monta con el reporte abierto: los valores vuelven a empezar y la memoria de columnas se lee en ese momento. */}
        {def && <ReportPanel key={def.id} def={def} base={base} deliveries={deliveries} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

// Bloque con título (y, a la derecha, sus atajos) del panel de configuración.
function Block({ title, meta, children }: { title: string; meta?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {meta}
      </div>
      {children}
    </section>
  );
}

function ReportPanel({ def, base, deliveries, onClose }: { def: ReportDef; base: string; deliveries: ReportDelivery[]; onClose: () => void }) {
  const f = def.fields;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [one, setOne] = useState("");
  const [payState, setPayState] = useState<"" | "pending" | "paid">("");
  const months = useMemo(() => recentMonths(todayEcuador()), []);
  const [cut, setCut] = useState<"purchase" | "bank" | "delivery">("purchase");
  const [cols, setCols] = useState<string[]>(() => (f.columns ? savedColumns(f.columns) : []));
  const [busy, setBusy] = useState<"" | "excel" | "pdf">("");
  const [error, setError] = useState("");

  const values: ReportValues = {
    from: from || undefined,
    to: to || undefined,
    deliveries: f.deliveries === "one" ? (one ? [one] : []) : picked,
    cols: f.columns ? cols : undefined,
    payState: payState || undefined,
    cut: f.cut && cut !== "purchase" ? cut : undefined,
  };
  const problem = missingField(def, values);
  const isDocument = Boolean(f.columns);
  // En pantalla van todas las columnas: allí mismo se eligen.
  const viewValues: ReportValues = { ...values, cols: undefined };
  const set = f.columns ? COLUMN_SETS[f.columns] : null;

  function remember() {
    if (!f.columns || !set) return;
    try {
      localStorage.setItem(set.storage, JSON.stringify(set.columns.map((c) => c.key).filter((k) => cols.includes(k))));
    } catch {
      /* no se pudo recordar: no pasa nada */
    }
  }
  // Con todas las columnas no se manda la lista: la dirección queda corta.
  const sendValues = (): ReportValues => (f.columns && set && cols.length === set.columns.length ? { ...values, cols: undefined } : values);

  // Excel o PDF con lo elegido: el panel queda abierto con «Generando…» hasta que el archivo está listo, y muestra el error si falla.
  async function generate(kind: "excel" | "pdf") {
    if (busy || problem) return;
    remember();
    const send = sendValues();
    setBusy(kind);
    setError("");
    try {
      if (kind === "pdf") await downloadFile(reportPdfUrl(def, base, send), def.filename.replace(/\.xlsx$/, ".pdf"));
      else await downloadFile(def.url(base, send), def.filename);
      toast.success(kind === "pdf" ? "PDF descargado." : "Excel descargado.");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo exportar.");
    } finally {
      setBusy("");
    }
  }

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const summary = [
    f.deliveries === "one" ? (one ? deliveryName(deliveries.find((d) => d.id === one) ?? { id: "", number: 0, date: "" }) : "") : "",
    f.deliveries === "many" ? (picked.length ? `${picked.length} ${picked.length === 1 ? "entrega" : "entregas"}` : "Todas las entregas") : "",
    f.payState && payState ? (payState === "pending" ? "Con saldo" : "Pagadas") : "",
    f.cut && cut !== "purchase" ? (cut === "bank" ? "Por movimiento bancario" : "Por fecha de entrega") : "",
    f.dates && (from || to) ? `${from ? formatIso(from) : "…"} – ${to ? formatIso(to) : "…"}` : "",
    set ? `${cols.length} de ${set.columns.length} columnas` : "",
  ].filter(Boolean).join(" · ");

  return (
    <>
      <SheetHeader className="border-b p-6">
        <SheetTitle className="text-lg">{def.title}</SheetTitle>
        <SheetDescription className="sr-only">{def.description}</SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-muted/30 p-6">
        <section aria-label="Acerca del reporte" className="rounded-xl border bg-card p-4 text-sm">
          <p>{def.description}</p>
          <h3 className="mb-2 mt-4 font-semibold">Qué incluye</h3>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {def.includes.map((t) => <li key={t}>{t}</li>)}
          </ul>
        </section>

        {(f.deliveries === "one" || f.dates) && (
          <Block title={f.deliveries === "one" ? "Entrega" : "Período"}>
            {f.deliveries === "one" && (
              <NativeSelect className="w-full" aria-label="Entrega" value={one} onChange={(e) => setOne(e.target.value)}>
                <option value="">{deliveries.length ? "Elige una entrega" : "No hay entregas vigentes"}</option>
                {deliveries.map((d) => <option key={d.id} value={d.id}>{deliveryName(d)}</option>)}
              </NativeSelect>
            )}
            {f.dates && (
              <NativeSelect
                className="w-full"
                aria-label="Mes"
                value={months.find((m) => m.from === from && m.to === to)?.value ?? ""}
                onChange={(e) => {
                  const m = months.find((x) => x.value === e.target.value);
                  setFrom(m?.from ?? "");
                  setTo(m?.to ?? "");
                }}
              >
                <option value="">{from || to ? "Rango personalizado" : "Todo el período"}</option>
                {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </NativeSelect>
            )}
            {f.dates && (
              <fieldset className="grid gap-3 sm:grid-cols-2">
                <legend className="sr-only">{def.id === "base-items" ? "Fecha de compra" : f.cut ? (cut === "bank" ? "Fecha del movimiento bancario" : cut === "delivery" ? "Fecha de entrega" : "Fecha de compra") : f.payState ? "Fecha de factura" : "Fecha de entrega"}</legend>
                {([["desde", "Desde (opcional)", from, setFrom], ["hasta", "Hasta (opcional)", to, setTo]] as const).map(([key, label, value, setValue]) => (
                  <div key={key} className="flex flex-col gap-1.5 text-sm">
                    <label htmlFor={`report-${key}`} className="text-muted-foreground">{label}</label>
                    {/* La x para quitar la fecha va dentro del campo, a la derecha: no ensancha la columna. */}
                    <div className="relative">
                      <DatePicker id={`report-${key}`} name={key} placeholder={key === "desde" ? "Desde" : "Hasta"} value={value} onChange={setValue} className={value ? "pr-8" : undefined} />
                      {value && (
                        <button
                          type="button"
                          onClick={() => setValue("")}
                          aria-label={`Quitar ${key === "desde" ? "la fecha inicial" : "la fecha final"}`}
                          className="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
                        >
                          <HugeiconsIcon icon={Cancel01Icon} className="size-3.5" aria-hidden />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </fieldset>
            )}
          </Block>
        )}

        {f.cut && (
          <Block title="Cortar por">
            <NativeSelect className="w-full" aria-label="Cortar por" value={cut} onChange={(e) => setCut(e.target.value as typeof cut)}>
              <option value="purchase">Período de la factura</option>
              <option value="bank">Fecha del movimiento bancario del pago</option>
              <option value="delivery">Fecha de entrega</option>
            </NativeSelect>
            <p className="text-xs text-muted-foreground">
              {cut === "bank"
                ? "Solo salen los pagos hechos dentro del período, con su factura."
                : cut === "delivery"
                  ? "Salen las facturas con entregas dentro del período; «Entregado» cuenta solo lo entregado en esas fechas."
                  : "Salen las facturas que se cargan al período (por su fecha o por el mes elegido en Compras), con todos sus pagos."}
            </p>
          </Block>
        )}

        {f.payState && (
          <Block title="Estado de pago">
            <NativeSelect className="w-full" aria-label="Estado de pago" value={payState} onChange={(e) => setPayState(e.target.value as typeof payState)}>
              <option value="">Todas las facturas</option>
              <option value="pending">Con saldo pendiente</option>
              <option value="paid">Solo pagadas</option>
            </NativeSelect>
          </Block>
        )}

        {f.deliveries === "many" && (
          <Block
            title="Entregas"
            meta={
              <span className="flex items-center gap-1 text-sm">
                <span className="num mr-1 text-muted-foreground">{picked.length === 0 ? "Todas las vigentes" : `${picked.length} de ${deliveries.length}`}</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(deliveries.map((d) => d.id))}>Elegir todas</Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setPicked([])}>Quitar</Button>
              </span>
            }
          >
            {deliveries.length === 0 ? (
              <p className="text-sm text-muted-foreground">Todavía no hay entregas vigentes.</p>
            ) : (
              <fieldset className="grid max-h-56 gap-x-2 overflow-y-auto sm:grid-cols-2">
                <legend className="sr-only">Entregas a incluir</legend>
                {deliveries.map((d) => (
                  <label key={d.id} className="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent/60">
                    <input type="checkbox" className="size-4" checked={picked.includes(d.id)} onChange={() => setPicked((c) => toggle(c, d.id))} />
                    {deliveryName(d)}
                  </label>
                ))}
              </fieldset>
            )}
            <p className="text-xs text-muted-foreground">Sin elegir ninguna entran todas las vigentes (dentro del rango de fechas, si lo hay).</p>
          </Block>
        )}

        {set && (
          <Block
            title="Columnas"
            meta={
              <span className="flex items-center gap-1 text-sm">
                <span className="num mr-1 text-muted-foreground">{cols.length} de {set.columns.length}</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setCols(set.columns.map((c) => c.key))}>Todas</Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setCols([])}>Ninguna</Button>
              </span>
            }
          >
            <fieldset className="grid gap-x-2 sm:grid-cols-2">
              <legend className="sr-only">Columnas a exportar</legend>
              {set.columns.map((c) => (
                <label key={c.key} className="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent/60">
                  <input type="checkbox" className="size-4" checked={cols.includes(c.key)} onChange={() => setCols((cur) => toggle(cur, c.key))} />
                  {c.title}
                </label>
              ))}
            </fieldset>
          </Block>
        )}
      </div>
      <SheetFooter className="border-t p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 text-xs">
          {error || (problem && (f.columns || from || to))
            ? <p role="alert" className="text-destructive">{error || problem}</p>
            : <p className="truncate text-muted-foreground">{summary || "Sin opciones que configurar."}</p>}
        </div>
        <div className="flex shrink-0 justify-end gap-2">
          <Button type="button" variant="ghost" disabled={!!busy} onClick={onClose}>Cancelar</Button>
          {/* Los documentos de entrega (con columnas a elegir) tienen un formato fijo para el cliente: se descargan desde aquí. El resto se
              revisa primero en pantalla y desde allí se exporta lo que se ve. */}
          {!isDocument ? (
            missingField(def, viewValues) ? (
              <Button type="button" variant="brand" disabled className="gap-2"><HugeiconsIcon icon={ViewIcon} className="size-4" /> Revisar</Button>
            ) : (
              <Link href={reportPdfUrl(def, base, viewValues, "ver")} prefetch={false} onClick={onClose} className={buttonVariants({ variant: "brand", className: "gap-2" })}>
                <HugeiconsIcon icon={ViewIcon} className="size-4" /> Revisar
              </Link>
            )
          ) : (
            <>
              {!def.noPdf && <Button type="button" variant="outline" disabled={!!busy || Boolean(problem)} onClick={() => void generate("pdf")} className="gap-2" title="Descargar en PDF">
                <HugeiconsIcon icon={Pdf01Icon} className={busy === "pdf" ? "size-4 animate-pulse" : "size-4"} />
                {busy === "pdf" ? "Generando…" : "PDF"}
              </Button>}
              <Button type="button" variant="brand" disabled={!!busy || Boolean(problem)} onClick={() => void generate("excel")} className="gap-2">
                <HugeiconsIcon icon={Download01Icon} className={busy === "excel" ? "size-4 animate-pulse" : "size-4"} />
                {busy === "excel" ? "Generando…" : "Excel"}
              </Button>
            </>
          )}
        </div>
      </SheetFooter>
    </>
  );
}
