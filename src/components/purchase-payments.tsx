"use client";

import { startTransition, useState } from "react";
import { toast } from "sonner";
import { DatePicker } from "@/components/date-picker";
import { FormField } from "@/components/form-field";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { applyCreditNote } from "@/lib/credit-note-actions";
import { addPurchaseMovement, deletePurchaseMovement, type PaymentResult } from "@/lib/payment-actions";
import { MOVEMENT_LABEL, PAY_METHODS, invoiceBalance, type AdvanceOption, type BankOption, type CreditNoteOption, type Movement, type MovementKind } from "@/lib/payments";
import { formatIso, todayEcuador } from "@/lib/dates";
import { centsToInput, formatCents, parseCents, parseDecimal } from "@/lib/money";
import { cn } from "@/lib/utils";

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
}) {
  const [mode, setMode] = useState<MovementKind | null>(null);
  const bal = invoiceBalance(totalCents, movements);
  const part = "inline-flex items-baseline gap-1.5";

  return (
    <div className="flex flex-col">
      {/* Resumen y acciones en una sola barra: el total y lo que falta por pagar ya están arriba, en el resumen de la factura. */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b px-4 py-3">
        <p className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
          <span className={part}><span className="text-muted-foreground">Pagado</span><span className="num font-mono font-medium">{formatCents(bal.paid)}</span></span>
          {bal.discount > 0 && <span className={part}><span className="text-muted-foreground">Descuento</span><span className="num font-mono font-medium">{formatCents(bal.discount)}</span></span>}
          <span className={part}><span className="text-muted-foreground">A crédito</span><span className="num font-mono font-medium">{formatCents(bal.credit)}</span></span>
          <span className={part}>
            <span className="text-muted-foreground">Por registrar</span>
            <span className={cn("num font-mono", bal.pending > 0 ? "font-semibold" : "font-medium")}>{formatCents(bal.pending)}</span>
          </span>
        </p>
        {canAct && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={mode === "payment" ? "secondary" : "outline"} onClick={() => setMode(mode === "payment" ? null : "payment")}>Registrar pago</Button>
            <Button size="sm" variant={mode === "credit" ? "secondary" : "outline"} onClick={() => setMode(mode === "credit" ? null : "credit")}>Registrar a crédito</Button>
            <Button
              size="sm"
              variant={mode === "discount" ? "secondary" : "outline"}
              disabled={bal.pending <= 0}
              title={bal.pending <= 0 ? "La factura ya está cubierta" : "Descuento obtenido sin pago: baja lo que falta por registrar"}
              onClick={() => setMode(mode === "discount" ? null : "discount")}
            >
              Aplicar descuento
            </Button>
            <Button
              size="sm"
              variant={mode === "advance" ? "secondary" : "outline"}
              disabled={advances.length === 0}
              title={advances.length === 0 ? "No hay anticipos disponibles de este proveedor en el proceso" : undefined}
              onClick={() => setMode(mode === "advance" ? null : "advance")}
            >
              Aplicar anticipo
            </Button>
            <Button
              size="sm"
              variant={mode === "credit_note" ? "secondary" : "outline"}
              disabled={creditNotes.length === 0}
              title={creditNotes.length === 0 ? "Este proveedor no tiene notas de crédito con saldo. Se registran en Bodega → Proveedores." : undefined}
              onClick={() => setMode(mode === "credit_note" ? null : "credit_note")}
            >
              Usar nota de crédito
            </Button>
          </div>
        )}
      </div>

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
                  {MOVEMENT_LABEL[m.kind]}
                  <span className="num ml-2 font-normal text-muted-foreground">{formatIso(m.moved_on)}</span>
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {[
                    m.kind === "payment" && m.method ? PAY_METHODS[m.method as keyof typeof PAY_METHODS] ?? m.method : null,
                    m.bank,
                    m.kind === "credit" && m.due_on ? `vence ${formatIso(m.due_on)}` : null,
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
                {canAct && <DeleteMovement org={org} contractId={contractId} id={m.id} />}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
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

function MovementForm({
  org, contractId, purchaseId, kind, pendingCents, advances, creditNotes, banks, onDone,
}: {
  org: string; contractId: string; purchaseId: string; kind: MovementKind; pendingCents: number;
  advances: AdvanceOption[]; creditNotes: CreditNoteOption[]; banks: BankOption[]; onDone: () => void;
}) {
  const [date, setDate] = useState(todayEcuador);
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
  const [state, setState] = useState<PaymentResult>();
  const [saving, setSaving] = useState(false);
  const errors = state?.fields ?? {};

  return (
    <form
      noValidate
      className="grid gap-4 border bg-muted/30 p-4 md:grid-cols-3 [&_input]:bg-background"
      onSubmit={(e) => {
        e.preventDefault();
        if (saving) return;
        const data = new FormData(e.currentTarget);
        data.set("kind", kind);
        setSaving(true);
        startTransition(async () => {
          const r = kind === "credit_note" ? await applyCreditNote(org, contractId, purchaseId, data) : await addPurchaseMovement(org, contractId, purchaseId, data);
          setSaving(false);
          setState(r);
          if (r.ok) {
            toast.success(`${MOVEMENT_LABEL[kind]} registrado.`);
            onDone();
          }
        });
      }}
    >
      <FormField name="moved_on" label={kind === "credit" ? "Fecha del crédito" : "Fecha"} error={errors.moved_on}>
        {(a11y) => <DatePicker {...a11y} name="moved_on" value={date} onChange={setDate} />}
      </FormField>
      <FormField
        name="amount"
        label={kind === "payment" ? "Pago: lo que sale (USD, con IVA)" : kind === "discount" ? "Descuento (USD, con IVA)" : "Monto (USD, con IVA)"}
        error={errors.amount}
        hint={kind === "payment" && discountCents > 0 ? `Factura ${formatCents(base)} − descuento ${formatCents(discountCents)} = ${formatCents(Math.max(0, base - discountCents))}` : undefined}
      >
        {(a11y) => <MoneyInput {...a11y} name="amount" value={amount} onChange={kind === "discount" ? onDiscountAmount : setAmount} />}
      </FormField>
      {kind === "payment" && (
        <FormField name="discount" label="Descuento obtenido (USD, opcional)" error={errors.discount} hint="Se registra aparte: la factura queda cuadrada con el pago.">
          {(a11y) => <MoneyInput {...a11y} name="discount" value={disc} onChange={onDisc} />}
        </FormField>
      )}
      {(kind === "payment" || kind === "discount") && (
        <FormField name="discount_pct" label={kind === "payment" ? "o descuento en %" : "Descuento en %"} hint={`Sobre lo que falta de la factura (${formatCents(base)}).`}>
          {(a11y) => <Input {...a11y} name="discount_pct" inputMode="decimal" maxLength={6} placeholder="10" value={pct} onChange={(e) => onPct(e.target.value)} className="font-mono" />}
        </FormField>
      )}
      {kind === "credit" && (
        <FormField name="due_on" label="Vence el" error={errors.due_on}>
          {(a11y) => <DatePicker {...a11y} name="due_on" value={due} onChange={setDue} />}
        </FormField>
      )}
      {kind === "payment" && (
        <>
          <FormField name="method" label="Cómo se pagó" error={errors.method}>
            {(a11y) => (
              <NativeSelect {...a11y} className="w-full" defaultValue="transfer">
                {Object.entries(PAY_METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </NativeSelect>
            )}
          </FormField>
          <FormField name="bank_account_id" label="Cuenta de Bancos (opcional)" error={errors.bank_account_id}>
            {(a11y) => (
              <NativeSelect {...a11y} className="w-full" defaultValue="">
                <option value="">Sin cuenta (efectivo u otra)</option>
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
          {(a11y) => <Input {...a11y} maxLength={100} className="font-mono" />}
        </FormField>
      )}
      <FormField name="notes" label="Notas (opcional)" className="md:col-span-2">
        {(a11y) => <Input {...a11y} maxLength={500} />}
      </FormField>
      {state?.error && <div className="md:col-span-3"><FieldError>{state.error}</FieldError></div>}
      <div className="flex gap-2 md:col-span-3">
        <Button type="submit" variant="brand" disabled={saving}>{saving ? "Guardando…" : "Guardar"}</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancelar</Button>
      </div>
    </form>
  );
}
