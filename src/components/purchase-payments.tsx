"use client";

import { startTransition, useRef, useState } from "react";
import { Add01Icon, Alert02Icon, BankIcon, Cancel01Icon, ClipboardPasteIcon, Coins01Icon, File01Icon } from "@hugeicons/core-free-icons";
import { es } from "react-day-picker/locale";
import { HugeiconsIcon } from "@hugeicons/react";
import { toast } from "sonner";
import { CELL_ROW } from "@/components/cell-header";
import { ChequeActions } from "@/components/cheque-actions";
import { ChequeForm } from "@/components/cheque-form";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PurchaseBankPaymentForm } from "@/components/bank-payment-forms";
import { DatePicker, parseIsoDate, toIsoDate } from "@/components/date-picker";
import { movementDateMessage, movementMinDate } from "@/lib/movement-date";
import { Calendar } from "@/components/ui/calendar";
import { FormField } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { applyCreditNote } from "@/lib/credit-note-actions";
import { getFileUrl } from "@/lib/file-actions";
import { FILE_ACCEPT, MAX_FILE_BYTES, resolveMime } from "@/lib/files";
import { matchBank, parseReceipt } from "@/lib/receipt-parse";
import { uploadPurchaseFile } from "@/lib/upload-purchase-file";
import { addPurchaseMovement, attachPaymentReceipt, deletePurchaseMovement, type PaymentResult } from "@/lib/payment-actions";
import { MOVEMENT_LABEL, PAY_METHODS, invoiceBalance, type AdvanceOption, type BankOption, type CreditNoteOption, type Movement, type MovementKind } from "@/lib/payments";
import { formatIso, todayEcuador } from "@/lib/dates";
import { centsToInput, formatCents, parseCents, parseDecimal } from "@/lib/money";
import { cn } from "@/lib/utils";

type DrawerKind = "payment" | "cheque" | "credit" | "discount" | "credit_note";

// Un crédito con forma de pago «cheque» es un cheque posfechado sin cobrar.
const isCheque = (m: Movement) => m.kind === "credit" && m.method === "check";

// Movimientos de una factura de compra: pagos, registro a crédito (con vencimiento) y anticipos aplicados.
export function PurchasePayments({
  org,
  contractId,
  purchaseId,
  totalCents,
  invoiceCents,
  freightCents = 0,
  freightEditor,
  movements,
  advances,
  creditNotes = [],
  banks,
  canAct,
  purchasedOn,
}: {
  org: string;
  contractId: string;
  purchaseId: string;
  totalCents: number;
  // Total de la factura sola y transporte aparte (con IVA): totalCents = invoiceCents + freightCents.
  invoiceCents?: number;
  freightCents?: number;
  // Editor del transporte aparte (para registrarlo aquí mismo cuando se paga junto con la factura).
  freightEditor?: React.ReactNode;
  movements: Movement[];
  advances: AdvanceOption[];
  creditNotes?: CreditNoteOption[];
  banks: BankOption[];
  canAct: boolean;
  // Fecha de la factura: el selector de movimientos del banco abre con los de ese mes.
  purchasedOn?: string;
}) {
  // Aplicar un anticipo se hace en la misma pantalla; el resto de movimientos, en un cajón.
  const [mode, setMode] = useState<MovementKind | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [drawerKind, setDrawerKind] = useState<DrawerKind>("payment");
  // «Pago desde el banco» es un flujo aparte de «Registrar pago»: aquí se eligen movimientos que ya están en Bancos.
  const [fromBank, setFromBank] = useState(false);
  const bal = invoiceBalance(totalCents, movements);
  const part = "inline-flex items-baseline gap-1.5";

  return (
    <div className="flex flex-col">
      {/* Resumen y acciones en una sola barra: el total y lo que falta por pagar ya están arriba, en el resumen de la factura. */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b px-4 py-3">
        <p className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
          <span className={part}><span className="text-muted-foreground">Pagos registrados</span><span className="num font-mono font-medium">{formatCents(bal.paid)}</span></span>
          {bal.discount > 0 && <span className={part}><span className="text-muted-foreground">Descuento</span><span className="num font-mono font-medium">{formatCents(bal.discount)}</span></span>}
          <span className={part}><span className="text-muted-foreground">A crédito</span><span className="num font-mono font-medium">{formatCents(bal.credit)}</span></span>
          <span className={part}>
            <span className="text-muted-foreground">Saldo pendiente</span>
            <span className={cn("num font-mono", bal.pending > 0 ? "font-semibold" : "font-medium")}>{formatCents(bal.pending)}</span>
          </span>
        </p>
        {canAct && (
          <div className="flex flex-wrap gap-2">
            {/* Pago, crédito, descuento y nota de crédito van en un cajón: una sola entrada en la barra. */}
            <Button size="sm" variant="outline" onClick={() => { setFromBank(false); setMode(null); setDrawer(true); }}>
              <HugeiconsIcon icon={Add01Icon} className="size-4" aria-hidden />
              Registrar movimiento
            </Button>
            <Button
              size="sm"
              variant={fromBank ? "secondary" : "outline"}
              disabled={bal.pending <= 0}
              title={bal.pending <= 0 ? "La factura ya está cubierta" : "Paga la factura con movimientos que ya están en Bancos"}
              onClick={() => { setMode(null); setFromBank((v) => !v); }}
            >
              <HugeiconsIcon icon={BankIcon} className="size-4" aria-hidden />
              Pago desde el banco
            </Button>
            <Button
              size="sm"
              variant={mode === "advance" ? "secondary" : "outline"}
              disabled={advances.length === 0}
              title={advances.length === 0 ? "No hay anticipos disponibles de este proveedor en el proceso" : undefined}
              onClick={() => { setFromBank(false); setMode(mode === "advance" ? null : "advance"); }}
            >
              <HugeiconsIcon icon={Coins01Icon} className="size-4" aria-hidden />
              Aplicar anticipo
            </Button>
          </div>
        )}
      </div>

      {canAct && (
        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetContent showCloseButton={false} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
            <SheetHeader className={cn(CELL_ROW, "flex-row justify-between gap-3 px-4 pr-4 shadow-bar")}>
              <SheetTitle className="caps-md min-w-0 truncate font-medium">Movimiento de la factura</SheetTitle>
              <SheetClose render={<Button type="button" variant="ghost" size="icon" aria-label="Cerrar" />}>
                <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
              </SheetClose>
            </SheetHeader>
            {drawer && (
              <>
                <div className="shrink-0 border-b bg-background px-6 py-4">
                  <label htmlFor="drawer-kind" className="block pb-1.5 text-sm font-medium">Tipo de movimiento</label>
                  <NativeSelect id="drawer-kind" className="w-full" value={drawerKind} onChange={(e) => setDrawerKind(e.target.value as DrawerKind)}>
                    <option value="payment">Pago</option>
                    <option value="cheque">Cheque posfechado</option>
                    <option value="credit">Crédito (pago diferido)</option>
                    <option value="discount" disabled={bal.pending <= 0}>Descuento{bal.pending <= 0 ? " (factura sin saldo)" : ""}</option>
                    <option value="credit_note" disabled={creditNotes.length === 0}>Nota de crédito{creditNotes.length === 0 ? " (el proveedor no tiene saldo a favor)" : ""}</option>
                  </NativeSelect>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-6">
                  {drawerKind === "cheque" ? (
                    <ChequeForm org={org} contractId={contractId} purchaseId={purchaseId} pendingCents={bal.pending} banks={banks} purchasedOn={purchasedOn} onDone={() => setDrawer(false)} />
                  ) : (
                  <MovementForm
                    key={drawerKind}
                    flat
                    org={org}
                    contractId={contractId}
                    purchaseId={purchaseId}
                    kind={drawerKind}
                    pendingCents={bal.pending}
                    advances={advances}
                    creditNotes={creditNotes}
                    banks={banks}
                    purchasedOn={purchasedOn}
                    onDone={() => setDrawer(false)}
                  />
                  )}
                </div>
              </>
            )}
          </SheetContent>
        </Sheet>
      )}

      {canAct && fromBank && (
        <div className="border-b p-4">
          <PurchaseBankPaymentForm org={org} contractId={contractId} purchaseId={purchaseId} pendingCents={bal.pending} purchasedOn={purchasedOn} onDone={() => setFromBank(false)} />
        </div>
      )}

      {canAct && mode && (
        <div className="border-b p-4">
          <MovementForm
            key={mode}
            org={org}
            contractId={contractId}
            purchaseId={purchaseId}
            kind={mode}
            pendingCents={bal.pending}
            advances={advances}
            creditNotes={creditNotes}
            banks={banks}
            purchasedOn={purchasedOn}
            onDone={() => setMode(null)}
          />
        </div>
      )}

      {freightCents > 0 && invoiceCents !== undefined && (
        <p className="border-b px-4 py-2 text-sm text-muted-foreground">
          Factura <span className="num font-mono text-foreground">{formatCents(invoiceCents)}</span> + transporte aparte{" "}
          <span className="num font-mono text-foreground">{formatCents(freightCents)}</span> ={" "}
          <span className="num font-mono text-foreground">{formatCents(totalCents)}</span>. Una sola transferencia puede cubrir todo.
        </p>
      )}
      {freightEditor && <div className="border-b p-4">{freightEditor}</div>}

      {movements.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">Todavía no hay pagos, créditos ni anticipos.</p>
      ) : (
        <ul className="divide-y">
          {movements.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 text-sm">
              <div className="flex min-w-0 flex-col">
                <span className="font-medium">
                  {isCheque(m) ? "Cheque posfechado" : MOVEMENT_LABEL[m.kind]}
                  <span className="num ml-2 font-normal text-muted-foreground">{formatIso(m.moved_on)}</span>
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {[
                    m.kind === "payment" && m.method ? PAY_METHODS[m.method as keyof typeof PAY_METHODS] ?? m.method : null,
                    m.bank,
                    m.kind === "credit" && m.due_on ? `${isCheque(m) ? "se cobra el" : "vence"} ${formatIso(m.due_on)}` : null,
                    m.kind === "advance" ? m.advance_ref : null,
                    m.kind === "credit_note" ? m.credit_note_ref : null,
                    m.kind === "discount" ? "no sale de bancos" : null,
                    m.reference ? `Ref. ${m.reference}` : null,
                    m.notes || null,
                  ].filter(Boolean).join(" · ") || "—"}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="num font-mono">{formatCents(m.amount_cents)}</span>
                {m.receipt_file_id && <ViewReceipt org={org} contractId={contractId} fileId={m.receipt_file_id} />}
                {canAct && (isCheque(m) ? <ChequeActions org={org} source="invoice" id={m.id} /> : <DeleteMovement org={org} contractId={contractId} id={m.id} />)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ViewReceipt({ org, contractId, fileId }: { org: string; contractId: string; fileId: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await getFileUrl(org, contractId, fileId, "view");
        setBusy(false);
        if (r.error || !r.url) return void toast.error(r.error ?? "No se pudo abrir el comprobante.");
        window.open(r.url, "_blank", "noopener");
      }}
    >
      {busy ? "Abriendo…" : "Comprobante"}
    </Button>
  );
}

function DeleteMovement({ org, contractId, id }: { org: string; contractId: string; id: string }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant={armed ? "destructive" : "ghost"}
      disabled={busy}
      onClick={() => {
        if (!armed) return setArmed(true);
        setBusy(true);
        startTransition(async () => {
          const r = await deletePurchaseMovement(org, contractId, id);
          setBusy(false);
          setArmed(false);
          if (r.error) toast.error(r.error);
        });
      }}
      onBlur={() => setArmed(false)}
    >
      {armed ? "Confirmar" : "Quitar"}
    </Button>
  );
}

// El mes anterior al de la fecha: con dos meses a la vista, el de la fecha queda a la derecha.
const monthBefore = (iso: string) => {
  const d = parseIsoDate(iso) ?? new Date();
  return new Date(d.getFullYear(), d.getMonth() - 1, 1);
};

const dateNoun = (kind: MovementKind) =>
  kind === "payment" ? "fecha de pago" : kind === "credit" ? "fecha del crédito" : kind === "discount" ? "fecha del descuento" : "fecha de aplicación";

function MovementForm({
  org, contractId, purchaseId, kind, pendingCents, advances, creditNotes, banks, onDone, flat, purchasedOn,
}: {
  // Emisión de la factura: de ella sale la fecha mínima del movimiento (ver movementMinDate).
  purchasedOn?: string;
  // flat: dentro de un cajón (una columna, sin tarjeta propia).
  flat?: boolean;
  org: string; contractId: string; purchaseId: string; kind: MovementKind; pendingCents: number;
  advances: AdvanceOption[]; creditNotes: CreditNoteOption[]; banks: BankOption[]; onDone: () => void;
}) {
  const minDate = movementMinDate(purchasedOn, kind);
  const [date, setDate] = useState(() => {
    const today = todayEcuador();
    return minDate && today < minDate ? minDate : today;
  });
  const dateTooEarly = movementDateMessage(date, purchasedOn, kind);
  const minDay = minDate ? parseIsoDate(minDate) : undefined;
  // La fecha llega puesta en hoy, y casi nunca se registra el mismo día: hasta que la persona la elija (o la confirme, o salga
  // del comprobante) se avisa arriba, con el calendario a la vista.
  const [dateReviewed, setDateReviewed] = useState(false);
  const pickDate = (iso: string) => {
    setDate(iso);
    setDateReviewed(true);
  };
  const [due, setDue] = useState("");
  const [advanceId, setAdvanceId] = useState(advances[0]?.id ?? "");
  const advance = advances.find((a) => a.id === advanceId);
  // Por defecto, lo que falta de la factura (o, con un anticipo, lo que alcance).
  const [noteId, setNoteId] = useState(creditNotes[0]?.id ?? "");
  const note = creditNotes.find((n) => n.id === noteId);
  const suggested = kind === "advance" ? Math.min(pendingCents, advance?.remainingCents ?? 0) : kind === "credit_note" ? Math.min(pendingCents, note?.remainingCents ?? 0) : pendingCents;
  const [amount, setAmount] = useState(suggested > 0 ? centsToInput(suggested) : "");
  // Descuento al pagar: en porcentaje o en dólares (uno calcula el otro) sobre lo que falta de la factura; el pago baja en ese valor.
  const [pct, setPct] = useState("");
  const [disc, setDisc] = useState("");
  const base = pendingCents;
  const centsOf = (v: string) => { const c = parseCents(v); return c.ok ? c.cents : 0; };
  const onPct = (v: string) => {
    setPct(v);
    const p = parseDecimal(v);
    const cents = p === null || p < 0 || p > 100 ? 0 : Math.round((base * p) / 100);
    if (kind === "discount") setAmount(cents > 0 ? centsToInput(cents) : "");
    else {
      setDisc(cents > 0 ? centsToInput(cents) : "");
      setAmount(centsToInput(Math.max(0, base - cents)));
    }
  };
  const onDisc = (v: string) => {
    setDisc(v);
    const cents = centsOf(v);
    setPct(base > 0 && cents > 0 ? String(Math.round((cents / base) * 10000) / 100).replace(".", ",") : "");
    setAmount(centsToInput(Math.max(0, base - cents)));
  };
  const onDiscountAmount = (v: string) => {
    setAmount(v);
    const cents = centsOf(v);
    setPct(base > 0 && cents > 0 ? String(Math.round((cents / base) * 10000) / 100).replace(".", ",") : "");
  };
  const discountCents = kind === "payment" ? centsOf(disc) : 0;
  // Campos que el comprobante puede completar.
  const [bankId, setBankId] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  // Comprobante de pago: se guarda como archivo del movimiento y, si es una imagen, se leen sus datos.
  const [receipt, setReceipt] = useState<File | null>(null);
  const receiptInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState<number | null>(null);
  const [state, setState] = useState<PaymentResult>();
  const [saving, setSaving] = useState(false);

  // Pegar el comprobante: con el botón (lee el portapapeles) o con Ctrl/⌘+V sobre el formulario si lo copiado es una imagen.
  async function pasteReceipt() {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (!type) continue;
        const blob = await item.getType(type);
        return void pickReceipt(new File([blob], `comprobante-${Date.now()}.${type.split("/")[1] || "png"}`, { type }));
      }
      toast.info("No hay una imagen en el portapapeles. Copia la imagen del comprobante e inténtalo nuevamente.");
    } catch {
      toast.error("No se pudo acceder al portapapeles. Use Ctrl/⌘+V sobre el formulario o seleccione el archivo.");
    }
  }
  function onPasteImage(e: React.ClipboardEvent) {
    const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith("image/"));
    if (!file || kind !== "payment") return;
    e.preventDefault();
    void pickReceipt(file.name && file.name !== "image.png" ? file : new File([file], `comprobante-${Date.now()}.png`, { type: file.type }));
  }

  async function pickReceipt(f: File | null) {
    if (!f) return setReceipt(null);
    if (f.size > MAX_FILE_BYTES) return void toast.error("El archivo supera los 15 MB.");
    if (!resolveMime(f.name, f.type)) return void toast.error("Adjunte el comprobante como imagen o PDF.");
    setReceipt(f);
    if (!f.type.startsWith("image/") || f.type === "image/heic") return;
    setReading(0);
    try {
      const { textFromImage } = await import("@/lib/ocr-engine");
      const data = parseReceipt(await textFromImage(f, (p) => setReading(Math.round(p * 100))));
      const got: string[] = [];
      if (data.amountCents && kind === "payment") { setAmount(centsToInput(data.amountCents)); got.push("valor"); }
      if (data.date) { pickDate(data.date); got.push("fecha"); }
      if (data.reference) { setReference(data.reference); got.push("N.º de comprobante"); }
      const bank = matchBank(data.accountDigits, banks);
      if (bank) { setBankId(bank); got.push("cuenta"); }
      const memo = [data.payee ? `A ${data.payee}` : "", data.reason ? `Motivo: ${data.reason}` : ""].filter(Boolean).join(" · ");
      if (memo) { setNotes(memo.slice(0, 500)); got.push("observaciones"); }
      if (got.length) toast.success(`Datos extraídos del comprobante: ${got.join(", ")}.${data.reference ? "" : " No se identificó el N.º de comprobante: ingréselo manualmente."} Verifíquelos antes de guardar.`);
      else toast.info("No se pudieron extraer datos del comprobante. Ingréselos manualmente; el archivo se adjunta igualmente.");
    } catch {
      toast.info("No se pudo procesar el comprobante. Ingrese los datos manualmente; el archivo se adjunta igualmente.");
    } finally {
      setReading(null);
    }
  }
  const errors = state?.fields ?? {};

  return (
    <form
      noValidate
      onPaste={onPasteImage}
      className={cn("grid gap-4 [&_input]:bg-background", flat ? "grid-cols-1 sm:grid-cols-2" : "border bg-muted/30 p-4 md:grid-cols-3")}
      onSubmit={(e) => {
        e.preventDefault();
        if (saving) return;
        if (dateTooEarly) {
          setState({ fields: { moved_on: dateTooEarly } });
          return;
        }
        const data = new FormData(e.currentTarget);
        data.set("kind", kind);
        setSaving(true);
        startTransition(async () => {
          const r = kind === "credit_note" ? await applyCreditNote(org, contractId, purchaseId, data) : await addPurchaseMovement(org, contractId, purchaseId, data);
          const movementId = "id" in r ? (r.id as string | undefined) : undefined;
          if (r.ok && movementId && receipt) {
            const up = await uploadPurchaseFile(org, contractId, purchaseId, receipt);
            const link = up.id ? await attachPaymentReceipt(org, contractId, movementId, up.id) : { error: up.error };
            if (link.error) toast.error(`El pago fue registrado, pero no se pudo adjuntar el comprobante: ${link.error}`);
          }
          setSaving(false);
          setState(r);
          if (r.ok) {
            toast.success(`${MOVEMENT_LABEL[kind]} registrado correctamente.`);
            onDone();
          }
        });
      }}
    >
      {!dateReviewed && (
        <div role="alert" className="col-span-full flex flex-col gap-3 border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="flex min-w-0 flex-1 items-start gap-2">
              <HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
              <span>
                <strong className="font-semibold">Revisa la {dateNoun(kind)}.</strong> Está puesta la de hoy ({formatIso(date)}). Elige en el
                calendario el día en que realmente se hizo.
              </span>
            </p>
            <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => setDateReviewed(true)}>
              Sí, fue hoy
            </Button>
          </div>
          {/* Dos meses, el anterior y el actual, a todo el ancho del aviso (sin caja propia). */}
          <Calendar
            mode="single"
            locale={es}
            numberOfMonths={2}
            showOutsideDays={false}
            selected={parseIsoDate(date)}
            defaultMonth={monthBefore(date)}
            disabled={minDay ? { before: minDay } : undefined}
            onSelect={(d) => d && pickDate(toIsoDate(d))}
            className="bg-transparent p-0"
            classNames={{ root: "w-full", months: "relative flex flex-col gap-6 sm:flex-row" }}
          />
        </div>
      )}
      <FormField name="moved_on" label={kind === "payment" ? "Fecha de pago" : kind === "credit" ? "Fecha del crédito" : kind === "discount" ? "Fecha del descuento" : "Fecha de aplicación"} error={dateTooEarly ?? errors.moved_on}>
        {(a11y) => <DatePicker {...a11y} name="moved_on" value={date} onChange={pickDate} min={minDate ?? undefined} />}
      </FormField>
      <FormField
        name="amount"
        label={kind === "payment" ? "Valor pagado (USD, con IVA)" : kind === "discount" ? "Valor del descuento (USD, con IVA)" : "Valor (USD, con IVA)"}
        error={errors.amount}
        hint={kind === "payment" && discountCents > 0 ? `Saldo ${formatCents(base)} − descuento ${formatCents(discountCents)} = valor a pagar ${formatCents(Math.max(0, base - discountCents))}` : undefined}
      >
        {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={kind === "discount" ? onDiscountAmount : setAmount} />}
      </FormField>
      {kind === "payment" && (
        <FormField name="discount" label="Descuento obtenido (USD, opcional)" error={errors.discount} hint="Se registra como movimiento aparte: el pago más el descuento cubren el saldo de la factura.">
          {(a11y) => <MoneyInput {...a11y} name="discount" value={disc} onChange={onDisc} />}
        </FormField>
      )}
      {(kind === "payment" || kind === "discount") && (
        <FormField name="discount_pct" label={kind === "payment" ? "Descuento en % (opcional)" : "Descuento en %"} hint={`Se calcula sobre el saldo pendiente de la factura (${formatCents(base)}).`}>
          {(a11y) => <Input {...a11y} name="discount_pct" inputMode="decimal" maxLength={6} placeholder="10" value={pct} onChange={(e) => onPct(e.target.value)} className="font-mono" />}
        </FormField>
      )}
      {kind === "credit" && (
        <FormField name="due_on" label="Fecha de vencimiento" error={errors.due_on}>
          {(a11y) => <DatePicker {...a11y} name="due_on" value={due} onChange={setDue} />}
        </FormField>
      )}
      {kind === "payment" && (
        <>
          <FormField name="method" label="Forma de pago" error={errors.method}>
            {(a11y) => (
              <NativeSelect {...a11y} className="w-full" defaultValue="transfer">
                {Object.entries(PAY_METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </NativeSelect>
            )}
          </FormField>
          <FormField name="bank_account_id" label="Cuenta bancaria (opcional)" error={errors.bank_account_id}>
            {(a11y) => (
              <NativeSelect {...a11y} className="w-full" value={bankId} onChange={(e) => setBankId(e.target.value)}>
                <option value="">Sin cuenta bancaria</option>
                {banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </NativeSelect>
            )}
          </FormField>
        </>
      )}
      {kind === "advance" && (
        <FormField name="advance_id" label="Anticipo" error={errors.advance_id} hint={advance ? `Disponible ${formatCents(advance.remainingCents)}` : undefined}>
          {(a11y) => (
            <NativeSelect {...a11y} className="w-full" value={advanceId} onChange={(e) => setAdvanceId(e.target.value)}>
              {advances.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </NativeSelect>
          )}
        </FormField>
      )}
      {kind === "credit_note" && (
        <FormField name="credit_note_id" label="Nota de crédito" error={errors.credit_note_id} hint={note ? `Disponible ${formatCents(note.remainingCents)}` : undefined}>
          {(a11y) => (
            <NativeSelect {...a11y} className="w-full" value={noteId} onChange={(e) => { setNoteId(e.target.value); const n = creditNotes.find((x) => x.id === e.target.value); setAmount(centsToInput(Math.min(pendingCents, n?.remainingCents ?? 0))); }}>
              {creditNotes.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
            </NativeSelect>
          )}
        </FormField>
      )}
      {kind !== "credit_note" && (
        <FormField name="reference" label="N.º de comprobante (opcional)">
          {(a11y) => <Input {...a11y} maxLength={100} className="font-mono" value={reference} onChange={(e) => setReference(e.target.value)} />}
        </FormField>
      )}
      <FormField name="notes" label="Observaciones (opcional)" className={flat ? "col-span-full" : "md:col-span-2"}>
        {(a11y) => <Input {...a11y} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
      </FormField>
      {kind === "payment" && (
        <FormField
          name="receipt"
          label="Comprobante de pago (opcional)"
          className={flat ? "col-span-full" : "md:col-span-3"}
          hint="Adjunte o pegue (Ctrl/⌘+V) el comprobante de la transferencia, en imagen o PDF. Se guarda junto al pago; si es una imagen, se extraen valor, fecha, N.º de comprobante, cuenta y detalle."
        >
          {(a11y) => (
            <div className="flex flex-wrap items-center gap-3">
              <input
                {...a11y}
                ref={receiptInput}
                type="file"
                accept={FILE_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  void pickReceipt(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
              <Button type="button" variant="outline" disabled={saving || reading !== null} onClick={() => receiptInput.current?.click()}>
                <HugeiconsIcon icon={File01Icon} className="size-4" aria-hidden />
                Elegir archivo
              </Button>
              <Button type="button" variant="outline" disabled={saving || reading !== null} onClick={() => void pasteReceipt()} title="Pegar la imagen del comprobante copiada en el portapapeles">
                <HugeiconsIcon icon={ClipboardPasteIcon} className="size-4" aria-hidden />
                Pegar
              </Button>
              {reading !== null && <span className="num font-mono text-xs text-muted-foreground" role="status">Procesando comprobante… {reading}%</span>}
              {receipt && reading === null && (
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="truncate" title={receipt.name}>{receipt.name}</span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setReceipt(null)}>Quitar</Button>
                </span>
              )}
            </div>
          )}
        </FormField>
      )}
      {state?.error && <div className={flat ? "col-span-full" : "md:col-span-3"}><FieldError>{state.error}</FieldError></div>}
      <div className={cn("flex gap-2", flat ? "col-span-full" : "md:col-span-3")}>
        <Button type="submit" variant="brand" disabled={saving}>{saving ? "Guardando…" : "Guardar"}</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancelar</Button>
      </div>
    </form>
  );
}
