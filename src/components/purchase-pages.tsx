import { TableSkeleton } from "@/components/table-skeleton";
import { FormLoading } from "@/components/form-loading";
import { fetchIn, ok, fetchAllRes } from "@/lib/db-error";
import { Badge } from "@/components/ui/badge";
import { purchaseState } from "@/lib/purchase-state";
import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageSection } from "@/components/page-section";
import { PageFigures } from "@/components/page-shortcuts";
import { AttachFiles } from "@/components/attach-files";
import { ItemEditButton } from "@/components/item-edit-drawer";
import { DeletePurchase, VoidReceipt } from "@/components/purchase-actions-ui";
import { PurchaseFreight } from "@/components/purchase-freight";
import { freightKindOf } from "@/lib/freight";
import { EditPurchaseInfo } from "@/components/purchase-info-edit";
import { NewPurchaseForm, PurchaseForm } from "@/components/purchase-form";
import type { DraftData } from "@/components/purchase-form-model";
import { XmlInfoList } from "@/components/xml-info";
import { ReceiveAll, ReceiveLine, ReceiveShortcuts } from "@/components/receive-controls";
import { CreateListFromPurchase } from "@/components/purchase-create-list";
import { PurchasePayments } from "@/components/purchase-payments";
import { purchaseCode } from "@/lib/purchase-code";
import { PurchaseList, type PurchaseListRow } from "@/components/purchase-list";
import { PurchaseTabs } from "@/components/purchase-tabs";
import { paymentState, type AdvanceOption, type BankOption, type CreditNoteOption, type Movement } from "@/lib/payments";
import { buttonVariants } from "@/components/ui/button";
import { ArrowLeft01Icon, ArrowRight01Icon, Upload01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { HeaderAction } from "@/components/header-action";
import { PurchasesExport } from "@/components/purchases-export";
import { RemnantsView, ServicesView } from "@/components/purchase-views";
import { ViewTabs } from "@/components/view-tabs";
import { readPage } from "@/lib/pagination";
import { getContract } from "@/lib/contract-data";
import { formatIso, todayEcuador } from "@/lib/dates";
import { centsToInput, formatCents, lineAmounts, vatOf } from "@/lib/money";
import { supplierDetails } from "@/lib/supplier-names";
import { monthLabel, monthOf } from "@/lib/months";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { finalUnitCost } from "@/lib/vat-cost";

type IdParams = Promise<{ org: string; id: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;
type PurchaseParams = Promise<{ org: string; id: string; purchaseId: string }>;

const NEW_BTN = (org: string, id: string) => (
  <Link href={`/${org}/contratos/${id}/compras/nueva`} className={cn(buttonVariants(), "h-8")}>
    Subir factura
  </Link>
);

// Lista de facturas de compra del proceso.
async function List({ params }: { params: IdParams }) {
  await connection();
  const [{ org, id }, supabase] = await Promise.all([params, createClient()]);

  // Primera ronda: todo lo que solo depende del proceso (antes el transporte, los proveedores y los pagos iban en rondas aparte).
  const [found, pRes, totRes, freightRes] = await Promise.all([
    getContract(org, id),
    fetchAllRes<Record<string, unknown>>("facturas", (from, to) =>
      supabase
        .from("purchases")
        .select("id, seq, number, supplier_id, purchased_on, period_on, status, freight_cents, freight_vat_rate")
        .eq("contract_id", id)
        .order("purchased_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to)),
    fetchAllRes<Record<string, unknown>>("totales de facturas", (from, to) =>
      supabase
        .from("purchase_totals")
        .select("purchase_id, lines, units, subtotal_cents, vat_cents, payable_cents, unassigned, received")
        .eq("contract_id", id)
        .order("purchase_id")
        .range(from, to)),
    // Transporte que viene como línea de la factura (con su IVA), por factura. El de «Añadir transporte» ya está en la factura.
    fetchAllRes<Record<string, unknown>>("transporte de facturas", (from, to) =>
      supabase
        .from("purchase_lines")
        .select("purchase_id, quantity, unit_cost_cents, line_total_cents, vat_rate, purchases!inner(contract_id)")
        .eq("is_freight", true)
        .eq("purchases.contract_id", id)
        .order("id")
        .range(from, to)),
  ]);
  if (!found) notFound();
  ok("facturas", pRes);
  const purchases = (pRes.data ?? []) as {
    id: string;
    seq: number;
    number: string | null;
    supplier_id: string | null;
    purchased_on: string; period_on: string | null;
    status: "draft" | "complete";
    freight_cents: number;
    freight_vat_rate: number;
  }[];
  ok("totales de facturas", totRes);

  ok("transporte de facturas", freightRes);
  const lineFreight = new Map<string, number>();
  for (const l of (freightRes.data ?? []) as { purchase_id: string; quantity: number; unit_cost_cents: number; line_total_cents: number | null; vat_rate: number }[]) {
    const base = l.line_total_cents ?? Number(l.quantity) * Number(l.unit_cost_cents);
    lineFreight.set(l.purchase_id, (lineFreight.get(l.purchase_id) ?? 0) + (base * (100 + Number(l.vat_rate))) / 100);
  }
  const totals = new Map(
    ((totRes.data ?? []) as {
      purchase_id: string;
      lines: number;
      units: number;
      subtotal_cents: number;
      vat_cents: number;
      payable_cents: number;
      unassigned: number;
      received: number;
    }[]).map((t) => [t.purchase_id, t]),
  );
  const canAct = found.c.status === "in_progress";

  // Segunda ronda, a la vez: los proveedores de las facturas y sus pagos, créditos y anticipos (para el estado de pago).
  const [supplier, { data: payRows }] = await Promise.all([
    supplierDetails(supabase, purchases.map((p) => p.supplier_id)),
    purchases.length
      ? supabase.from("purchase_payments").select("purchase_id, kind, amount_cents, due_on").in("purchase_id", purchases.map((p) => p.id)).limit(5000)
      : Promise.resolve({ data: [] }),
  ]);
  const byPurchase = new Map<string, { kind: Movement["kind"]; amount_cents: number; due_on: string | null }[]>();
  for (const r of (payRows ?? []) as { purchase_id: string; kind: Movement["kind"]; amount_cents: number; due_on: string | null }[]) {
    byPurchase.set(r.purchase_id, [...(byPurchase.get(r.purchase_id) ?? []), { kind: r.kind, amount_cents: Number(r.amount_cents), due_on: r.due_on }]);
  }
  const today = todayEcuador();

  const rows: PurchaseListRow[] = purchases.map((p) => {
    const t = totals.get(p.id);
    const draft = p.status === "draft";
    const total = t ? Number(t.payable_cents) : null;
    const pay = draft || !t ? null : paymentState(total ?? 0, byPurchase.get(p.id) ?? [], today);
    const reception = purchaseState(p.status, t);
    // Transporte que afecta el costo final: línea de transporte en la factura y/o valor aparte.
    const inInvoice = lineFreight.has(p.id);
    const apartCents = (Number(p.freight_cents) * (100 + Number(p.freight_vat_rate))) / 100;
    return {
      freight: freightKindOf(inInvoice, apartCents > 0),
      freightCents: Math.round((lineFreight.get(p.id) ?? 0) + apartCents),
      id: p.id,
      href: `/${org}/contratos/${id}/compras/${p.id}${draft ? "/editar" : ""}`,
      code: purchaseCode(p.seq),
      number: p.number ?? "Sin número",
      draft,
      receptionLabel: reception.label,
      receptionVariant: reception.variant,
      purchasedOn: p.purchased_on,
      period: p.period_on ? monthOf(p.period_on) : "",
      supplier: (p.supplier_id && supplier.get(p.supplier_id)?.name) || "",
      supplierRuc: (p.supplier_id && supplier.get(p.supplier_id)?.ruc) || "",
      lines: t ? Number(t.lines) : 0,
      units: t ? Number(t.units) : 0,
      received: t ? Number(t.received) : 0,
      unassigned: t ? Number(t.unassigned) : 0,
      totalCents: total,
      payLabel: pay?.label ?? null,
      payVariant: pay?.variant ?? null,
      dueOn: pay?.dueOn ?? null,
      owedCents: pay ? pay.owedCents : null,
      payHref: `/${org}/contratos/${id}/compras/${p.id}?vista=pagos`,
    };
  });

  return (
    <PageSection className="p-0">
      {canAct && <HeaderAction icon={Upload01Icon} label="Subir factura" href={`/${org}/contratos/${id}/compras/nueva`} />}
      {purchases.length > 0 && <PurchasesExport base={`/${org}/contratos/${id}`} />}
      {purchases.length === 0 ? (
        <div className="flex flex-col items-start gap-4 p-6">
          <p className="max-w-xl text-muted-foreground">
            Aún no hay facturas de compra en este proceso. Cada factura es de un proveedor: primero se guarda
            como borrador mientras la revisas y, al completarla, se asigna a las líneas de las listas desde Abastecimiento.
          </p>
          {canAct && NEW_BTN(org, id)}
        </div>
      ) : (
        <PurchaseList rows={rows} org={org} contractId={id} canAct={canAct} />
      )}
    </PageSection>
  );
}

type PurchaseView = "facturas" | "servicios" | "remanentes";

// La vista activa de Compras (la que dice ?vista=; sin ella, las facturas).
async function PurchaseViewBody({ params, searchParams }: { params: IdParams; searchParams: Search }) {
  await connection();
  const [{ org, id }, sp, supabase] = await Promise.all([params, searchParams, createClient()]);
  const raw = Array.isArray(sp.vista) ? sp.vista[0] : sp.vista;
  const view: PurchaseView = raw === "servicios" || raw === "remanentes" ? raw : "facturas";
  return view === "servicios" ? <ServicesView supabase={supabase} org={org} id={id} />
    : view === "remanentes" ? <RemnantsView supabase={supabase} org={org} id={id} page={readPage(sp)} />
    : <List params={params} />;
}

// Conteos de las pestañas: baratos, y no hacen esperar a nada (la fila se pinta ya y el número llega después). El de remanentes se
// calcula al abrir esa vista. Si un conteo falla, queda en 0.
function tabCounts(params: IdParams) {
  const counts = params.then(async ({ id }) => {
    // Leen la sesión: solo al pedir la página, nunca al prerenderizar (mientras tanto la pestaña se ve sin número).
    await connection();
    const supabase = await createClient();
    // Solo las consultas caen a 0 si fallan; la espera de connection() no se toca.
    return Promise.all([
      supabase.from("purchases").select("id", { count: "exact", head: true }).eq("contract_id", id),
      supabase.from("purchase_lines").select("id, purchases!inner(contract_id)", { count: "exact", head: true }).eq("purchases.contract_id", id).eq("is_service", true),
    ]).then(
      ([{ count: invoices }, { count: services }]) => ({ invoices: invoices ?? 0, services: services ?? 0 }),
      () => ({ invoices: 0, services: 0 }),
    );
  });
  return { invoices: counts.then((c) => c.invoices), services: counts.then((c) => c.services) };
}

// Compras en tres vistas: las facturas, los servicios cargados con ellas y lo comprado que no se asignó a ninguna línea (remanentes).
// La vista viaja en la dirección (?vista=); el servidor entrega solo la activa. Las pestañas quedan fijas: solo la tabla carga.
export function PurchaseListPage({ params, searchParams }: { params: IdParams; searchParams: Search }) {
  const counts = tabCounts(params);
  const views = [
    { key: "facturas", label: "Facturas", count: counts.invoices },
    { key: "servicios", label: "Servicios", count: counts.services },
    { key: "remanentes", label: "Remanentes" },
  ];
  return (
    <ViewTabs label="Vistas de compras" views={views}>
      <Suspense fallback={<TableSkeleton rows={8} cols={11} />}>
        <PurchaseViewBody params={params} searchParams={searchParams} />
      </Suspense>
    </ViewTabs>
  );
}

// Factura nueva.
async function NewForm({ params }: { params: IdParams }) {
  await connection();
  const { org, id } = await params;
  const found = await getContract(org, id);
  if (!found) notFound();
  if (found.c.status !== "in_progress") {
    return (
      <PageSection>
        <p className="max-w-xl text-muted-foreground">
          Las compras se registran cuando el proceso está <strong className="text-foreground">En ejecución</strong>.
        </p>
      </PageSection>
    );
  }
  const supabase = await createClient();
  const { data } = ok("proveedores", await supabase.from("suppliers").select("id, name").eq("organization_id", found.orgId).order("name"));
  return <NewPurchaseForm org={org} contractId={id} suppliers={(data ?? []) as { id: string; name: string }[]} />;
}

export function PurchaseNewPage({ params }: { params: IdParams }) {
  return (
    <>
      <h1 className="sr-only">Nueva factura de compra</h1>
      <Suspense fallback={<FormLoading />}>
        <NewForm params={params} />
      </Suspense>
    </>
  );
}

// Detalle de una factura completa: sus líneas y la recepción de cada una. Asignarla a líneas del proceso se hace
// desde Abastecimiento, no aquí.
const DETAIL_GRID = "grid grid-cols-2 items-center gap-1.5 lg:grid-cols-[1.5rem_8rem_minmax(14rem,1fr)_3.5rem_5.5rem_3rem_6rem_6rem_15rem]";
// Con transporte o descuento, una columna más: el costo real por unidad (con IVA, transporte y descuento).
const DETAIL_GRID_REAL = "grid grid-cols-2 items-center gap-1.5 lg:grid-cols-[1.5rem_8rem_minmax(14rem,1fr)_3.5rem_5.5rem_3rem_6rem_6rem_6.5rem_15rem]";

async function Detail({ params }: { params: PurchaseParams }) {
  await connection();
  const { org, id, purchaseId } = await params;
  const found = await getContract(org, id);
  if (!found) notFound();
  const supabase = await createClient();

  const { data: purchase } = ok("factura", await supabase
    .from("purchases")
    .select("id, seq, number, supplier_id, purchased_on, period_on, notes, status, xml_info, list_id, freight_cents, freight_vat_rate")
    .eq("id", purchaseId)
    .eq("contract_id", id)
    .maybeSingle());
  if (!purchase) notFound();
  const p = purchase as { freight_cents: number; freight_vat_rate: number; list_id: string | null; id: string; seq: number; number: string; supplier_id: string; purchased_on: string; period_on: string | null; notes: string | null; status: string; xml_info: Record<string, unknown> | null };
  if (p.status === "draft") redirect(`/${org}/contratos/${id}/compras/${purchaseId}/editar`);

  const [linesRes, supRes, filesRes] = await Promise.all([
    supabase
      .from("purchase_lines")
      .select("id, item_id, quantity, unit_cost_cents, line_total_cents, vat_rate, received_qty, xml_code, xml_description, new_part_number, is_freight, is_service, unit_freight_cents, net_unit_cost_cents")
      .eq("purchase_id", purchaseId)
      .order("position")
      .order("id"),
    supabase.from("suppliers").select("name, ruc").eq("id", p.supplier_id).maybeSingle(),
    supabase.from("contract_files").select("id", { count: "exact", head: true }).eq("contract_id", id).eq("source", "purchase").eq("source_id", purchaseId),
  ]);
  ok("líneas de la factura", linesRes);
  const lines = (linesRes.data ?? []) as {
    id: string;
    item_id: string | null;
    quantity: number;
    unit_cost_cents: number;
    line_total_cents: number | null;
    vat_rate: number;
    received_qty: number;
    xml_code: string | null;
    xml_description: string | null;
    new_part_number: string | null;
    is_freight: boolean;
    is_service: boolean;
    unit_freight_cents: number;
    net_unit_cost_cents: number | null;
  }[];

  const itemIds = [...new Set(lines.flatMap((l) => (l.item_id ? [l.item_id] : [])))];
  const productIds = lines.filter((l) => !l.is_freight).map((l) => l.id);
  // Dónde quedó lo que trae cada línea: asignado a líneas del proceso, por llegar sin reservar y libre en la bodega.
  const [{ data: itemRows }, { data: sourceRows }, { data: lotRows }] = await Promise.all([
    fetchIn<Record<string, unknown>>("productos de la factura", itemIds, (g) => supabase.from("items").select("id, name, sku, part_numbers").in("id", g)),
    fetchIn<Record<string, unknown>>("asignaciones de la factura", productIds, (g) => supabase.from("supply_sources").select("purchase_line_id, kind, quantity").in("purchase_line_id", g).limit(5000)),
    fetchIn<Record<string, unknown>>("lotes de la factura", productIds, (g) => supabase.from("stock_lots").select("purchase_line_id, remaining_qty").in("purchase_line_id", g).gt("remaining_qty", 0).limit(5000)),
  ]);
  const placed = new Map<string, { assigned: number; reserved: number; inStock: number }>();
  const slot = (id: string) => placed.get(id) ?? { assigned: 0, reserved: 0, inStock: 0 };
  for (const r of (sourceRows ?? []) as { purchase_line_id: string; kind: string; quantity: number }[]) {
    const t = slot(r.purchase_line_id);
    t.assigned += Number(r.quantity);
    if (r.kind === "compra") t.reserved += Number(r.quantity);
    placed.set(r.purchase_line_id, t);
  }
  for (const r of (lotRows ?? []) as { purchase_line_id: string; remaining_qty: number }[]) {
    const t = slot(r.purchase_line_id);
    t.inStock += Number(r.remaining_qty);
    placed.set(r.purchase_line_id, t);
  }
  const itemById = new Map(
    ((itemRows ?? []) as { id: string; name: string; sku: string | null; part_numbers: string[] }[]).map((i) => [i.id, i]),
  );

  const rows = lines.map((l) => {
    const base = lineAmounts(Number(l.quantity), Number(l.unit_cost_cents), Number(l.vat_rate));
    // Si la línea trae el subtotal exacto de la factura, ese manda.
    const a =
      l.line_total_cents === null
        ? base
        : { subtotal: Number(l.line_total_cents), vat: vatOf(Number(l.line_total_cents), Number(l.vat_rate)), total: Number(l.line_total_cents) + vatOf(Number(l.line_total_cents), Number(l.vat_rate)) };
    const item = l.item_id ? itemById.get(l.item_id) : undefined;
    // Código tal como vino en la factura; si no hay, el del producto.
    const code = l.new_part_number || l.xml_code || item?.part_numbers?.[0] || item?.sku || "";
    // Costo final por unidad: precio (con el descuento al pagar, si lo hubo) con IVA, más el transporte que le tocó.
    const real = Math.round(finalUnitCost(l.net_unit_cost_cents === null ? Number(l.unit_cost_cents) : Number(l.net_unit_cost_cents), Number(l.vat_rate), Number(l.unit_freight_cents)));
    const t = slot(l.id);
    const free = Math.max(0, Number(l.quantity) - Number(l.received_qty) - t.reserved) + t.inStock;
    return { l, a, item, code, real, assigned: t.assigned, free };
  });
  const subtotal = rows.reduce((s, r) => s + r.a.subtotal, 0);
  const vat = rows.reduce((s, r) => s + r.a.vat, 0);
  // Las líneas de transporte no son mercadería: no se reciben ni cuentan como productos.
  const productLines = lines.filter((l) => !l.is_freight);
  const received = productLines.some((l) => Number(l.received_qty) > 0);
  const pendingUnits = productLines.reduce((s, l) => s + Number(l.quantity) - Number(l.received_qty), 0);
  // Transporte que se reparte en el costo, con IVA: líneas de transporte de la factura + transporte aparte.
  const freightLines = rows.filter((r) => r.l.is_freight).reduce((t, r) => t + r.a.subtotal + r.a.vat, 0);
  const freightExtra = Number(p.freight_cents) + vatOf(Number(p.freight_cents), Number(p.freight_vat_rate));
  const freightTotal = freightLines + freightExtra;
  const canAct = found.c.status === "in_progress";
  const xml = p.xml_info
    ? {
        fileName: String(p.xml_info.file_name ?? ""),
        accessKey: String(p.xml_info.access_key ?? ""),
        authorization: String(p.xml_info.authorization ?? ""),
        authorizedAt: String(p.xml_info.authorized_at ?? ""),
        buyerRuc: String(p.xml_info.buyer_ruc ?? ""),
        buyerName: String(p.xml_info.buyer_name ?? ""),
        subtotalCents: Number(p.xml_info.subtotal_cents ?? 0),
        totalCents: Number(p.xml_info.total_cents ?? 0),
      }
    : null;
  const hint = "caps text-muted-foreground lg:hidden";

  // Pagos de la factura, anticipos disponibles de este proveedor en el proceso y cuentas de Bancos.
  const [movRes, advRes, bankRes, orgRes, noteRes] = await Promise.all([
    supabase
      .from("purchase_payments")
      .select("id, kind, amount_cents, moved_on, due_on, method, bank_account_id, advance_id, credit_note_id, reference, notes, receipt_file_id")
      .eq("purchase_id", purchaseId)
      .order("moved_on")
      .order("created_at"),
    supabase
      .from("supplier_advances")
      .select("id, paid_on, amount_cents, reference")
      .eq("contract_id", id)
      .eq("supplier_id", p.supplier_id)
      .order("paid_on")
      .limit(100),
    supabase.from("bank_accounts").select("id, bank, account_number").eq("organization_id", found.orgId).order("bank").limit(200),
    supabase.from("organizations").select("name").eq("id", found.orgId).maybeSingle(),
    // Notas de crédito del proveedor (de la organización, no del proceso).
    supabase.from("supplier_credit_notes").select("id, number, issued_on, amount_cents").eq("organization_id", found.orgId).eq("supplier_id", p.supplier_id).order("issued_on").limit(100),
  ]);
  const banks: BankOption[] = ((bankRes.data ?? []) as { id: string; bank: string; account_number: string }[]).map((b) => ({ id: b.id, label: `${b.bank} · ${b.account_number}` }));
  const bankLabel = new Map(banks.map((b) => [b.id, b.label]));
  const advRows = (advRes.data ?? []) as { id: string; paid_on: string; amount_cents: number; reference: string }[];
  // Cuánto se ha aplicado de cada anticipo, en cualquier factura.
  const noteRows = (noteRes.data ?? []) as { id: string; number: string; issued_on: string; amount_cents: number }[];
  // Lo ya aplicado de anticipos y notas de crédito: dos consultas independientes, van juntas.
  const [{ data: appliedRows }, { data: noteUsedRows }] = await Promise.all([
    advRows.length
      ? supabase.from("purchase_payments").select("advance_id, amount_cents").in("advance_id", advRows.map((a) => a.id))
      : Promise.resolve({ data: [] }),
    noteRows.length
      ? supabase.from("purchase_payments").select("credit_note_id, amount_cents").in("credit_note_id", noteRows.map((n) => n.id))
      : Promise.resolve({ data: [] }),
  ]);
  const applied = new Map<string, number>();
  for (const r of (appliedRows ?? []) as { advance_id: string; amount_cents: number }[]) applied.set(r.advance_id, (applied.get(r.advance_id) ?? 0) + Number(r.amount_cents));
  const advances: AdvanceOption[] = advRows
    .map((a) => ({ a, remaining: Number(a.amount_cents) - (applied.get(a.id) ?? 0) }))
    .filter((x) => x.remaining > 0)
    .map(({ a, remaining }) => ({ id: a.id, remainingCents: remaining, label: `${formatIso(a.paid_on)} · ${formatCents(Number(a.amount_cents))}${a.reference ? ` · ${a.reference}` : ""}` }));
  const noteUsed = new Map<string, number>();
  for (const r of (noteUsedRows ?? []) as { credit_note_id: string; amount_cents: number }[]) noteUsed.set(r.credit_note_id, (noteUsed.get(r.credit_note_id) ?? 0) + Number(r.amount_cents));
  const creditNotes: CreditNoteOption[] = noteRows
    .map((n) => ({ n, remaining: Number(n.amount_cents) - (noteUsed.get(n.id) ?? 0) }))
    .filter((x) => x.remaining > 0)
    .map(({ n, remaining }) => ({ id: n.id, remainingCents: remaining, label: `N.º ${n.number} · ${formatIso(n.issued_on)} · saldo ${formatCents(remaining)}` }));
  const noteRef = new Map(noteRows.map((n) => [n.id, `Nota de crédito N.º ${n.number}`]));
  const advanceRef = new Map(advRows.map((a) => [a.id, `Anticipo ${formatIso(a.paid_on)}`]));
  const movements: Movement[] = ((movRes.data ?? []) as { id: string; kind: Movement["kind"]; amount_cents: number; moved_on: string; due_on: string | null; method: string | null; bank_account_id: string | null; advance_id: string | null; credit_note_id: string | null; reference: string; notes: string; receipt_file_id: string | null }[]).map((m) => ({
    id: m.id, kind: m.kind, amount_cents: Number(m.amount_cents), moved_on: m.moved_on, due_on: m.due_on, method: m.method,
    bank: m.bank_account_id ? (bankLabel.get(m.bank_account_id) ?? null) : null,
    advance_ref: m.advance_id ? (advanceRef.get(m.advance_id) ?? "Anticipo") : null,
    credit_note_ref: m.credit_note_id ? (noteRef.get(m.credit_note_id) ?? "Nota de crédito") : null,
    reference: m.reference, notes: m.notes, receipt_file_id: m.receipt_file_id,
  }));

  // Lo que se paga por la compra (factura + transporte aparte) y cómo va: estado de pago, lo que falta y la recepción.
  const payable = subtotal + vat + freightExtra;
  const pay = paymentState(payable, movements.map((m) => ({ kind: m.kind, amount_cents: m.amount_cents, due_on: m.due_on })), todayEcuador());
  const totalUnits = productLines.reduce((s, l) => s + Number(l.quantity), 0);
  const receivedUnits = productLines.reduce((s, l) => s + Number(l.received_qty), 0);
  // La columna de costo final se ve cuando difiere del precio con IVA: hay transporte repartido o un descuento al pagar.
  const showReal = freightTotal > 0 || lines.some((l) => !l.is_freight && l.net_unit_cost_cents !== null);
  const grid = showReal ? DETAIL_GRID_REAL : DETAIL_GRID;
  // Acción de la recepción, junto a la tabla: recibir lo pendiente o, en un proceso a crédito con todo recibido, crear la lista y abastecer.
  const tableAction =
    canAct && pendingUnits > 0 ? (
      <ReceiveAll org={org} contractId={id} purchaseId={purchaseId} />
    ) : canAct && found.c.kind === "credit" && productLines.length > 0 ? (
      <CreateListFromPurchase org={org} contractId={id} purchaseId={purchaseId} listId={p.list_id} />
    ) : undefined;

  return (
    <>
      <ReceiveShortcuts canReceive={canAct && pendingUnits > 0} />
      {/* Barra inferior: líneas, total y lo que falta por pagar, siempre a la vista aunque la tabla sea larga. */}
      <PageFigures
        figures={[
          { label: productLines.length === 1 ? "Línea" : "Líneas", value: String(productLines.length) },
          { label: "Total", value: formatCents(payable) },
          { label: "Por pagar", value: formatCents(pay.owedCents), ...(pay.owedCents > 0 ? { tone: "warn" as const } : {}) },
        ]}
      />
      {/* Volver a la lista, en el encabezado de la página. */}
      <HeaderAction icon={ArrowLeft01Icon} label="Volver" href={`/${org}/contratos/${id}/compras`} secondary />
      {canAct && (
        <EditPurchaseInfo org={org} contractId={id} purchaseId={purchaseId} number={p.number} date={p.purchased_on} period={p.period_on ? monthOf(p.period_on) : ""} notes={p.notes ?? ""} />
      )}
      {/* Fila de la factura: título y número. Debajo, las pestañas Detalle y Pagos. */}
      <PageSection
        label={
          <>
            <span>Factura {p.number}</span>
            {/* El estado de pago va junto al número: un clic lleva a la pestaña Pagos. */}
            <Link href={`/${org}/contratos/${id}/compras/${purchaseId}?vista=pagos`} className="inline-flex shrink-0 items-center gap-2 font-normal" title="Ver los pagos de la factura">
              <Badge variant={pay.variant}>{pay.label}</Badge>
              {pay.dueOn && <span className="text-xs text-muted-foreground">vence {formatIso(pay.dueOn)}</span>}
            </Link>
          </>
        }
        meta={<AttachFiles org={org} contractId={id} source="purchase" sourceId={purchaseId} label={`Factura ${p.number}`} count={filesRes.count ?? 0} variant="ghost" />}
      />

      <PurchaseTabs
        paymentsCount={movements.length}
        invoice={
        <>
        {/* Una sola fila: comprador (el de la factura electrónica; sin XML, la organización), proveedor y fecha. */}
        <div className="px-4 py-3">
          <div className="grid min-w-0 grid-cols-2 gap-x-8 gap-y-3 sm:flex sm:flex-wrap">
            <Info
              label="Comprador"
              value={
                xml?.buyerName ? (
                  <>
                    {xml.buyerName}
                    {xml.buyerRuc && <span className="num ml-2 text-muted-foreground">{xml.buyerRuc}</span>}
                  </>
                ) : (
                  (orgRes.data as { name: string } | null)?.name ?? "—"
                )
              }
            />
            <Info
              label="Proveedor"
              value={
                supRes.data ? (
                  <>
                    {supRes.data.name}
                    {supRes.data.ruc && <span className="num ml-2 text-muted-foreground">{supRes.data.ruc}</span>}
                  </>
                ) : (
                  "—"
                )
              }
            />
            <Info label="Fecha" value={<span className="num">{formatIso(p.purchased_on)}</span>} />
            <Info label="Período" value={monthLabel(monthOf(p.period_on ?? p.purchased_on))} />
            <Info label="Código" value={<span className="num font-mono" title="Código de la factura en la organización">{purchaseCode(p.seq)}</span>} />
          </div>
        </div>
        <PurchaseFreight
          key={`${p.freight_cents}:${p.freight_vat_rate}`}
          org={org}
          contractId={id}
          purchaseId={purchaseId}
          cost={Number(p.freight_cents) > 0 ? centsToInput(Number(p.freight_cents)) : ""}
          vat={String(Number(p.freight_vat_rate))}
          canEdit={canAct}
        />
      
      <PageSection className="p-0">
        {/* La recepción y su acción, pegadas a la tabla. */}
        {(totalUnits > 0 || tableAction || canAct) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2">
            <p className="text-sm text-muted-foreground">
              Recepción: <span className="num font-medium text-foreground">{receivedUnits} de {totalUnits}</span> unidades
              {pendingUnits > 0 && <> · faltan <span className="num font-medium text-foreground">{pendingUnits}</span></>}
            </p>
            {(tableAction || canAct) && (
              <div className="flex items-center gap-2">
                {canAct &&
                  (received ? (
                    <VoidReceipt org={org} contractId={id} purchaseId={purchaseId} invoice={p.number} />
                  ) : (
                    <DeletePurchase org={org} contractId={id} purchaseId={purchaseId} invoice={p.number} />
                  ))}
                {tableAction}
              </div>
            )}
          </div>
        )}
        <div className={`${grid} border-b bg-surface-strong/60 px-4 py-2 caps font-medium text-muted-foreground max-lg:hidden`}>
          <span>N.º</span>
          <span>Código</span>
          <span>Producto</span>
          <span className="text-right">Cant.</span>
          <span className="text-right">Costo s/IVA</span>
          <span className="text-right">IVA %</span>
          <span className="text-right">Subtotal</span>
          <span className="text-right">Total c/IVA</span>
          {showReal && <span className="text-right" title="Precio con IVA, más el transporte repartido, menos el descuento al pagar, por unidad">Costo real/u</span>}
          <span className="text-right">Recepción</span>
        </div>
        <ul className="divide-y">
          {rows.map(({ l, a, item, code, real, assigned, free }, i) => {
            const pending = l.is_freight ? 0 : Number(l.quantity) - Number(l.received_qty);
            return (
              <li key={l.id} className="px-4 py-1">
                <div className={grid}>
                  <span className="num text-muted-foreground max-lg:hidden">{i + 1}</span>
                  <span className="truncate font-mono text-xs text-muted-foreground max-lg:col-span-2" title={code}>
                    <span className="lg:hidden">Código: </span>{code || "—"}
                  </span>
                  <div className="min-w-0 max-lg:col-span-2">
                    <span className="block truncate" title={item?.name}>
                      <span className="lg:hidden caps text-muted-foreground">Producto: </span>
                      {l.is_freight ? (
                        <>
                          {l.xml_description || "Transporte / logística"}
                          <Badge variant="secondary" className="ml-2">Transporte</Badge>
                        </>
                      ) : (
                        <>
                          {item?.name ?? "Producto eliminado"}
                          {l.is_service && <Badge variant="secondary" className="ml-2">Servicio</Badge>}
                          {canAct && l.item_id && item && <ItemEditButton org={org} itemId={l.item_id} label={`Editar «${item.name}»`} className="ml-1 size-6 align-middle text-muted-foreground" />}
                        </>
                      )}
                    </span>
                    {/* Dónde quedó: asignado a líneas del proceso y libre (por llegar sin reservar o ya en la bodega). */}
                    {!l.is_freight && !l.is_service && (
                      <span className="block text-xs text-muted-foreground">
                        Asignadas <span className="num">{assigned}</span> · Libres <span className="num">{free}</span>
                      </span>
                    )}
                  </div>
                  <span className="num text-right"><span className={hint}>Cant. </span>{Number(l.quantity)}</span>
                  <span className="num text-right"><span className={hint}>P. unit. </span>{formatCents(Number(l.unit_cost_cents))}</span>
                  <span className="num text-right"><span className={hint}>IVA </span>{Number(l.vat_rate)}%</span>
                  <span className="num text-right"><span className={hint}>Subtotal </span>{formatCents(a.subtotal)}</span>
                  <span className="num text-right"><span className={hint}>Total c/IVA </span>{formatCents(a.total)}</span>
                  {showReal && (
                    <span className="num text-right font-medium" title="Precio con IVA más el transporte repartido, por unidad">
                      <span className={hint}>Costo real/u </span>
                      {l.is_freight ? "—" : formatCents(real)}
                    </span>
                  )}
                  <div className="flex items-center justify-end gap-2 max-lg:col-span-2">
                    <span className={cn("num whitespace-nowrap", pending === 0 ? "text-foreground" : "text-muted-foreground")}>
                      {l.is_freight ? "En el costo" : (
                        <>
                          {pending === 0 && "✓ "}
                          {Number(l.received_qty)} de {Number(l.quantity)}
                        </>
                      )}
                    </span>
                    {canAct && pending > 0 && (
                      <ReceiveLine
                        key={`${l.id}:${l.received_qty}`}
                        org={org}
                        contractId={id}
                        purchaseLineId={l.id}
                        pending={pending}
                      />
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        <div className="grid items-start gap-4 border-t p-4 lg:grid-cols-[1fr_auto]">
          <div className="flex min-w-0 flex-col gap-4">
            {xml && <XmlInfoList info={xml} subtotalCents={subtotal} totalCents={subtotal + vat} />}
            {/* Eliminar va en la barra inferior, lejos de las acciones del día a día. */}
          </div>
          <dl className="grid w-full min-w-64 grid-cols-[1fr_auto] gap-x-8 gap-y-1 font-mono text-sm lg:w-auto">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="num text-right">{formatCents(subtotal)}</dd>
            <dt className="text-muted-foreground">IVA</dt>
            <dd className="num text-right">{formatCents(vat)}</dd>
            <dt className="font-medium">Total</dt>
            <dd className="num text-right font-medium">{formatCents(subtotal + vat)}</dd>
            {freightExtra > 0 && (
              <>
                <dt className="text-muted-foreground">Transporte aparte (con IVA)</dt>
                <dd className="num text-right">{formatCents(freightExtra)}</dd>
                <dt className="font-medium">Total a pagar</dt>
                <dd className="num text-right font-medium">{formatCents(subtotal + vat + freightExtra)}</dd>
              </>
            )}
            {/* Solo si hay líneas de transporte en la factura: si todo es transporte aparte, ya se vio arriba. */}
            {freightLines > 0 && (
              <>
                <dt className="text-muted-foreground">Transporte en el costo (con IVA)</dt>
                <dd className="num text-right">{formatCents(freightTotal)}</dd>
              </>
            )}
          </dl>
        </div>
      </PageSection>
      {/* Las notas van al final, plegadas: arriba ocupan mucho alto. */}
      {p.notes && (
        <details className="group border-b">
          <summary className="flex h-11 cursor-pointer list-none items-center gap-2 px-4 text-sm text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
            <HugeiconsIcon icon={ArrowRight01Icon} className="size-4 transition-transform group-open:rotate-90" aria-hidden />
            <span className="caps font-medium">Notas</span>
          </summary>
          <p className="whitespace-pre-wrap break-words px-4 pb-4 pl-10 text-sm">{p.notes}</p>
        </details>
      )}
        </>
        }
        payments={
        <>
        <PurchasePayments
          org={org}
          contractId={id}
          purchaseId={purchaseId}
          totalCents={subtotal + vat + freightExtra}
          invoiceCents={subtotal + vat}
          freightCents={freightExtra}
          movements={movements}
          advances={advances}
          creditNotes={creditNotes}
          banks={banks}
          purchasedOn={p.purchased_on}
          canAct={found.c.status === "in_progress" || found.c.status === "finished" || found.c.status === "invoiced" || found.c.status === "pending_payment"}
        />
        </>
        }
      />
    </>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="caps text-muted-foreground">{label}</span>
      <span className="break-words">{value}</span>
    </div>
  );
}

export function PurchaseDetailPage({ params }: { params: PurchaseParams }) {
  return (
    <Suspense fallback={<FormLoading />}>
      <Detail params={params} />
    </Suspense>
  );
}

// Retomar un borrador: abre el formulario con lo guardado.
async function Edit({ params }: { params: PurchaseParams }) {
  await connection();
  const { org, id, purchaseId } = await params;
  const found = await getContract(org, id);
  if (!found) notFound();
  const supabase = await createClient();

  const { data: purchase } = ok("factura", await supabase
    .from("purchases")
    .select("id, number, supplier_id, purchased_on, period_on, notes, status, xml_info, freight_cents, freight_vat_rate")
    .eq("id", purchaseId)
    .eq("contract_id", id)
    .maybeSingle());
  if (!purchase) notFound();
  const p = purchase as { freight_cents: number; freight_vat_rate: number; xml_info: Record<string, unknown> | null; id: string; number: string | null; supplier_id: string | null; purchased_on: string; period_on: string | null; notes: string | null; status: string };
  if (p.status !== "draft") redirect(`/${org}/contratos/${id}/compras/${purchaseId}`);
  if (found.c.status !== "in_progress") {
    return (
      <PageSection>
        <p className="max-w-xl text-muted-foreground">
          Las compras se registran cuando el proceso está <strong className="text-foreground">En ejecución</strong>.
        </p>
      </PageSection>
    );
  }

  const [linesRes, supRes] = await Promise.all([
    supabase
      .from("purchase_lines")
      .select("item_id, quantity, unit_cost_cents, line_total_cents, vat_rate, xml_code, xml_description, create_item, new_part_number, new_name, verified, is_freight, is_service")
      .eq("purchase_id", purchaseId)
      .order("position"),
    supabase.from("suppliers").select("id, name").eq("organization_id", found.orgId).order("name"),
  ]);
  const lines = (linesRes.data ?? []) as {
    item_id: string | null;
    quantity: number;
    unit_cost_cents: number;
    line_total_cents: number | null;
    vat_rate: number;
    xml_code: string | null;
    xml_description: string | null;
    create_item: boolean;
    new_part_number: string | null;
    new_name: string | null;
    verified: boolean;
    is_freight: boolean;
    is_service: boolean;
  }[];
  const itemIds = [...new Set(lines.flatMap((l) => (l.item_id ? [l.item_id] : [])))];
  const { data: itemRows } = await fetchIn<Record<string, unknown>>("productos de la factura", itemIds, (g) => supabase.from("items").select("id, name, sku, part_numbers").in("id", g));
  const items = new Map(
    ((itemRows ?? []) as { id: string; name: string; sku: string | null; part_numbers: string[] }[]).map((i) => [
      i.id,
      { id: i.id, name: i.name, sku: i.sku, partNumbers: i.part_numbers ?? [], prices: [] },
    ]),
  );

  const draft: DraftData = {
    id: p.id,
    supplierId: p.supplier_id ?? "",
    number: p.number ?? "",
    date: p.purchased_on,
    period: p.period_on ? monthOf(p.period_on) : "",
    notes: p.notes ?? "",
    freightCost: Number(p.freight_cents) > 0 ? centsToInput(Number(p.freight_cents)) : "",
    freightVat: String(Number(p.freight_vat_rate)),
    xmlInfo: p.xml_info
      ? {
          fileName: String(p.xml_info.file_name ?? ""),
          accessKey: String(p.xml_info.access_key ?? ""),
          authorization: String(p.xml_info.authorization ?? ""),
          authorizedAt: String(p.xml_info.authorized_at ?? ""),
          buyerRuc: String(p.xml_info.buyer_ruc ?? ""),
          buyerName: String(p.xml_info.buyer_name ?? ""),
          subtotalCents: Number(p.xml_info.subtotal_cents ?? 0),
          totalCents: Number(p.xml_info.total_cents ?? 0),
        }
      : null,
    rows: lines.map((l) => ({
      item: (l.item_id && items.get(l.item_id)) || null,
      quantity: String(Number(l.quantity)),
      cost: centsToInput(Number(l.unit_cost_cents)),
      vat: String(Number(l.vat_rate)),
      total: l.line_total_cents === null ? undefined : Number(l.line_total_cents),
      xml: l.xml_code || l.xml_description ? { code: l.xml_code ?? "", description: l.xml_description ?? "" } : undefined,
      code: l.new_part_number ?? l.xml_code ?? "",
      name: l.new_name ?? l.xml_description ?? "",
      create: l.create_item,
      verified: l.verified,
      freight: l.is_freight,
      service: l.is_service,
    })),
  };
  return <PurchaseForm org={org} contractId={id} suppliers={(supRes.data ?? []) as { id: string; name: string }[]} draft={draft} />;
}

export function PurchaseEditPage({ params }: { params: PurchaseParams }) {
  return (
    <>
      <h1 className="sr-only">Borrador de factura de compra</h1>
      <Suspense fallback={<FormLoading />}>
        <Edit params={params} />
      </Suspense>
    </>
  );
}
