import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { PageFigures } from "@/components/page-shortcuts";
import { PageLoading } from "@/components/page-loading";
import { PageSection } from "@/components/page-section";
import { formatIso, todayEcuador } from "@/lib/dates";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import { getOrgId } from "@/lib/orgs";
import { debtTotals, netDebt, type DebtView } from "@/lib/supplier-debt";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

type Params = Promise<{ org: string }>;

const COLS = "grid grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))] items-center gap-x-4";
const money = "num text-right font-mono";

// Gestión de deuda: lo que se debe a cada proveedor (facturas por pagar, vencidas y próximo vencimiento) y su saldo
// en notas de crédito, con el detalle de las facturas de cada uno.
async function Debt({ params }: { params: Params }) {
  await connection();
  const { org } = await params;
  const orgId = await getOrgId(org);
  if (!orgId) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("supplier_debt_view", { p_org: orgId });
  if (error) {
    logDbError("proveedores: deuda", error);
    return <p role="alert" className="p-6 text-sm text-destructive">{isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo cargar la deuda con proveedores."}</p>;
  }
  const view = (data ?? { suppliers: [], notes_cents: 0 }) as DebtView;
  const totals = debtTotals(view);
  const today = todayEcuador();

  return (
    <>
      <PageFigures
        figures={[
          { label: "Por pagar", value: formatCents(totals.owed) },
          { label: "Vencido", value: formatCents(totals.overdue) },
          { label: "Notas de crédito", value: formatCents(totals.notes) },
          { label: "Neto", value: formatCents(totals.net) },
        ]}
      />
      <PageSection className="p-0">
        {view.suppliers.length === 0 ? (
          <EmptyState fill image="File Cabinet ">No debes nada a tus proveedores: todas las facturas están pagadas.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[56rem]">
              <div className={cn(COLS, "border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground")}>
                <span>Proveedor</span>
                <span className="text-right">Por pagar</span>
                <span className="text-right">Vencido</span>
                <span className="text-right">Próx. vencimiento</span>
                <span className="text-right">Notas de crédito</span>
                <span className="text-right">Neto</span>
              </div>
              {view.suppliers.map((s) => (
                <details key={s.supplier_id} className="group border-b last:border-b-0">
                  <summary className={cn(COLS, "cursor-pointer list-none px-4 py-3 text-sm hover:bg-accent/60 [&::-webkit-details-marker]:hidden")}>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{s.name ?? "—"}</span>
                      <span className="text-xs text-muted-foreground">{s.invoice_count} {s.invoice_count === 1 ? "factura" : "facturas"} · ver detalle</span>
                    </span>
                    <span className={money}>{formatCents(s.owed_cents)}</span>
                    <span className={cn(money, s.overdue_cents > 0 && "font-semibold text-destructive")}>{s.overdue_cents > 0 ? formatCents(s.overdue_cents) : "—"}</span>
                    <span className={cn(money, s.next_due && s.next_due < today && "text-destructive")}>{s.next_due ? formatIso(s.next_due) : "—"}</span>
                    <span className={money}>{s.notes_cents > 0 ? formatCents(s.notes_cents) : "—"}</span>
                    <span className={cn(money, "font-semibold")}>{formatCents(netDebt(s.owed_cents, s.notes_cents))}</span>
                  </summary>
                  <div className="border-t bg-muted/20 px-4 py-2">
                    <ul className="divide-y text-sm">
                      {s.invoices.map((i) => (
                        <li key={i.purchase_id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2">
                          <Link href={`/${org}/contratos/${i.contract_id}/compras/${i.purchase_id}`} className="flex min-w-0 flex-col underline-offset-4 hover:underline">
                            <span className="font-medium">Factura <span className="font-mono">{i.number}</span></span>
                            <span className="text-xs text-muted-foreground no-underline">{[i.contract_code, formatIso(i.purchased_on)].filter(Boolean).join(" · ")}</span>
                          </Link>
                          <span className="flex items-baseline gap-5 text-xs text-muted-foreground">
                            <span>Total <span className="num font-mono text-foreground">{formatCents(Number(i.payable_cents))}</span></span>
                            <span>Pagado <span className="num font-mono text-foreground">{formatCents(Number(i.paid_cents))}</span></span>
                            <span className={cn(i.due_on && i.due_on < today && "text-destructive")}>{i.due_on ? `${i.due_on < today ? "Venció" : "Vence"} ${formatIso(i.due_on)}` : "Sin vencimiento"}</span>
                            <span>Falta <span className="num font-mono text-sm font-medium text-foreground">{formatCents(Number(i.owed_cents))}</span></span>
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="pt-1 pb-2 text-xs">
                      <Link href={`/${org}/proveedores/${s.supplier_id}`} className="text-muted-foreground underline underline-offset-4 hover:text-foreground">Abrir ficha del proveedor</Link>
                    </p>
                  </div>
                </details>
              ))}
            </div>
          </div>
        )}
      </PageSection>
    </>
  );
}

export function SupplierDebtPage({ params }: { params: Params }) {
  return (
    <>
      <h1 className="sr-only">Gestión de deuda</h1>
      <Suspense fallback={<PageLoading />}>
        <Debt params={params} />
      </Suspense>
    </>
  );
}
