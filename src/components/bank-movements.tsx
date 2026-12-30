import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { BankAccountCard } from "@/components/bank-account-card";
import { BankImport } from "@/components/bank-import";
import { DeleteMovement } from "@/components/bank-delete";
import { ChequeActions } from "@/components/cheque-actions";
import { EntryLinks, LinkPanelProvider } from "@/components/bank-link-panel";
import { BankMovement } from "@/components/bank-entry";
import { DateRangeFilter } from "@/components/date-range-filter";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { HeaderAction, HeaderTitle } from "@/components/header-action";
import { BankMovementsSkeleton, BankStatsSkeleton } from "@/components/bank-movements-skeleton";
import { NavPending, PendingBody, PendingSwap } from "@/components/filter-pending";
import { ReconcileAll, ReconcileBar, ReconcileCheck, ReconcileProvider, ReconcileTableRow, type ReconcileRow } from "@/components/reconcile-toggle";
import { PageSection, STATS } from "@/components/page-section";
import { PagePagination } from "@/components/page-shortcuts";
import { PanelCard } from "@/components/panel-slots";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { entryShort, entryTone } from "@/lib/bank-entries";
import { TONE_DOT, TONE_TEXT, type Tone } from "@/lib/state-tone";
import { ACCOUNT_TYPES, embeddedName, type BankAccount, type MovementKind } from "@/lib/banks";
import { monthRange, resolveRange } from "@/lib/bank-range";
import { formatIso, todayEcuador } from "@/lib/dates";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, ok } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { getMyRole, getOrgId } from "@/lib/orgs";
import { readPage } from "@/lib/pagination";
import { legacyByEntry } from "@/lib/legacy-data";
import { PAY_METHODS } from "@/lib/payments";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

// Movimientos por página: un mes de una cuenta activa cabe casi siempre en una sola página (la función SQL topa en 200).
const MOVEMENTS_PAGE = 100;

type Props = { params: Promise<{ org: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const isoDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : "");

type Movement = {
  // cheque / advance_cheque: cheque posfechado sin cobrar (no mueve el saldo).
  kind: MovementKind | "cheque" | "advance_cheque";
  due_on?: string | null;
  id: string;
  on_date: string;
  concept: string;
  who: string;
  amount_cents: number;
  method: string | null;
  reference: string;
  notes: string;
  contract_id: string | null;
  contract_code: string;
  contract_name: string;
  purchase_id: string | null;
  entry_type: string | null;
  delta_cents: number;
  balance_cents: number;
  reconciled_at: string | null;
  // Lo enlazado: en un movimiento propio, lo repartido y a qué; en un pago, anticipo o gasto, lo cubierto con movimientos del banco.
  link_cents: number;
  link_label: string | null;
};
type View = {
  opening_cents: number;
  closing_cents: number;
  range_count: number;
  pending_count: number;
  pending_cents: number;
  done_count: number;
  // Falta mientras no se corra 20261229110000_bank_unlinked_filter.sql.
  unlinked_count?: number;
  // Falta mientras no se corra 20261229120000_postdated_cheques.sql.
  cheque_count?: number;
  count: number;
  out_cents: number;
  in_cents: number;
  current_cents: number;
  total_count: number;
  last_reconciled_on: string | null;
  rows: Movement[];
};
type State = "" | "pending" | "done" | "unlinked" | "cheques";
const isCheque = (r: Movement) => r.kind === "cheque" || r.kind === "advance_cheque";

// Un saldo negativo se escribe «−$296,62» (el formato de moneda del navegador lo deja como «$-296,62»).
const money = (c: number) => (c < 0 ? `−${formatCents(-c)}` : formatCents(c));

const KIND_LABEL: Record<Movement["kind"], string> = {
  cheque: "Cheque por cobrar",
  advance_cheque: "Cheque por cobrar",
  payment: "Pago factura",
  advance: "Anticipo",
  expense: "Gasto",
  collection: "Cobro",
  entry: "Movimiento",
  transfer_out: "Transf. enviada",
  transfer_in: "Transf. recibida",
};
const KIND_TONE: Record<Movement["kind"], Tone> = { cheque: "partial", advance_cheque: "partial", payment: "stock", advance: "running", expense: "pending", collection: "stock", entry: "pending", transfer_out: "partial", transfer_in: "partial" };

const tone = (r: Movement): Tone => (r.kind === "entry" ? entryTone(r.entry_type) : KIND_TONE[r.kind]);

// Un cheque por cobrar no se concilia: va en una fila corriente.
function MovementRow({ cheque, rowKey, className, children }: { cheque: boolean; rowKey: string; className: string; children: React.ReactNode }) {
  return cheque ? <TableRow className={className}>{children}</TableRow> : <ReconcileTableRow rowKey={rowKey} className={className}>{children}</ReconcileTableRow>;
}

function Stat({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className="flex min-h-24 min-w-0 flex-col justify-start gap-1">
      <dt className="caps text-muted-foreground">{label}</dt>
      <dd className={cn("num font-mono text-lg", strong && "font-semibold")}>{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

async function Movements({ params, searchParams }: Props) {
  await connection();
  const [{ org, id }, sp] = await Promise.all([params, searchParams]);
  const page = readPage(sp);
  const q = cleanSearch(first(sp.q));
  const rawFrom = isoDate(first(sp.desde));
  const rawTo = isoDate(first(sp.hasta));
  const rango = first(sp.rango) === "todo" ? "todo" : "";
  const rawState = first(sp.estado);
  const state: State = rawState === "pending" || rawState === "done" || rawState === "unlinked" || rawState === "cheques" ? rawState : "";
  // Con los años la cuenta junta muchos movimientos: sin fechas elegidas se abre el mes en curso (ver lib/bank-range.ts).
  const today = todayEcuador();
  let { from, to, defaulted } = resolveRange({ desde: rawFrom, hasta: rawTo, rango, state, today });

  // Todo se pide a la vez (antes era en cascada: organización → cuenta → responsable). RLS ya limita la cuenta a quien es miembro;
  // el responsable viene en la misma consulta y el rol se resuelve en paralelo.
  const supabase = await createClient();
  const fetchView = (f: string, t: string) =>
    supabase.rpc("bank_account_movements", {
      p_account_id: id,
      p_from: f || null,
      p_to: t || null,
      p_q: q,
      p_state: state,
      p_offset: (page - 1) * MOVEMENTS_PAGE,
      p_limit: MOVEMENTS_PAGE,
    });
  const rolePromise = getOrgId(org).then((orgId) => (orgId ? getMyRole(orgId) : null));
  const [accountRes, movementsRes, role] = await Promise.all([
    supabase.from("bank_accounts").select("id, bank, account_type, account_number, initial_cents, manager_id, contract_managers(name)").eq("id", id).maybeSingle(),
    fetchView(from, to),
    rolePromise,
  ]);
  const canEdit = role === "admin" || role === "operator";
  // Respaldo: si falla la consulta con el responsable embebido, se pide la cuenta sola y el nombre aparte.
  if (accountRes.error && !isSchemaError(accountRes.error)) {
    logDbError("bancos: cuenta con responsable", accountRes.error);
    const plain = await supabase.from("bank_accounts").select("id, bank, account_type, account_number, initial_cents, manager_id").eq("id", id).maybeSingle();
    if (!plain.error && plain.data) {
      const m = plain.data.manager_id ? (await supabase.from("contract_managers").select("name").eq("id", plain.data.manager_id).maybeSingle()).data : null;
      (accountRes as { data: unknown; error: unknown }).data = { ...plain.data, contract_managers: m ? { name: m.name } : null };
      (accountRes as { error: unknown }).error = null;
    }
  }
  if (accountRes.error) {
    logDbError("bancos: cuenta", accountRes.error);
    return <p role="alert" className="p-6 text-sm text-destructive">{isSchemaError(accountRes.error) ? SCHEMA_MESSAGE : "No se pudo cargar la cuenta."}</p>;
  }
  ok("cuenta", accountRes);
  if (!accountRes.data) notFound();
  if (movementsRes.error) logDbError("bancos: movimientos", movementsRes.error);
  const account = accountRes.data as unknown as BankAccount & { contract_managers: { name: string } | { name: string }[] | null };
  ok("movimientos", movementsRes);
  let view = movementsRes.data as View | null;
  // Mes en curso vacío (por ejemplo, el día 1) pero la cuenta sí tiene movimientos: se abre el mes anterior y, si tampoco hay, todo.
  if (defaulted && view && Number(view.total_count) > 0 && Number(view.range_count) === 0) {
    const prev = monthRange(today, 1);
    const retry = await fetchView(prev.from, prev.to);
    const v = retry.data as View | null;
    if (!retry.error && v && Number(v.range_count) > 0) {
      ({ from, to } = prev);
      view = v;
    } else {
      const all = await fetchView("", "");
      if (!all.error && all.data) {
        from = "";
        to = "";
        defaulted = false;
        view = all.data as View;
      }
    }
  }
  if (movementsRes.error || !view) {
    return <p role="alert" className="p-6 text-sm text-destructive">{movementsRes.error && isSchemaError(movementsRes.error) ? SCHEMA_MESSAGE : "No se pudieron cargar los movimientos."}</p>;
  }

  const rows = view.rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents), delta_cents: Number(r.delta_cents), balance_cents: Number(r.balance_cents) }));
  const legacy = await legacyByEntry(supabase, rows.filter((r) => r.kind === "entry").map((r) => r.id));
  const count = Number(view.count);
  const filtered = Boolean(q || from || to || state);
  const hasMovements = Number(view.total_count) > 0;
  const base = `/${org}/bancos/${id}`;
  const keep: Record<string, string> = {
    ...(q ? { q } : {}),
    ...(from ? { desde: from } : {}),
    ...(to ? { hasta: to } : {}),
    ...(rango ? { rango } : {}),
    ...(state ? { estado: state } : {}),
  };
  // Al cambiar de pestaña solo viajan las fechas que la persona eligió; las de por defecto se vuelven a calcular para cada pestaña
  // («Sin conciliar», «Sin vincular» y «Cheques por cobrar» no llevan límite).
  const tabKeep: Record<string, string> = {
    ...(q ? { q } : {}),
    ...(rawFrom ? { desde: rawFrom } : {}),
    ...(rawTo ? { hasta: rawTo } : {}),
    ...(rango ? { rango } : {}),
  };
  const tabHref = (estado: State) => {
    const params = new URLSearchParams({ ...tabKeep });
    if (estado) params.set("estado", estado);
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  };
  const tabs: { key: State; label: string; count: number }[] = [
    { key: "", label: "Todos", count: Number(view.range_count) },
    { key: "pending", label: "Sin conciliar", count: Number(view.pending_count) },
    { key: "done", label: "Conciliados", count: Number(view.done_count) },
    ...(view.unlinked_count === undefined ? [] : [{ key: "unlinked" as const, label: "Sin vincular", count: Number(view.unlinked_count) }]),
    ...(view.cheque_count === undefined ? [] : [{ key: "cheques" as const, label: "Cheques por cobrar", count: Number(view.cheque_count) }]),
  ];
  const reconcileRows: ReconcileRow[] = rows.flatMap((r) => (r.kind === "cheque" || r.kind === "advance_cheque" ? [] : [{
    key: `${r.kind}:${r.id}`,
    kind: r.kind,
    id: r.id,
    amount_cents: r.amount_cents,
    reconciled: !!r.reconciled_at,
    assignable: r.kind === "entry" && r.delta_cents < 0 && !Number(r.link_cents ?? 0) && !legacy.has(r.id),
  }]));
  const range = from || to ? "del rango" : "de la cuenta";

  const manager = embeddedName(account.contract_managers);

  return (
    <NavPending>
      <HeaderTitle>Movimientos</HeaderTitle>
      {/* Un solo botón: abre la tabla de trabajo de la cuenta, con las mismas fechas y filtros de aquí, y desde ella se baja en Excel o PDF. */}
      {Number(view.total_count) > 0 && (
        <HeaderAction
          icon={Download01Icon}
          label="Exportar"
          title="Revisar los movimientos y descargarlos en Excel o PDF"
          secondary
          href={`${base}/ver${Object.keys(keep).length ? `?${new URLSearchParams(keep)}` : ""}`}
        />
      )}
      {canEdit && <BankImport org={org} accountId={id} accountNumber={account.account_number} />}
      {canEdit && <BankMovement org={org} accountId={id} />}
      {/* La cuenta en la columna de opciones: sus datos y el saldo actual. El detalle va en el contenido. */}
      <PanelCard
        head={null}
        body={
          <BankAccountCard
            bank={account.bank}
            number={account.account_number}
            type={ACCOUNT_TYPES[account.account_type] ?? account.account_type}
            owner={manager || undefined}
            balance={money(Number(view.current_cents))}
            negative={Number(view.current_cents) < 0}
          />
        }
      />
      <LinkPanelProvider org={org} accountId={id}>
      <ReconcileProvider
        barSlot
        key={`${page}|${q}|${from}|${to}|${state}`}
        org={org}
        accountId={id}
        rows={reconcileRows}
        canEdit={canEdit}
        toolbar={<DateRangeFilter from={from} to={to} />}
        tabs={{
          label: "Estado de los movimientos",
          activeKey: state || "all",
          items: tabs.map((t) => ({ key: t.key || "all", label: t.label, count: t.count })),
          hrefs: Object.fromEntries(tabs.map((t) => [t.key || "all", tabHref(t.key)])),
        }}
      >
      {/* La cuenta (quién es y cuánto tiene), luego los filtros, las cifras del rango y, abajo, el detalle. */}
      <PageSection className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b px-5 py-4">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="caps text-muted-foreground">{account.bank}</p>
            <p className="truncate font-mono text-lg leading-tight font-semibold">{account.account_number}</p>
            <p className="text-xs text-muted-foreground">
              {ACCOUNT_TYPES[account.account_type] ?? account.account_type}
              {manager && ` · Dueño: ${manager}`}
            </p>
          </div>
          <div className="text-right">
            <p className="caps text-muted-foreground">Saldo actual</p>
            <p className={cn("num font-mono text-2xl leading-tight font-semibold", Number(view.current_cents) < 0 && "text-destructive")}>
              {money(Number(view.current_cents))}
            </p>
          </div>
        </div>
      </PageSection>
      {/* Pestañas, fechas y conciliación: una sola fila fija sobre las cifras. */}
      <ReconcileBar />
      <PendingSwap fallback={<BankStatsSkeleton />}>
      <PageSection className="p-0">
        <dl className={cn(STATS, "auto-cols-[minmax(11rem,1fr)] grid-flow-col overflow-x-auto [scrollbar-width:none]")}>
          <Stat
            label={from ? `Saldo al ${formatIso(from)}` : "Saldo inicial"}
            value={money(Number(view.opening_cents))}
            hint={from ? "Al empezar el rango" : "Con el que se abrió la cuenta"}
          />
          <Stat label="Créditos" value={formatCents(Number(view.in_cents))} hint={filtered ? "Entradas, con estos filtros" : "Dinero que entró"} />
          <Stat
            label="Débitos"
            value={formatCents(Number(view.out_cents))}
            hint={`Salidas · ${count} ${count === 1 ? "movimiento" : "movimientos"}${filtered ? " con estos filtros" : ""}`}
          />
          <Stat
            label="Sin conciliar (neto)"
            value={money(Number(view.pending_cents))}
            hint={`${Number(view.pending_count)} ${Number(view.pending_count) === 1 ? "movimiento" : "movimientos"} ${range}`}
            strong
          />
          {/* Sin fecha «hasta», el saldo final es el saldo actual, que ya está arriba. */}
          {to && <Stat label={`Saldo al ${formatIso(to)}`} value={money(Number(view.closing_cents))} hint="Para cotejar con el estado de cuenta" />}
          <Stat
            label="Conciliado hasta"
            value={view.last_reconciled_on ? formatIso(view.last_reconciled_on) : "—"}
            hint={`${Number(view.total_count)} ${Number(view.total_count) === 1 ? "movimiento" : "movimientos"} en la cuenta`}
          />
        </dl>
      </PageSection>
      </PendingSwap>

      <SearchBar>
        <UrlSearch q={q} label="Buscar movimientos" placeholder="Buscar por proveedor, factura, referencia, cuenta, proceso o monto" />
      </SearchBar>
      <PageSection className="p-0">
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-px"><ReconcileAll /></TableHead>
                  <TableHead className="w-px"><span className="sr-only">Eliminar</span></TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Detalle</TableHead>
                  <TableHead>Proveedor / cliente</TableHead>
                  <TableHead>Proceso</TableHead>
                  <TableHead>Forma de pago</TableHead>
                  <TableHead className="text-right">Débito</TableHead>
                  <TableHead className="text-right">Crédito</TableHead>
                  <TableHead className="text-right">Saldo</TableHead>
                </TableRow>
              </TableHeader>
              <PendingBody cols={11} empty={rows.length === 0 ? (<>
          {hasMovements ? (
            <EmptyState fill image={NO_RESULTS_IMAGE}>
              Ningún movimiento coincide con los filtros{defaulted ? ` del mes actual. Usa «Quitar fechas» para ver todo el historial` : ""}.
            </EmptyState>
          ) : (
            <EmptyState fill image="File Cabinet ">
              Esta cuenta todavía no tiene movimientos. Aparecen aquí los pagos de facturas, los anticipos, los gastos, los cobros de procesos, las transferencias y los movimientos que registres o importes del estado de cuenta.
            </EmptyState>
          )}
</>) : undefined}>
                {rows.map((r) => (
                  <MovementRow key={`${r.kind}:${r.id}`} rowKey={`${r.kind}:${r.id}`} cheque={isCheque(r)} className={cn("border-b align-top last:border-b-0 hover:bg-accent/60", r.reconciled_at && "bg-muted/30 text-muted-foreground", isCheque(r) && "bg-amber-500/5")}>
                    <TableCell>
                      {!isCheque(r) && (
                        <ReconcileCheck
                          rowKey={`${r.kind}:${r.id}`}
                          reconciled={!!r.reconciled_at}
                          at={r.reconciled_at ? formatIso(r.reconciled_at.slice(0, 10)) : null}
                        />
                      )}
                    </TableCell>
                    <TableCell className="w-px px-0">
                      {canEdit && !r.reconciled_at && (r.kind === "entry" || r.kind === "transfer_out" || r.kind === "transfer_in") && (
                        <DeleteMovement org={org} id={r.id} kind={r.kind === "entry" ? "entry" : "transfer"} />
                      )}
                    </TableCell>
                    <TableCell className="num whitespace-nowrap">{formatIso(r.on_date)}</TableCell>
                    <TableCell className="w-px whitespace-nowrap">
                      <span className={cn("inline-flex items-center gap-2 text-xs font-medium whitespace-nowrap", TONE_TEXT[tone(r)])}>
                        <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", TONE_DOT[tone(r)])} />
                        {r.kind === "entry" ? entryShort(r.entry_type) : KIND_LABEL[r.kind]}
                      </span>
                    </TableCell>
                    <TableCell className="min-w-48">
                      {r.reference && <p className="num font-mono text-sm font-semibold" title="N.º de comprobante">{r.reference}</p>}
                      {r.purchase_id ? (
                        <Link href={`/${org}/contratos/${r.contract_id}/compras/${r.purchase_id}`} className="underline-offset-4 hover:underline">{r.concept}</Link>
                      ) : r.kind === "collection" && r.contract_id ? (
                        <Link href={`/${org}/contratos/${r.contract_id}`} className="underline-offset-4 hover:underline">{r.concept}</Link>
                      ) : r.kind === "expense" && r.contract_id ? (
                        <Link href={`/${org}/contratos/${r.contract_id}/gastos?${new URLSearchParams({ q: r.concept })}`} className="underline-offset-4 hover:underline">{r.concept}</Link>
                      ) : (
                        r.concept
                      )}
                      {isCheque(r) && (
                        <div className="mt-1 flex flex-col gap-2">
                          <p className="text-xs text-amber-700 dark:text-amber-400">
                            <span className="num font-mono font-semibold">{formatCents(r.amount_cents)}</span> · se cobra el {r.due_on ? formatIso(r.due_on) : "—"} · todavía no resta del saldo
                          </p>
                          {canEdit && <ChequeActions org={org} source={r.kind === "cheque" ? "invoice" : "advance"} id={r.id} />}
                        </div>
                      )}
                      {r.notes && <p className="max-w-80 whitespace-pre-wrap break-words text-xs text-muted-foreground">{r.notes}</p>}
                      {r.kind !== "entry" && Number(r.link_cents ?? 0) > 0 && (
                        <p className="text-xs text-muted-foreground">↳ Cubierto con movimientos del banco: <span className="num font-mono">{formatCents(Number(r.link_cents))}</span></p>
                      )}
                    </TableCell>
                    <TableCell className="min-w-40">
                      {r.who || "—"}
                      {r.kind === "entry" && (
                        <EntryLinks
                          direction={r.delta_cents > 0 ? "in" : "out"}
                          legacy={legacy.get(r.id)?.name}
                          entryId={r.id}
                          concept={r.concept}
                          who={r.who}
                          date={r.on_date}
                          amountCents={Number(r.amount_cents)}
                          linkedCents={Number(r.link_cents ?? 0)}
                          label={r.link_label}
                          canLink={canEdit}
                        />
                      )}
                    </TableCell>
                    <TableCell className="min-w-40">
                      {r.contract_id ? (
                        <Link href={`/${org}/contratos/${r.contract_id}`} className="underline-offset-4 hover:underline">
                          <span className="font-mono text-xs">{r.contract_code}</span>
                          <span className="block max-w-56 truncate text-xs text-muted-foreground" title={r.contract_name}>{r.contract_name}</span>
                        </Link>
                      ) : legacy.has(r.id) ? (
                        <span className="block max-w-56 truncate text-xs" title={legacy.get(r.id)!.name}>
                          <span className="block text-muted-foreground">Proceso anterior</span>
                          {legacy.get(r.id)!.name}
                        </span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>{r.method ? (PAY_METHODS[r.method as keyof typeof PAY_METHODS] ?? r.method) : "—"}</TableCell>
                    <TableCell className="num whitespace-nowrap text-right">
                      {r.kind === "entry" && r.delta_cents <= 0 && Number(r.link_cents ?? 0) > 0 ? (
                        // Enlazado: el pago o gasto ya cuenta ese dinero en el saldo, así que aquí cuenta solo lo que quedó libre.
                        <span title="Lo enlazado ya cuenta en el pago, anticipo o gasto; aquí cuenta solo lo libre.">
                          <span className={cn(r.delta_cents === 0 && "line-through decoration-muted-foreground")}>{formatCents(r.amount_cents)}</span>
                          {r.delta_cents < 0 && <span className="block text-xs text-muted-foreground">cuenta {formatCents(-r.delta_cents)}</span>}
                        </span>
                      ) : r.delta_cents < 0 ? formatCents(r.amount_cents) : ""}
                    </TableCell>
                    <TableCell className="num whitespace-nowrap text-right text-success">{r.delta_cents > 0 ? formatCents(r.amount_cents) : ""}</TableCell>
                    <TableCell className={cn("num whitespace-nowrap text-right", r.balance_cents < 0 && "text-destructive")}>{money(r.balance_cents)}</TableCell>
                  </MovementRow>
                ))}
              </PendingBody>
            </Table>
          </>
        {/* La paginación va en la barra inferior (y, en móvil, al final de la página). */}
        <PagePagination basePath={base} page={page} total={count} params={keep} size={MOVEMENTS_PAGE} />
      </PageSection>
      <p className="max-w-4xl px-5 py-4 text-xs leading-relaxed text-muted-foreground">
        Marca los movimientos que ya cuadran con el banco y pulsa «Conciliar». El saldo parte del saldo inicial, suma cada entrada y resta cada salida en orden de fecha; no cambia al filtrar. «Sin conciliar» es el efecto neto de lo del
        rango que todavía no marcaste. Los pagos en efectivo o sin cuenta no aparecen aquí.
      </p>
      </ReconcileProvider>
      </LinkPanelProvider>
    </NavPending>
  );
}

export function BankMovementsPage(props: Props) {
  return (
    <>
      <h1 className="sr-only">Movimientos de la cuenta</h1>
      <Suspense fallback={<BankMovementsSkeleton />}>
        <Movements {...props} />
      </Suspense>
    </>
  );
}
