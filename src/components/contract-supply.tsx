import { finalUnitCost } from "@/lib/vat-cost";
import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ListView } from "@/components/contract-lists-model";
import { PageSection } from "@/components/page-section";
import { SupplyBoard, SupplySkeleton, type SupplyLine, type SupplyState } from "@/components/supply-board";
import { getContract } from "@/lib/contract-data";
import { assetExtras } from "@/lib/asset-extras";
import { LINES_PAGE_SIZE } from "@/lib/contracts";
import { pageCount, pageRange, readPage } from "@/lib/pagination";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

type IdParams = Promise<{ org: string; id: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const STATES: SupplyState[] = ["pending", "quoted", "partial", "purchased", "in_stock", "delivered"];

type View = {
  status: string;
  active_id: string | null;
  total: number;
  deliveries: number;
  counts: Partial<Record<SupplyState, number>>;
  lists: {
    id: string;
    asset_id: string | null;
    name: string;
    count: number;
    asset: {
      kind: string;
      brand: string | null;
      model: string | null;
      serial: string | null;
      engine: string | null;
      identifier: string | null;
    } | null;
  }[];
  lines: {
    id: string;
    list_id: string;
    n: number;
    part_number: string | null;
    description: string;
    quantity: number;
    unit: string;
    reserved: number;
    purchased: number;
    delivered: number;
    cost_cents: number | null;
    state: SupplyState;
  }[];
};

// Abastecimiento del proceso: cada línea de la lista abierta, con cuánto está cubierto. Todo llega
// en una sola llamada a la base (`contract_supply_view`), por páginas.
async function Supply({ params, searchParams }: { params: IdParams; searchParams: Search }) {
  await connection();
  const [{ org, id }, sp, supabase] = await Promise.all([params, searchParams, createClient()]);

  const q = cleanSearch(first(sp.q) ?? "");
  const estado = STATES.find((s) => s === first(sp.estado)) ?? "";
  const page = readPage(sp);
  const [from] = pageRange(page, LINES_PAGE_SIZE);

  // La lista, el proceso y el resumen de costos no dependen unos de otros.
  const [{ data }, contract, { data: costData }] = await Promise.all([
    supabase.rpc("contract_supply_view", {
      p_contract_id: id,
      p_list_id: first(sp.lista) ?? null,
      p_q: q,
      p_state: estado,
      p_offset: from,
      p_limit: LINES_PAGE_SIZE,
    }),
    getContract(org, id),
    // Costo de lo cubierto en todo el proceso (cálculo pesado): solo lo muestran los procesos con monto de contrato. En uno a
    // crédito no se pide, y en los demás corre a la vez que la lista.
    getContract(org, id).then(async (c): Promise<{ data: unknown }> =>
      c && c.c.kind !== "credit" ? await supabase.rpc("contract_supply_cost", { p_contract_id: id }) : { data: null },
    ),
  ]);
  const view = data as View | null;
  if (!view) notFound();
  const cost = costData as { cost_cents: number; unknown: number } | null;

  if (view.status === "new") {
    return (
      <PageSection>
        <p className="max-w-xl text-muted-foreground">
          El abastecimiento se trabaja cuando el proceso pasa a <strong className="text-foreground">En ejecución</strong>.
          Mientras tanto, corrige los datos del proceso en{" "}
          <Link href={`/${org}/contratos/${id}`} className="underline underline-offset-4">Detalle</Link>.
        </p>
      </PageSection>
    );
  }

  const total = Number(view.total);
  if (view.active_id && total > 0 && page > pageCount(total, LINES_PAGE_SIZE)) {
    const back = new URLSearchParams({ lista: view.active_id, page: String(pageCount(total, LINES_PAGE_SIZE)) });
    if (q) back.set("q", q);
    if (estado) back.set("estado", estado);
    redirect(`/${org}/contratos/${id}/abastecimiento?${back}`);
  }

  const lineIds = view.lines.map((l) => l.id);
  const [extras, { data: priceRows }, { data: assetRows }, srcResult, { data: valueRows }] = await Promise.all([
    assetExtras(supabase, view.lists.map((l) => l.asset_id)),
    // Precio referencial (total de la fila) de las líneas de esta página.
    lineIds.length
      ? supabase.from("contract_items").select("id, reference_price_cents, internal_code, reference, asset_id, assets(name)").in("id", lineIds)
      : Promise.resolve({ data: [] }),
    // Activos de cada línea (uno por unidad), en el orden en que se asignaron.
    lineIds.length
      ? supabase.from("contract_item_assets").select("contract_item_id, position, asset_id, assets(name)").in("contract_item_id", lineIds).order("position")
      : Promise.resolve({ data: [] }),
    // Lo asignado ya trae el producto (una sola consulta); si la relación no se resuelve, se pide aparte más abajo.
    lineIds.length
      ? supabase.from("supply_sources")
          .select("contract_item_id, item_id, quantity, kind, unit_cost_cents, unit_freight_cents, items(id, name, sku, part_numbers, is_service), purchase_lines(vat_rate), stock_lots(purchase_lines(vat_rate))")
          .in("contract_item_id", lineIds).order("created_at")
      : Promise.resolve({ data: [], error: null }),
    // Valor de la lista activa: va junto con lo demás, no después.
    view.active_id
      ? supabase
          .from("supply_sources")
          .select("quantity, unit_cost_cents, unit_freight_cents, purchase_lines(vat_rate), stock_lots(purchase_lines(vat_rate)), contract_items!inner(list_id)")
          .eq("contract_items.list_id", view.active_id)
          .limit(5000)
      : Promise.resolve({ data: [] }),
  ]);
  // Valor de la lista activa: lo que cuestan los productos ya asignados a sus líneas (cantidad × costo final unitario, con IVA y transporte).
  type VatRef = { vat_rate: number | null };
  type Embed<T> = T | T[] | null | undefined;
  const first1 = <T,>(v: Embed<T>): T | undefined => (Array.isArray(v) ? v[0] : (v ?? undefined));
  const valueCents: number = ((valueRows ?? []) as unknown as { quantity: number; unit_cost_cents: number | null; unit_freight_cents?: number | null; purchase_lines?: Embed<VatRef>; stock_lots?: Embed<{ purchase_lines?: Embed<VatRef> }> }[]).reduce((sum, r) => {
    if (r.unit_cost_cents === null) return sum;
    const vat = first1(r.purchase_lines)?.vat_rate ?? first1(first1(r.stock_lots)?.purchase_lines)?.vat_rate ?? null;
    return sum + Number(r.quantity) * finalUnitCost(Number(r.unit_cost_cents), vat, r.unit_freight_cents);
  }, 0);
  // La suma se redondea una sola vez al final, para que cuadre con lo pagado.
  const valueRounded = Math.round(valueCents);
  const lists: ListView[] = view.lists.map((l) => ({
    id: l.id,
    valueCents: l.id === view.active_id ? valueRounded : undefined,
    assetId: l.asset_id,
    name: l.name,
    count: Number(l.count),
    kind: l.asset?.kind ?? "",
    brand: l.asset?.brand ?? "",
    model: l.asset?.model ?? "",
    serial: l.asset?.serial ?? "",
    engine: l.asset?.engine ?? "",
    year: (l.asset_id && extras.get(l.asset_id)?.year) || "",
    identifier: l.asset?.identifier ?? "",
    other: (l.asset_id && extras.get(l.asset_id)?.other) || "",
    plate: (l.asset_id && extras.get(l.asset_id)?.plate) || "",
    unitNumber: (l.asset_id && extras.get(l.asset_id)?.unitNumber) || "",
  }));

  // Lo asignado ya llegó junto con los datos adicionales de los activos.
  type Product = { id: string; name: string; sku: string | null; part_numbers: string[]; is_service?: boolean };
  let srcRows = srcResult.data as unknown[] | null;
  if (srcResult.error && lineIds.length) {
    const retry = await supabase.from("supply_sources")
      .select("contract_item_id, item_id, quantity, kind, unit_cost_cents, unit_freight_cents")
      .in("contract_item_id", lineIds).order("created_at");
    srcRows = retry.data;
  }
  const sources = (srcRows ?? []) as {
    contract_item_id: string;
    item_id: string;
    quantity: number;
    kind: "bodega" | "compra";
    unit_cost_cents: number | null;
    unit_freight_cents?: number | null;
    items?: Product | Product[] | null;
    purchase_lines?: { vat_rate: number | null } | { vat_rate: number | null }[] | null;
    stock_lots?: { purchase_lines?: { vat_rate: number | null } | { vat_rate: number | null }[] | null } | { purchase_lines?: { vat_rate: number | null } | { vat_rate: number | null }[] | null }[] | null;
  }[];
  // Costo final de lo asignado (con IVA y transporte): el IVA sale de la línea de factura (directa o por el lote); sin ese dato, 15 %.
  const one = <T,>(v: T | T[] | null | undefined): T | undefined => (Array.isArray(v) ? v[0] : (v ?? undefined));
  const vatOf = (x: (typeof sources)[number]) => one(x.purchase_lines)?.vat_rate ?? one(one(x.stock_lots)?.purchase_lines)?.vat_rate ?? null;
  const unitWithVat = (x: (typeof sources)[number]) => (x.unit_cost_cents === null ? null : finalUnitCost(Number(x.unit_cost_cents), vatOf(x), x.unit_freight_cents));
  const itemById = new Map<string, Product>();
  for (const x of sources) {
    const embedded = Array.isArray(x.items) ? x.items[0] : x.items;
    if (embedded) itemById.set(x.item_id, embedded);
  }
  // Sin la relación embebida (o con productos que no llegaron), se piden los que faltan.
  const missing = [...new Set(sources.map((x) => x.item_id))].filter((id) => !itemById.has(id));
  if (missing.length) {
    const { data: itemRows } = await supabase.from("items").select("id, name, sku, part_numbers, is_service").in("id", missing);
    for (const i of (itemRows ?? []) as Product[]) itemById.set(i.id, i);
  }
  const sourcesByLine = new Map<string, typeof sources>();
  for (const x of sources) sourcesByLine.set(x.contract_item_id, [...(sourcesByLine.get(x.contract_item_id) ?? []), x]);

  const refById = new Map(
    ((priceRows ?? []) as { id: string; reference_price_cents: number | null }[]).map((r) => [
      r.id,
      r.reference_price_cents === null ? null : Number(r.reference_price_cents),
    ]),
  );

  const codeById = new Map(
    ((priceRows ?? []) as { id: string; internal_code?: string | null; reference?: string | null }[]).map((r) => [r.id, { code: r.internal_code ?? "", reference: r.reference ?? "" }]),
  );

  // Activos asignados a cada línea (id y nombre), en orden.
  const assetsByLine = new Map<string, { id: string; name: string }[]>();
  for (const r of (assetRows ?? []) as { contract_item_id: string; asset_id: string; assets?: { name: string } | { name: string }[] | null }[]) {
    const a = Array.isArray(r.assets) ? r.assets[0] : r.assets;
    if (a) assetsByLine.set(r.contract_item_id, [...(assetsByLine.get(r.contract_item_id) ?? []), { id: r.asset_id, name: a.name }]);
  }

  const lines: SupplyLine[] = view.lines.map((l) => ({
    assets: assetsByLine.get(l.id) ?? [],
    id: l.id,
    referenceCents: refById.get(l.id) ?? null,
    listId: l.list_id,
    n: Number(l.n),
    partNumber: l.part_number ?? "",
    internalCode: codeById.get(l.id)?.code ?? "",
    reference: codeById.get(l.id)?.reference ?? "",
    description: l.description,
    quantity: Number(l.quantity),
    unit: l.unit,
    reserved: Number(l.reserved),
    purchased: Number(l.purchased),
    delivered: Number(l.delivered),
    costCents: l.cost_cents === null ? null : Number(l.cost_cents),
    state: l.state,
    assigned: (sourcesByLine.get(l.id) ?? [])
      .map((x) => {
        const item = itemById.get(x.item_id);
        return {
          itemId: x.item_id,
          name: item?.name ?? "Producto eliminado",
          code: item?.part_numbers?.[0] ?? item?.sku ?? "",
          quantity: Number(x.quantity),
          kind: x.kind,
          isService: !!item?.is_service,
          costCents: unitWithVat(x),
        };
      }),
  }));

  return (
    <SupplyBoard
      org={org}
      contractId={id}
      lists={lists}
      lines={lines}
      counts={{
        pending: view.counts.pending ?? 0,
        quoted: view.counts.quoted ?? 0,
        partial: view.counts.partial ?? 0,
        purchased: view.counts.purchased ?? 0,
        in_stock: view.counts.in_stock ?? 0,
        delivered: view.counts.delivered ?? 0,
      }}
      activeId={view.active_id}
      page={page}
      total={total}
      q={q}
      estado={estado}
      basePath={`/${org}/contratos/${id}/abastecimiento`}
      canAct={view.status === "in_progress"}
      money={
        contract && contract.c.kind !== "credit"
          ? {
              totalCents: Number(contract.c.total_cents),
              vatRate: Number(contract.c.vat_rate),
              coveredCents: Number(cost?.cost_cents ?? 0),
              unknown: Number(cost?.unknown ?? 0),
            }
          : null
      }
    />
  );
}

export function ContractSupplyPage({ params, searchParams }: { params: IdParams; searchParams: Search }) {
  return (
    <Suspense fallback={<SupplySkeleton />}>
      <Supply params={params} searchParams={searchParams} />
    </Suspense>
  );
}
