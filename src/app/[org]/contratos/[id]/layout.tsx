import Link from "next/link";
import { Suspense } from "react";
import { buttonVariants } from "@/components/ui/button";
import { PageFooterActions } from "@/components/page-shortcuts";
import { HugeiconsIcon } from "@hugeicons/react";
import { Building03Icon, Clock01Icon } from "@hugeicons/core-free-icons";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { StatusControl } from "@/components/status-control";
import { ContractStatusCell } from "@/components/contract-status-cell";
import { HeaderSlot, HeaderTitle } from "@/components/header-action";
import { EditContract } from "@/components/edit-contract";
import { OnlyAtDetail } from "@/components/only-at-detail";
import { NavBadges } from "@/components/nav-badges";
import { PanelCard, PanelTop } from "@/components/panel-slots";
import { ProcessCard, ProcessHead, ProcessTail } from "@/components/process-card";
import { getContract } from "@/lib/contract-data";
import { finishBlocker } from "@/lib/contract-completion";
import { addDaysIso, daysLeft, formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

// Contadores del menú de opciones (listas, líneas, facturas, entregas, gastos y archivos), en una sola llamada.
async function ContractNavBadges({ id }: { id: string }) {
  await connection();
  const supabase = await createClient();
  const { data } = await supabase.rpc("contract_nav_counts", { p_contract_id: id });
  const counts = (data ?? {}) as Partial<Record<"lists" | "lines" | "purchases" | "deliveries" | "expenses" | "files", number>>;
  return (
    <NavBadges
      badges={{
        items: counts.lists ?? 0,
        abastecimiento: counts.lines ?? 0,
        compras: counts.purchases ?? 0,
        entregas: counts.deliveries ?? 0,
        pagos: counts.expenses ?? 0,
        archivos: counts.files ?? 0,
      }}
    />
  );
}

// Lo común a todas las partes del proceso: cliente y proceso, acciones del encabezado y datos de la columna de opciones
// (los contadores del menú cargan aparte; las partes del proceso se cambian desde esa columna; las migas las arma el encabezado).
async function ContractChrome({ params }: { params: LayoutProps<"/[org]/contratos/[id]">["params"] }) {
  await connection();
  const { org, id } = await params;
  const found = await getContract(org, id);
  if (!found) notFound();
  const { c } = found;

  const supabase = await createClient();
  const readyToCollect = c.status === (c.kind === "credit" ? "invoiced" : "pending_payment");
  const [{ data: client }, { count: deliveryCount }, blocker, { data: billing }, { data: bankRows }] = await Promise.all([
    supabase.from("clients").select("name").eq("id", c.client_id).maybeSingle(),
    // Solo el crédito necesita las entregas hechas (su estado y su tarjeta); los demás contadores del menú llegan aparte, al final.
    c.kind === "credit" ? supabase.from("deliveries").select("id", { count: "exact", head: true }).eq("contract_id", id) : Promise.resolve({ count: 0 }),
    c.status === "in_progress" ? finishBlocker(supabase, id) : Promise.resolve(null),
    // Proceso a crédito: no tiene monto de contrato; su monto es el valor final de lo entregado.
    c.kind === "credit" ? supabase.rpc("contract_billing_totals", { p_contract_id: id }) : Promise.resolve({ data: null }),
    // Cuentas de Bancos para registrar el cobro (solo cuando el proceso está a punto de cobrarse).
    readyToCollect ? supabase.from("bank_accounts").select("id, bank, account_number").eq("organization_id", c.organization_id).order("bank").limit(200) : Promise.resolve({ data: [] }),
  ]);

  const deliveries = Number(deliveryCount ?? 0);
  const credit = c.kind === "credit";
  const deliveryIso = credit ? null : addDaysIso(c.start_date, Number(c.term_days));
  const summary = {
    code: c.code as string,
    total: credit ? "—" : formatCents(Number(c.total_cents)),
    delivery: deliveryIso ? formatIso(deliveryIso) : "—",
  };
  // Monto que muestra la columna de opciones: en un proceso a crédito, lo entregado (valor final de las entregas).
  // Cobro: el monto del proceso (en crédito, el valor final de lo entregado) y las cuentas donde pudo entrar.
  const collect = {
    amountCents: credit ? Number((billing as { final_cents?: number } | null)?.final_cents ?? 0) : Number(c.total_cents),
    banks: ((bankRows ?? []) as { id: string; bank: string; account_number: string }[]).map((b) => ({ id: b.id, label: `${b.bank} · ${b.account_number}` })),
  };
  const amount = credit ? formatCents(Number((billing as { final_cents?: number } | null)?.final_cents ?? 0)) : summary.total;

  return (
    <>
      {/* Cliente y proceso: el encabezado los muestra, con las migas debajo, cuando la columna de opciones (con su tarjeta) está oculta. */}
      <HeaderTitle>
        {/* En escritorio, «cliente / proceso» en una línea; en el móvil, cliente arriba y proceso debajo. */}
        <span className="flex min-w-0 flex-col md:block">
          <span className="inline-flex max-w-full items-center gap-1.5 align-middle">
            <HugeiconsIcon icon={Building03Icon} className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{client?.name}</span>
          </span>
          <span aria-hidden className="mx-2 text-muted-foreground max-md:hidden">/</span>
          <span className="truncate text-foreground max-md:text-xs max-md:text-muted-foreground">{c.name}</span>
        </span>
      </HeaderTitle>
      {/* Historial de cambios: acceso secundario en la barra inferior (en el móvil, la pestaña ya no existe; se llega por esta barra de escritorio y por la dirección). */}
      <PageFooterActions desktopOnly>
        <Link href={`/${org}/contratos/${id}/historial`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <HugeiconsIcon icon={Clock01Icon} className="size-4" aria-hidden />
          Historial
        </Link>
      </PageFooterActions>
      <HeaderSlot>
        <OnlyAtDetail>
          {c.status !== "new" && (
            <div className="hidden items-center md:flex">
              <EditContract org={org} contractId={id} />
            </div>
          )}
          <div className="hidden items-center md:flex">
            <StatusControl org={org} contractId={id} status={c.status} kind={c.kind} deliveries={deliveries} summary={summary} blocker={blocker} collect={collect} inHeader />
          </div>
        </OnlyAtDetail>
      </HeaderSlot>
      {/* Contadores a la derecha de cada sección del menú: se cargan aparte y al final, sin hacer esperar al resto. */}
      <Suspense>
        <ContractNavBadges id={id} />
      </Suspense>
      {/* El proceso abierto en la columna de opciones: tipo y monto en la fila del encabezado, y debajo la tarjeta con el resto. */}
      <PanelCard
        head={<ProcessHead kind={c.kind} total={amount} />}
        tail={<ProcessTail status={c.status} kind={c.kind} deliveries={deliveries} delivery={summary.delivery} daysLeft={credit || (c.status !== "new" && c.status !== "in_progress") ? null : daysLeft(c.start_date, Number(c.term_days))} />}
        body={<ProcessCard code={c.code as string} name={c.name as string} client={client?.name} status={c.status} kind={c.kind} deliveries={deliveries} delivery={summary.delivery} daysLeft={credit || (c.status !== "new" && c.status !== "in_progress") ? null : daysLeft(c.start_date, Number(c.term_days))} />}
      />
      {/* Solo el menú móvil: en escritorio el estado y la fecha están en el encabezado. */}
      <PanelTop>
        <ContractStatusCell status={c.status} delivery={summary.delivery} kind={c.kind} deliveries={deliveries} />
      </PanelTop>
    </>
  );
}

export default function ContractLayout({ children, params }: LayoutProps<"/[org]/contratos/[id]">) {
  return (
    <>
      {/* El encabezado y el cambiador cargan aparte: la página no espera por ellos. */}
      <Suspense>
        <ContractChrome params={params} />
      </Suspense>
      {children}
    </>
  );
}
