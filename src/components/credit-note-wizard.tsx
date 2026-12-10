"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Add01Icon, File01Icon, FileMinusIcon, PencilEdit02Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { HeaderAction } from "@/components/header-action";
import { DatePicker } from "@/components/date-picker";
import { FormField } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { createCreditNote, listSupplierInvoices, matchCreditNoteXml, type CreditNoteResult } from "@/lib/credit-note-actions";
import type { SupplierInvoice } from "@/lib/credit-notes";
import { formatIso, todayEcuador } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { searchQuoteSuppliers } from "@/lib/quotation-actions";
import { parseSriCreditNote } from "@/lib/sri-credit-note";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { cn } from "@/lib/utils";

// Botón del encabezado de Proveedores: abre el asistente desde el paso de elegir proveedor.
export function CreditNoteAction({ org, primary = false }: { org: string; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <HeaderAction icon={primary ? Add01Icon : FileMinusIcon} label="Nueva nota de crédito" onClick={() => setOpen(true)} secondary={!primary} />
      <CreditNoteWizard org={org} open={open} onOpenChange={setOpen} />
    </>
  );
}

// `isNew`: viene del XML y aún no está en el sistema; se crea al guardar la nota (id vacío).
type Supplier = { id: string; name: string; ruc?: string | null; isNew?: boolean };
const STEPS = ["Proveedor", "Nota de crédito", "Origen"] as const;
// Qué paso muestra cada campo con error que devuelve el servidor.
const STEP_OF: Record<string, number> = { supplier_id: 0, number: 1, amount: 1, issued_on: 1, purchase_id: 2 };

// Asistente rápido para registrar una nota de crédito. Primero se elige cómo: a mano o importando el XML del SRI. Los pasos son:
// proveedor → número, monto y fecha → factura de origen (opcional). Con el XML, los pasos vienen llenos y se cae directo en el último
// para revisar. Con el proveedor ya elegido (desde su ficha) empieza en el paso 2.
export function CreditNoteWizard({ org, supplier, open, onOpenChange }: { org: string; supplier?: Supplier; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] gap-0 overflow-y-auto p-0 sm:max-w-lg">
        <DialogHeader className="border-b p-6">
          <DialogTitle>Nueva nota de crédito</DialogTitle>
          <DialogDescription>Se registra en el proveedor y se usa después al pagar sus facturas.</DialogDescription>
        </DialogHeader>
        {open && <Wizard org={org} initial={supplier} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Wizard({ org, initial, onClose }: { org: string; initial?: Supplier; onClose: () => void }) {
  const router = useRouter();
  // «choose»: manual o XML; «xml»: elegir el archivo; «form»: los pasos.
  const [mode, setMode] = useState<"choose" | "xml" | "form">("choose");
  const [step, setStep] = useState(initial ? 1 : 0);
  // Lo que vino del XML: la factura de origen (aunque no esté entre las 50 más recientes), avisos y los datos del SRI a guardar.
  const [origin, setOrigin] = useState<SupplierInvoice | null>(null);
  const [notice, setNotice] = useState<string>();
  const [xmlInfo, setXmlInfo] = useState("");
  const [supplier, setSupplier] = useState<Supplier | undefined>(initial);
  const [number, setNumber] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayEcuador);
  const [purchaseId, setPurchaseId] = useState("");
  const [notes, setNotes] = useState("");
  const [invoices, setInvoices] = useState<SupplierInvoice[] | null>(null);
  const [invoiceError, setInvoiceError] = useState(false);
  const [state, setState] = useState<CreditNoteResult>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};

  // Las facturas del proveedor se piden al llegar al último paso.
  const supplierId = supplier?.id || undefined;
  useEffect(() => {
    if (step !== 2 || !supplierId) return;
    let live = true;
    listSupplierInvoices(org, supplierId).then(
      (r) => { if (live) { setInvoices(r); setInvoiceError(false); } },
      () => { if (live) { setInvoices([]); setInvoiceError(true); } },
    );
    return () => { live = false; };
  }, [step, supplierId, org]);

  const pick = (s: Supplier) => {
    if (s.id !== supplier?.id) { setPurchaseId(""); setInvoices(null); setOrigin(null); }
    setSupplier(s);
    setState(undefined);
    setNotice(undefined);
    setStep(1);
  };

  // Pasa lo leído del XML a los pasos. Con el proveedor en el sistema se cae directo en la revisión; si no, se pide elegirlo.
  function loadXml(r: XmlRead) {
    const n = r.note;
    setNumber(n.number);
    setAmount((n.totalCents / 100).toFixed(2));
    setDate(n.date);
    setNotes(n.reason.slice(0, 500));
    setPurchaseId(r.origin?.id ?? "");
    setOrigin(r.origin);
    // Un proveedor nuevo aún no tiene facturas que listar.
    setInvoices(r.supplier ? null : []);
    setState(undefined);
    setXmlInfo(JSON.stringify({ accessKey: n.accessKey, authorization: n.authorization, authorizedAt: n.authorizedAt, reason: n.reason, originNumber: n.origin?.number ?? "", buyerRuc: n.buyer.ruc, buyerName: n.buyer.name }));
    // Detectado por RUC (o por nombre); si no existe, se crea al guardar con el nombre y el RUC del XML.
    const canCreate = /^\d{10,13}$/.test(n.supplier.ruc) && !!n.supplier.name;
    setSupplier(r.supplier ?? (canCreate ? { id: "", name: n.supplier.name, ruc: n.supplier.ruc, isNew: true } : undefined));
    setNotice(
      [
        r.supplier ? (r.how === "name" ? `Se detectó al proveedor por su nombre (su ficha no tiene RUC).` : "") : canCreate ? `El proveedor ${n.supplier.name} (RUC ${n.supplier.ruc}) no está en el sistema: se creará al guardar la nota.` : `El XML no trae un RUC válido de proveedor. Elige el proveedor; el resto ya está lleno.`,
        r.duplicate ? "Esta nota ya está registrada para este proveedor." : "",
        r.supplier && n.origin && !r.origin ? `La factura ${n.origin.number} que corrige no está en el sistema: se guarda sin factura de origen.` : "",
      ].filter(Boolean).join(" ") || undefined,
    );
    setMode("form");
    setStep(r.supplier || canCreate ? 2 : 0);
  }

  function next() {
    // Revisión rápida del paso 2; el servidor vuelve a validar todo.
    if (step === 1) {
      const fields: Record<string, string> = {};
      if (!number.trim()) fields.number = "Escribe el número de la nota de crédito.";
      if (!(Number(amount.replace(",", ".")) > 0)) fields.amount = "Escribe el monto.";
      if (Object.keys(fields).length) return setState({ fields });
    }
    setState(undefined);
    setStep((s) => s + 1);
  }

  function save() {
    if (saving || !supplier) return;
    const data = new FormData();
    data.set("supplier_id", supplier.id);
    if (supplier.isNew) {
      data.set("new_supplier_name", supplier.name);
      data.set("new_supplier_ruc", supplier.ruc ?? "");
    }
    data.set("number", number);
    data.set("amount", amount);
    data.set("issued_on", date);
    data.set("purchase_id", purchaseId);
    data.set("notes", notes);
    if (xmlInfo) data.set("xml_info", xmlInfo);
    setSaving(true);
    startTransition(async () => {
      const r = await createCreditNote(org, data);
      setSaving(false);
      if (r.ok) {
        toast.success("Nota de crédito registrada.");
        onClose();
        router.refresh();
        return;
      }
      setState(r);
      const first = Object.keys(r.fields ?? {}).map((k) => STEP_OF[k] ?? 1).sort()[0];
      if (first !== undefined && first < step) setStep(first);
    });
  }

  const last = step === STEPS.length - 1;
  if (mode === "choose") {
    return (
      <div className="flex flex-col">
        <div className="grid gap-3 p-6 sm:grid-cols-2">
          <ModeCard icon={PencilEdit02Icon} title="Manual" text="Escribe el número, el monto y la fecha de la nota." onClick={() => setMode("form")} />
          <ModeCard icon={File01Icon} title="Importar XML" text="Carga el XML del SRI y se llenan los datos solos." onClick={() => setMode("xml")} />
        </div>
        <div className="flex justify-start border-t p-4">
          <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
        </div>
      </div>
    );
  }
  if (mode === "xml") {
    return <XmlStep org={org} initial={initial} onBack={() => setMode("choose")} onLoaded={loadXml} />;
  }
  return (
    <form
      noValidate
      className="flex flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (step === 0) return;
        if (last) save();
        else next();
      }}
    >
      <ol className="flex items-center gap-2 border-b px-6 py-3 text-xs" aria-label="Pasos">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined} className={`flex items-center gap-2 ${i === step ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
            <span className={`grid size-5 place-items-center rounded-full border text-[11px] ${i < step ? "border-brand bg-brand text-brand-foreground" : i === step ? "border-foreground" : ""}`}>{i + 1}</span>
            {label}
            {i < STEPS.length - 1 && <span aria-hidden className="mx-1 h-px w-4 bg-border" />}
          </li>
        ))}
      </ol>

      <div className="flex min-h-56 flex-col gap-4 p-6">
        {step === 0 && notice && <p role="status" className="border bg-muted/30 p-3 text-sm">{notice}</p>}
        {step === 0 && <SupplierStep org={org} onPick={pick} error={errors.supplier_id} />}

        {step === 1 && supplier && (
          <>
            <p className="text-sm">
              <span className="text-muted-foreground">Proveedor </span>
              <span className="font-medium">{supplier.name}</span>
              {supplier.isNew && <span className="ml-2 text-xs text-muted-foreground">(nuevo, se crea al guardar)</span>}
              {!initial && <button type="button" className="ml-2 text-xs underline underline-offset-4 hover:text-foreground" onClick={() => setStep(0)}>Cambiar</button>}
            </p>
            <FormField name="number" label="N.º de nota de crédito" error={errors.number}>
              {(a11y) => <Input {...a11y} autoFocus maxLength={60} className="font-mono" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="001-001-000000123" />}
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField name="amount" label="Monto (USD, con IVA)" error={errors.amount}>
                {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={setAmount} />}
              </FormField>
              <FormField name="issued_on" label="Fecha de emisión" error={errors.issued_on}>
                {(a11y) => <DatePicker {...a11y} name="issued_on" value={date} onChange={setDate} />}
              </FormField>
            </div>
          </>
        )}

        {step === 2 && supplier && (
          <>
            {notice && <p role="status" className="border bg-muted/30 p-3 text-sm">{notice}</p>}
            <FormField name="purchase_id" label="Factura de origen (opcional)" error={errors.purchase_id} hint="La factura a la que corrige esta nota. No limita en qué facturas se puede usar.">
              {(a11y) => (
                <NativeSelect {...a11y} className="w-full" value={purchaseId} onChange={(e) => setPurchaseId(e.target.value)} disabled={invoices === null && !origin}>
                  <option value="">{invoices === null && !origin ? "Cargando facturas…" : "Sin factura de origen"}</option>
                  {[...(origin && !(invoices ?? []).some((i) => i.id === origin.id) ? [origin] : []), ...(invoices ?? [])].map((i) => (
                    <option key={i.id} value={i.id}>
                      {`N.º ${i.number} · ${formatIso(i.purchased_on)}${i.contract_code ? ` · ${i.contract_code}` : ""}${i.total_cents !== null ? ` · ${formatCents(i.total_cents)}` : ""}`}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
            {invoiceError && <p role="alert" className="text-sm text-destructive">No se pudieron cargar las facturas. Puedes guardar la nota sin factura de origen.</p>}
            <FormField name="notes" label="Notas (opcional)">
              {(a11y) => <Input {...a11y} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
            </FormField>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border bg-muted/30 p-3 text-sm">
              <dt className="text-muted-foreground">Proveedor</dt><dd className="truncate">{supplier.name}{supplier.isNew && <span className="ml-2 text-xs text-muted-foreground">(nuevo)</span>}</dd>
              <dt className="text-muted-foreground">Nota</dt><dd className="font-mono">{number}</dd>
              <dt className="text-muted-foreground">Monto</dt><dd className="num font-mono">{formatCents(Math.round(Number(amount.replace(",", ".")) * 100) || 0)}</dd>
            </dl>
          </>
        )}

        {state?.error && <FieldError>{state.error}</FieldError>}
      </div>

      <div className="flex justify-between gap-2 border-t p-4">
        {step > (initial ? 1 : 0) ? (
          <Button type="button" variant="outline" onClick={() => { setState(undefined); setStep(step - 1); }}>Atrás</Button>
        ) : (
          <Button type="button" variant="outline" onClick={() => { setState(undefined); setNotice(undefined); setMode("choose"); }}>Atrás</Button>
        )}
        {step > 0 && (
          <Button type="submit" variant="brand" disabled={saving}>
            {last ? (saving ? "Guardando…" : "Guardar nota de crédito") : "Siguiente"}
          </Button>
        )}
      </div>
    </form>
  );
}

// Paso 1: buscar el proveedor por nombre o RUC; al elegirlo se pasa al siguiente paso.
function SupplierStep({ org, onPick, error }: { org: string; onPick: (s: Supplier) => void; error?: string }) {
  const [text, setText] = useState("");
  const { results, loading, run, clear } = useDebouncedSearch((q: string) => searchQuoteSuppliers(org, q));
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <>
      <div className="relative">
        <HugeiconsIcon icon={Search01Icon} className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={ref}
          aria-label="Buscar proveedor"
          autoComplete="off"
          maxLength={100}
          className="pl-8"
          placeholder="Busca el proveedor por nombre o RUC"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value.trim()) run(e.target.value);
            else clear();
          }}
          onKeyDown={(e) => {
            // Enter elige el primer resultado.
            if (e.key === "Enter") { e.preventDefault(); if (results?.[0]) onPick(results[0]); }
          }}
        />
      </div>
      {error && <FieldError>{error}</FieldError>}
      {text.trim() && (
        <ul aria-label="Proveedores" className="max-h-64 divide-y overflow-y-auto border">
          {loading || results === null ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">Buscando…</li>
          ) : results.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">Ningún proveedor coincide.</li>
          ) : (
            results.map((r) => (
              <li key={r.id}>
                <button type="button" className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-accent" onClick={() => onPick(r)}>
                  <span>{r.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{r.ruc || "Sin RUC"}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </>
  );
}

function ModeCard({ icon, title, text, onClick }: { icon: typeof File01Icon; title: string; text: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-start gap-2 rounded-lg border p-4 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <HugeiconsIcon icon={icon} className="size-6 text-muted-foreground" aria-hidden />
      <span className="font-medium">{title}</span>
      <span className="text-sm text-muted-foreground">{text}</span>
    </button>
  );
}

type XmlRead = { note: import("@/lib/sri-credit-note").SriCreditNote; supplier: { id: string; name: string; ruc?: string | null } | null; how?: "ruc" | "name"; origin: SupplierInvoice | null; duplicate: boolean };

// Elegir (o arrastrar) el XML de la nota: se lee en el navegador y solo se consulta el proveedor y la factura que corrige. Nada se guarda.
function XmlStep({ org, initial, onBack, onLoaded }: { org: string; initial?: Supplier; onBack: () => void; onLoaded: (r: XmlRead) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);

  async function read(f: File) {
    setError(undefined);
    setReading(true);
    try {
      const parsed = parseSriCreditNote(await f.text());
      if (!parsed.ok) return setError(parsed.error);
      const note = parsed.note;
      const m = await matchCreditNoteXml(org, { supplierRuc: note.supplier.ruc, supplierNames: [note.supplier.name], number: note.number, originNumber: note.origin?.number ?? "" });
      if (!m) return setError("No se pudo leer la nota de crédito. Inténtalo de nuevo.");
      // Desde la ficha de un proveedor, la nota tiene que ser de ese proveedor.
      if (initial && m.supplier?.id !== initial.id) return setError(`Esta nota es de ${note.supplier.name} (RUC ${note.supplier.ruc}), no de ${initial.name}.`);
      onLoaded({ note, supplier: m.supplier, how: m.how, origin: m.origin, duplicate: m.duplicate });
    } catch {
      setError("No se pudo leer el archivo.");
    } finally {
      setReading(false);
    }
  }

  return (
    <div className="flex flex-col">
      <div className="p-6">
        <div
          className={cn("flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-8 text-center transition-colors", dragging ? "border-brand bg-accent" : "border-input bg-muted/20")}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files[0];
            if (f && !reading) void read(f);
          }}
        >
          <input ref={input} type="file" accept=".xml,text/xml,application/xml" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
          <Button type="button" variant="outline" className="gap-2" disabled={reading} onClick={() => input.current?.click()}>
            <HugeiconsIcon icon={File01Icon} className="size-4" />
            {reading ? "Leyendo…" : "Elegir archivo XML"}
          </Button>
          <p className="text-sm text-muted-foreground">O arrástralo aquí. El archivo se lee en tu navegador; nada se guarda hasta confirmar.</p>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      </div>
      <div className="flex justify-start border-t p-4">
        <Button type="button" variant="outline" onClick={onBack}>Atrás</Button>
      </div>
    </div>
  );
}
