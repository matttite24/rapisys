import { Suspense } from "react";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { DeleteAdvance } from "@/components/advance-dialog";
import { RegisterPayment } from "@/components/register-payment";
import { EmptyState } from "@/components/empty-state";
import { PageLoading } from "@/components/page-loading";
import { PageSection } from "@/components/page-section";
import { PageFigures } from "@/components/page-shortcuts";
import { PaymentTabs } from "@/components/payment-tabs";
import { Pager } from "@/components/pager";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getContract } from "@/lib/contract-data";
import { formatIso } from "@/lib/dates";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { PAGE_SIZE, readPage } from "@/lib/pagination";
import { PAY_METHODS, type PaymentKind, type PaymentRow } from "@/lib/payments";
import { createClient } from "@/lib/supabase/server";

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
  const supabase = await createClient();
  const [found, { data, error }] = await Promise.all([
    getContract(org, id),
    supabase.rpc("contract_payments_view", { p_contract_id: id, p_kind: kind, p_offset: (page - 1) * PAGE_SIZE, p_limit: PAGE_SIZE }),
  ]);
  if (!found) notFound();
  if (error || !data) {
    if (error) logDbError("pagos del proceso", error);
    return <div role="alert" className="p-6 text-sm text-destructive">{error && isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron cargar los pagos. Actualiza la sección para reintentar."}</div>;
  }
  const view = data as { count: number; total_cents: number; by_kind: ByKind; rows: PaymentRow[] };
  const rows = view.rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents) }));
  const count = Number(view.count);
  const base = `/${org}/contratos/${id}`;
  const canAct = found.c.status !== "new" && found.c.status !== "paid";

  // Cuentas de Bancos para el anticipo (solo si se puede registrar). Los proveedores se buscan al escribir.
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
      <PageFigures figures={[{ label: count === 1 ? "Anticipo" : "Anticipos", value: String(count) }, { label: "Total", value: formatCents(Number(view.total_cents)) }]} />
      <PaymentTabs base={base} active="advance" counts={{ expense: view.by_kind.expense?.count, advance: count }} />
      <PageSection className="p-0">
        {rows.length === 0 ? (
          <EmptyState fill image="File Cabinet ">
            Todavía no hay anticipos. Se registran cuando se le entrega dinero a un proveedor antes de tener su factura.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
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
        )}
        <Pager basePath={`${base}/pagos`} page={page} total={count} size={PAGE_SIZE} params={{ tipo: kind }} />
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
      <Suspense fallback={<PageLoading />}>
        <Payments {...props} />
      </Suspense>
    </>
  );
}
