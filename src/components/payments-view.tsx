import { ChequeActions } from "@/components/cheque-actions";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { DeleteAdvance } from "@/components/advance-dialog";
import { RegisterPayment } from "@/components/register-payment";
import { EmptyState } from "@/components/empty-state";
import { PaymentsLoading } from "@/components/payments-loading";
import { PageSection } from "@/components/page-section";
import { PageFigures } from "@/components/page-shortcuts";
import { Pager } from "@/components/pager";
import { SearchBar, UrlSearch } from "@/components/url-search";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getContract } from "@/lib/contract-data";
import { formatIso } from "@/lib/dates";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { PAGE_SIZE, readPage } from "@/lib/pagination";
import { PAY_METHODS, type PaymentKind, type PaymentRow } from "@/lib/payments";
import { createClient } from "@/lib/supabase/server";
import { cleanSearch } from "@/lib/search";

type Props = { params: Promise<{ org: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
type ByKind = Partial<Record<PaymentKind, { count: number; total_cents: number }>>;

async function Payments({ params, searchParams }: Props) {
  await connection();
  const [{ org, id }, sp] = await Promise.all([params, searchParams]);
  // Esta pantalla es solo la lista de anticipos; entrar sin tipo (o con uno que ya no existe aquí) lleva a Gastos, la otra pestaña.
  const kind = "advance" as const;
  if (first(sp.tipo) !== kind) redirect(`/${org}/contratos/${id}/gastos`);
  const page = readPage(sp);
  const q = cleanSearch(first(sp.q) ?? "").slice(0, 200);
  const supabase = await createClient();
  // Con búsqueda se usa la vista de anticipos que filtra por texto; sin ella, la de siempre (funciona aunque falte la migración nueva).
  const [found, { data, error }] = await Promise.all([
    getContract(org, id),
    q
      ? supabase.rpc("contract_advances_view", { p_contract_id: id, p_q: q, p_offset: (page - 1) * PAGE_SIZE, p_limit: PAGE_SIZE })
      : supabase.rpc("contract_payments_view", { p_contract_id: id, p_kind: kind, p_offset: (page - 1) * PAGE_SIZE, p_limit: PAGE_SIZE }),
  ]);
  if (!found) notFound();
  if (error || !data) {
    if (error) logDbError("pagos del proceso", error);
    return <div role="alert" className="p-6 text-sm text-destructive">{error && isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar los pagos. Actualiza la sección para reintentar."}</div>;
  }
  const view = data as { count: number; total_cents: number; by_kind?: ByKind; all_count?: number; all_total_cents?: number; expense_count?: number; rows: PaymentRow[] };
  const rows = view.rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents) }));
  const count = Number(view.count);
  const allCount = Number(view.all_count ?? view.count);
  const allTotal = Number(view.all_total_cents ?? view.total_cents);
  const base = `/${org}/contratos/${id}`;
  const canAct = found.c.status !== "new" && found.c.status !== "paid";

  // Cuentas de Bancos para el anticipo (solo si se puede registrar). Los proveedores se buscan al escribir.
  // Cheques de anticipo sin cobrar. Sin la migración la consulta falla y simplemente no se muestran.
  const { data: cheques } = await supabase.from("supplier_cheques").select("id, issued_on, due_on, amount_cents, reference, suppliers(name)").eq("contract_id", id).order("due_on").limit(200);
  const pending = (cheques ?? []) as unknown as { id: string; issued_on: string; due_on: string; amount_cents: number; reference: string; suppliers: { name: string } | null }[];

  const banks = canAct
    ? await supabase.from("bank_accounts").select("id, bank, account_number").eq("organization_id", found.orgId).order("bank").limit(200)
    : { data: [] };

  return (
    <>
      {canAct && (
        <RegisterPayment
          org={org}
          contractId={id}
          initialKind="advance"
          banks={((banks.data ?? []) as { id: string; bank: string; account_number: string }[]).map((b) => ({ id: b.id, label: `${b.bank} · ${b.account_number}` }))}
        />
      )}
      <PageFigures figures={[
        { label: allCount === 1 ? "Anticipo" : "Anticipos", value: q ? `${count} de ${allCount}` : String(allCount) },
        { label: "Total", value: formatCents(allTotal) },
        ...(q ? [{ label: "Total de anticipos mostrados", value: formatCents(Number(view.total_cents)) }] : []),
      ]} />
      {pending.length > 0 && (
        <PageSection className="p-0">
          <p className="caps border-b px-4 py-2 text-muted-foreground">Cheques posfechados por cobrar</p>
          <ul className="divide-y">
            {pending.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">{c.suppliers?.name ?? "—"}</span>
                  <span className="block text-xs text-muted-foreground">Cheque {c.reference} · emitido {formatIso(c.issued_on)} · se cobra el {formatIso(c.due_on)}</span>
                </span>
                <span className="flex flex-wrap items-center gap-3">
                  <span className="num font-mono">{formatCents(Number(c.amount_cents))}</span>
                  {canAct && <ChequeActions org={org} source="advance" id={c.id} />}
                </span>
              </li>
            ))}
          </ul>
        </PageSection>
      )}
      <PageSection className="p-0">
        {/* El buscador va en su fila, bajo las pestañas Gastos / Anticipos, como en Gastos. */}
        <SearchBar inline className="static z-auto">
          <UrlSearch q={q} label="Buscar anticipos" placeholder="Buscar por proveedor, referencia o notas" />
        </SearchBar>
        {/* Sin anticipos el encabezado de la tabla sigue a la vista y el aviso va centrado debajo. */}
        <div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Detalle</TableHead>
                  <TableHead>Proveedor</TableHead>
                  <TableHead>Forma de pago</TableHead>
                  <TableHead className="text-right">Monto</TableHead>
                  <TableHead className="w-px"><span className="sr-only">Acciones</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6} className="p-0 whitespace-normal">
                      <EmptyState image="File Cabinet " className="min-h-[calc(100svh-16rem)] justify-center py-8">
                        {allCount === 0
                          ? "Todavía no hay anticipos. Se registran cuando se le entrega dinero a un proveedor antes de tener su factura."
                          : <span role="status">Ningún anticipo coincide con la búsqueda.</span>}
                      </EmptyState>
                    </TableCell>
                  </TableRow>
                )}
                {rows.map((r) => (
                  <TableRow key={`${r.kind}:${r.id}`} className="border-b last:border-b-0 hover:bg-accent/60">
                    <TableCell className="num whitespace-nowrap">{formatIso(r.on_date)}</TableCell>
                    <TableCell className="min-w-48">
                      {r.concept}
                      {r.reference && <p className="font-mono text-xs text-muted-foreground">{r.reference}</p>}
                    </TableCell>
                    <TableCell>{r.who || "—"}</TableCell>
                    <TableCell>{r.method ? (PAY_METHODS[r.method as keyof typeof PAY_METHODS] ?? r.method) : "—"}</TableCell>
                    <TableCell className="num whitespace-nowrap text-right">{formatCents(r.amount_cents)}</TableCell>
                    <TableCell>{canAct ? <DeleteAdvance org={org} contractId={id} id={r.id} /> : null}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        <Pager basePath={`${base}/pagos`} page={page} total={count} size={PAGE_SIZE} params={{ tipo: kind, ...(q ? { q } : {}) }} />
      </PageSection>
      <p className="px-4 py-3 text-xs text-muted-foreground">
        Los anticipos no cambian la utilidad: el costo ya cuenta en la compra. Solo los gastos la restan. Los pagos y créditos de cada factura se gestionan en su pestaña Pagos.
      </p>
    </>
  );
}

export function PaymentsPage(props: Props) {
  return (
    <>
      <h1 className="sr-only">Pagos</h1>
      <Suspense fallback={<PaymentsLoading cols={6} />}>
        <Payments {...props} />
      </Suspense>
    </>
  );
}
