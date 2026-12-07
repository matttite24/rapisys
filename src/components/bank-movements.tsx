import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { PencilEdit01Icon } from "@hugeicons/core-free-icons";
import { BankAccountCard } from "@/components/bank-account-card";
import { BankTransfer, DeleteTransfer } from "@/components/bank-transfer";
import { DateRangeFilter } from "@/components/date-range-filter";
import { EmptyState, NO_RESULTS_IMAGE } from "@/components/empty-state";
import { HeaderAction, HeaderTitle } from "@/components/header-action";
import { PageLoading } from "@/components/page-loading";
import { ReconcileAll, ReconcileCheck, ReconcileProvider, type ReconcileRow } from "@/components/reconcile-toggle";
import { PageSection, STATS } from "@/components/page-section";
import { PagePagination } from "@/components/page-shortcuts";
import { PanelCard } from "@/components/panel-slots";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { ACCOUNT_TYPES, embeddedName, type BankAccount, type MovementKind } from "@/lib/banks";
import { formatIso } from "@/lib/dates";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, ok } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { getMyRole, getOrgId } from "@/lib/orgs";
import { PAGE_SIZE, readPage } from "@/lib/pagination";
import { PAY_METHODS } from "@/lib/payments";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

type Props = { params: Promise<{ org: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const isoDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : "");

type Movement = {
  kind: MovementKind;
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
  delta_cents: number;
  balance_cents: number;
  reconciled_at: string | null;
};
type View = {
  opening_cents: number;
  closing_cents: number;
  range_count: number;
  pending_count: number;
  pending_cents: number;
  done_count: number;
  count: number;
  out_cents: number;
  in_cents: number;
  current_cents: number;
  total_count: number;
  all_pending_count: number;
  all_pending_cents: number;
  last_reconciled_on: string | null;
  rows: Movement[];
};
type State = "" | "pending" | "done";

// Un saldo negativo se escribe «−$296,62» (el formato de moneda del navegador lo deja como «$-296,62»).
const money = (c: number) => (c < 0 ? `−${formatCents(-c)}` : formatCents(c));

const KIND_LABEL: Record<MovementKind, string> = {
  payment: "Pago de factura",
  advance: "Anticipo",
  expense: "Gasto",
  collection: "Cobro de proceso",
  transfer_out: "Transferencia enviada",
  transfer_in: "Transferencia recibida",
};
const KIND_TONE = { payment: "stock", advance: "running", expense: "pending", collection: "stock", transfer_out: "partial", transfer_in: "partial" } as const;

function Stat({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className="flex min-h-24 min-w-0 flex-col justify-center gap-1">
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
  const from = isoDate(first(sp.desde));
  const to = isoDate(first(sp.hasta));
  const rawState = first(sp.estado);
  const state: State = rawState === "pending" || rawState === "done" ? rawState : "";

  // Todo se pide a la vez (antes era en cascada: organización → cuenta → responsable). RLS ya limita la cuenta a quien es miembro;
  // el responsable viene en la misma consulta y el rol se resuelve en paralelo.
  const supabase = await createClient();
  const rolePromise = getOrgId(org).then((orgId) => (orgId ? getMyRole(orgId) : null));
  const [accountRes, movementsRes, role, accountsRes] = await Promise.all([
    supabase.from("bank_accounts").select("id, bank, account_type, account_number, initial_cents, manager_id, contract_managers(name)").eq("id", id).maybeSingle(),
    supabase.rpc("bank_account_movements", {
      p_account_id: id,
      p_from: from || null,
      p_to: to || null,
      p_q: q,
      p_state: state,
      p_offset: (page - 1) * PAGE_SIZE,
      p_limit: PAGE_SIZE,
    }),
    rolePromise,
    supabase.from("bank_accounts").select("id, bank, account_number").order("bank").order("account_number").limit(200),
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
  const view = movementsRes.data as View | null;
  if (movementsRes.error || !view) {
    return <p role="alert" className="p-6 text-sm text-destructive">{movementsRes.error && isSchemaError(movementsRes.error) ? SCHEMA_MESSAGE : "No se pudieron cargar los movimientos."}</p>;
  }

  const rows = view.rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents), delta_cents: Number(r.delta_cents), balance_cents: Number(r.balance_cents) }));
  const accountOptions = ((accountsRes.data ?? []) as { id: string; bank: string; account_number: string }[]).map((a) => ({
    id: a.id,
    label: `${a.bank} · ${a.account_number}`,
  }));
  const count = Number(view.count);
  const filtered = Boolean(q || from || to || state);
  const base = `/${org}/bancos/${id}`;
  const keep: Record<string, string> = {
    ...(q ? { q } : {}),
    ...(from ? { desde: from } : {}),
    ...(to ? { hasta: to } : {}),
    ...(state ? { estado: state } : {}),
  };
  const tabHref = (estado: State) => {
    const params = new URLSearchParams({ ...keep });
    params.delete("page");
    if (estado) params.set("estado", estado);
    else params.delete("estado");
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  };
  const tabs: { key: State; label: string; count: number }[] = [
    { key: "", label: "Todos", count: Number(view.range_count) },
    { key: "pending", label: "Sin conciliar", count: Number(view.pending_count) },
    { key: "done", label: "Conciliados", count: Number(view.done_count) },
  ];
  const reconcileRows: ReconcileRow[] = rows.map((r) => ({
    key: `${r.kind}:${r.id}`,
    kind: r.kind,
    id: r.id,
    amount_cents: r.amount_cents,
    reconciled: !!r.reconciled_at,
  }));
  const range = from || to ? "del rango" : "de la cuenta";

  const manager = embeddedName(account.contract_managers);

  return (
    <>
      <HeaderAction icon={PencilEdit01Icon} label="Editar cuenta" href={`${base}/editar`} secondary />
      <HeaderTitle>Movimientos</HeaderTitle>
      {canEdit && <BankTransfer org={org} accountId={id} accounts={accountOptions} />}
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
      {/* Los datos de la cuenta y su saldo actual están en la columna de opciones; aquí va todo el detalle. */}
      <PageSection className="p-0">
        <dl className={cn(STATS, "auto-cols-[minmax(11rem,1fr)] grid-flow-col overflow-x-auto [scrollbar-width:none]")}>
          <Stat label={from ? `Saldo al ${formatIso(from)}` : "Saldo inicial"} value={money(Number(view.opening_cents))} />
          <Stat label="Entradas" value={formatCents(Number(view.in_cents))} />
          <Stat
            label="Salidas"
            value={formatCents(Number(view.out_cents))}
            hint={`${count} ${count === 1 ? "movimiento" : "movimientos"}${filtered ? " con estos filtros" : ""}`}
          />
          <Stat
            label="Sin conciliar (neto)"
            value={money(Number(view.pending_cents))}
            hint={`${Number(view.pending_count)} ${Number(view.pending_count) === 1 ? "movimiento" : "movimientos"} ${range}`}
            strong
          />
          {/* Sin fecha «hasta», el saldo final es el saldo actual, que ya está en la columna de opciones. */}
          {to && <Stat label={`Saldo al ${formatIso(to)}`} value={money(Number(view.closing_cents))} hint="Para cotejar con el estado de cuenta" />}
          <Stat
            label="Conciliado hasta"
            value={view.last_reconciled_on ? formatIso(view.last_reconciled_on) : "—"}
            hint={`${Number(view.total_count)} ${Number(view.total_count) === 1 ? "movimiento" : "movimientos"} en la cuenta`}
          />
        </dl>
      </PageSection>

      <SearchBar>
        <UrlSearch q={q} label="Buscar movimientos" placeholder="Buscar por proveedor, factura, referencia, cuenta, proceso o monto" />
      </SearchBar>
      <PageSection className="p-0">
        <div role="group" aria-label="Estado de conciliación" className="flex overflow-x-auto border-b bg-surface-strong/60 [scrollbar-width:none]">
          {tabs.map((t) => (
            <Link
              key={t.key || "todos"}
              href={tabHref(t.key)}
              aria-current={t.key === state ? "page" : undefined}
              className={cn(
                "-mb-px flex h-11 shrink-0 items-center gap-2 border-b-2 px-4 text-sm transition-colors",
                t.key === state ? "border-b-brand font-semibold text-foreground" : "border-b-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
              <span className="num bg-muted px-1.5 py-0.5 text-2xs leading-none text-muted-foreground">{t.count}</span>
            </Link>
          ))}
        </div>
        <ReconcileProvider
          key={`${page}|${q}|${from}|${to}|${state}`}
          org={org}
          accountId={id}
          rows={reconcileRows}
          canEdit={canEdit}
          toolbar={<DateRangeFilter from={from} to={to} />}
        >
        {rows.length === 0 ? (
          filtered ? (
            <EmptyState fill image={NO_RESULTS_IMAGE}>Ningún movimiento coincide con los filtros.</EmptyState>
          ) : (
            <EmptyState fill image="File Cabinet ">
              Esta cuenta todavía no tiene movimientos. Aparecen aquí los pagos de facturas, los anticipos, los gastos, los cobros de procesos y las transferencias que registres con esta cuenta.
            </EmptyState>
          )
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-px"><ReconcileAll /></TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Detalle</TableHead>
                  <TableHead>Proveedor / cliente</TableHead>
                  <TableHead>Proceso</TableHead>
                  <TableHead>Forma de pago</TableHead>
                  <TableHead className="text-right">Monto</TableHead>
                  <TableHead className="text-right">Saldo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={`${r.kind}:${r.id}`} className={cn("border-b align-top last:border-b-0 hover:bg-accent/60", r.reconciled_at && "bg-muted/30 text-muted-foreground")}>
                    <TableCell>
                      <ReconcileCheck
                        rowKey={`${r.kind}:${r.id}`}
                        reconciled={!!r.reconciled_at}
                        at={r.reconciled_at ? formatIso(r.reconciled_at.slice(0, 10)) : null}
                      />
                    </TableCell>
                    <TableCell className="num whitespace-nowrap">{formatIso(r.on_date)}</TableCell>
                    <TableCell><Badge variant={KIND_TONE[r.kind]}>{KIND_LABEL[r.kind]}</Badge></TableCell>
                    <TableCell className="min-w-48">
                      {r.purchase_id ? (
                        <Link href={`/${org}/contratos/${r.contract_id}/compras/${r.purchase_id}`} className="underline-offset-4 hover:underline">{r.concept}</Link>
                      ) : r.kind === "collection" && r.contract_id ? (
                        <Link href={`/${org}/contratos/${r.contract_id}`} className="underline-offset-4 hover:underline">{r.concept}</Link>
                      ) : r.kind === "expense" && r.contract_id ? (
                        <Link href={`/${org}/contratos/${r.contract_id}/gastos?${new URLSearchParams({ q: r.concept })}`} className="underline-offset-4 hover:underline">{r.concept}</Link>
                      ) : (
                        r.concept
                      )}
                      {r.reference && <p className="font-mono text-xs text-muted-foreground">Ref. {r.reference}</p>}
                      {r.notes && <p className="max-w-80 whitespace-pre-wrap break-words text-xs text-muted-foreground">{r.notes}</p>}
                      {canEdit && (r.kind === "transfer_out" || r.kind === "transfer_in") && <DeleteTransfer org={org} id={r.id} />}
                    </TableCell>
                    <TableCell>{r.who || "—"}</TableCell>
                    <TableCell className="min-w-40">
                      {r.contract_id ? (
                        <Link href={`/${org}/contratos/${r.contract_id}`} className="underline-offset-4 hover:underline">
                          <span className="font-mono text-xs">{r.contract_code}</span>
                          <span className="block max-w-56 truncate text-xs text-muted-foreground" title={r.contract_name}>{r.contract_name}</span>
                        </Link>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>{r.method ? (PAY_METHODS[r.method as keyof typeof PAY_METHODS] ?? r.method) : "—"}</TableCell>
                    <TableCell className="num whitespace-nowrap text-right">{r.delta_cents < 0 ? "−" : "+"}{formatCents(r.amount_cents)}</TableCell>
                    <TableCell className={cn("num whitespace-nowrap text-right", r.balance_cents < 0 && "text-destructive")}>{money(r.balance_cents)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        </ReconcileProvider>
        {/* La paginación va en la barra inferior (y, en móvil, al final de la página). */}
        <PagePagination basePath={base} page={page} total={count} params={keep} />
      </PageSection>
      <p className="px-4 py-3 text-xs text-muted-foreground">
        Aquí se ven los pagos de facturas, los anticipos, los gastos, los cobros de procesos y las transferencias de esta cuenta. El saldo parte del saldo inicial, resta cada salida y suma cada entrada,
        en orden de fecha; no cambia al filtrar. «Sin conciliar» es el efecto neto de lo del rango de fechas que todavía no marcaste. Los pagos en efectivo o sin cuenta no aparecen.
      </p>
    </>
  );
}

export function BankMovementsPage(props: Props) {
  return (
    <>
      <h1 className="sr-only">Movimientos de la cuenta</h1>
      <Suspense fallback={<PageLoading />}>
        <Movements {...props} />
      </Suspense>
    </>
  );
}
