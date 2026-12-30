import { DeliveryList, type DeliveryCosts } from "@/components/delivery-list";
import { DeliveredItems } from "@/components/delivered-items";
import { DeliveryTabs } from "@/components/delivery-tabs";
import { queryDate } from "@/lib/date-params";
import { fetchAll, ok, fetchAllRes } from "@/lib/db-error";
import { PageLoading } from "@/components/page-loading";
import { TableSkeleton } from "@/components/table-skeleton";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { PageSection } from "@/components/page-section";
import { PrintAction } from "@/components/print-button";
import { HeaderAction, HeaderCrumb } from "@/components/header-action";
import { PageFigures } from "@/components/page-shortcuts";
import { DeliveryBoard } from "@/components/delivery-board";
import { DeliveryExport } from "@/components/delivery-export";
import { ArrowLeft01Icon, File01Icon } from "@hugeicons/core-free-icons";
import type { DeliveryPhoto } from "@/components/delivery-photos";
import { signedUrls } from "@/lib/signed-urls";
import { getContract } from "@/lib/contract-data";
import { formatIso } from "@/lib/dates";
import { ASSET_KIND_LABEL, type AssetKind } from "@/lib/items";
import { assetsForLines } from "@/lib/line-assets";
import { unitLabel } from "@/lib/units";
import { loadLineProducts, type DeliveryProduct } from "@/lib/line-products";
import { loadDeliveryLinesView } from "@/lib/delivery-lines-view";
import { lineCostCents } from "@/components/delivery-lines";
import { formatCents } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

type IdParams = Promise<{ org: string; id: string }>;
type DeliveryParams = Promise<{ org: string; id: string; deliveryId: string }>;

const code = (n: number) => `ENT-${String(n).padStart(3, "0")}`;

type DeliveryRow = {
  id: string;
  list_id: string;
  number: number;
  delivered_on: string;
  received_by: string | null;
  notes: string | null;
  voided_at: string | null;
  void_reason: string | null;
  voided_lines: { part_number: string | null; description: string; quantity: number; unit: string }[] | null;
};

// Lista de entregas del proceso.
async function List({ params, searchParams }: { params: IdParams; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const [{ org, id }, sp, supabase] = await Promise.all([params, searchParams, createClient()]);
  // Filtro de fechas de la lista (`?desde=&hasta=`); sin él se ven todas las entregas.
  const from = queryDate(sp.desde);
  const to = queryDate(sp.hasta);
  // Vista: la lista de entregas (por defecto) o la lista completa de items entregados (?vista=completa).
  if (sp.vista === "completa") {
    if (!(await getContract(org, id))) notFound();
    return <DeliveredItems org={org} id={id} sp={sp} />;
  }

  // Costo de cada entrega (con IVA, transporte y descuento): es el cálculo más pesado de la pantalla, así que no se espera. La lista
  // sale ya y las celdas de costo se completan cuando llega; si falla, quedan en «—».
  const costs: Promise<DeliveryCosts> = Promise.resolve(supabase.rpc("contract_delivery_costs", { p_contract_id: id })).then(
    (res) => Object.fromEntries(((res.data ?? []) as { id: string; cost_cents: number; unknown: number }[]).map((c) => [c.id, { cost_cents: Number(c.cost_cents), unknown: Number(c.unknown) }])),
    () => ({}),
  );
  const [found, delRes, listRes, lineRows] = await Promise.all([
    getContract(org, id),
    fetchAllRes<Record<string, unknown>>("entregas", (rangeFrom, rangeTo) =>
      {
        let query = supabase
          .from("deliveries")
          .select("id, list_id, number, delivered_on, received_by, notes, voided_at, void_reason, voided_lines")
          .eq("contract_id", id);
        if (from) query = query.gte("delivered_on", from);
        if (to) query = query.lte("delivered_on", to);
        return query.order("number", { ascending: false }).range(rangeFrom, rangeTo);
      }),
    supabase.from("contract_lists").select("id, name").eq("contract_id", id),
    // Líneas de todas las entregas del proceso, en la misma ronda (antes se pedían después, con los ids de las entregas). Pueden
    // pasar de las 1.000 filas de una petición: se piden por tandas.
    fetchAll<{ delivery_id: string; quantity: number }>("líneas de las entregas", (rangeFrom, rangeTo) =>
      supabase.from("delivery_lines").select("delivery_id, quantity, deliveries!inner(contract_id)").eq("deliveries.contract_id", id).order("id").range(rangeFrom, rangeTo)),
  ]);
  if (!found) notFound();
  ok("entregas", delRes);
  const deliveries = (delRes.data ?? []) as DeliveryRow[];
  ok("listas", listRes);
  const listName = new Map(((listRes.data ?? []) as { id: string; name: string }[]).map((l) => [l.id, l.name]));

  const totals = new Map<string, { lines: number; units: number }>();
  for (const l of lineRows) {
    const t = totals.get(l.delivery_id) ?? { lines: 0, units: 0 };
    t.lines += 1;
    t.units += Number(l.quantity);
    totals.set(l.delivery_id, t);
  }

  return <DeliveryList org={org} contractId={id} from={from} to={to} costs={costs} rows={deliveries.map((delivery) => ({
    id: delivery.id, number: delivery.number, delivered_on: delivery.delivered_on, received_by: delivery.received_by,
    listName: listName.get(delivery.list_id) ?? "—",
    voided: delivery.voided_at !== null,
    // Una anulada ya no tiene líneas entregadas: se muestran las que llevaba.
    lines: delivery.voided_at ? (delivery.voided_lines?.length ?? 0) : (totals.get(delivery.id)?.lines ?? 0),
    units: delivery.voided_at ? (delivery.voided_lines ?? []).reduce((s, l) => s + Number(l.quantity), 0) : (totals.get(delivery.id)?.units ?? 0),
  }))} />;
}

// Las pestañas no dependen de los datos: se pintan ya y fijas; solo la vista de abajo muestra su esqueleto mientras llega.
export function DeliveryListPage({ params, searchParams }: { params: IdParams; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <DeliveryTabs>
      <Suspense fallback={<TableSkeleton rows={8} cols={9} />}>
        <List params={params} searchParams={searchParams} />
      </Suspense>
    </DeliveryTabs>
  );
}

// Todo lo de una entrega que muestran la vista y el documento. Las consultas van en el menor número de rondas posible (antes eran unas
// quince una tras otra): el proceso, la entrega y sus líneas salen a la vez; luego la lista, sus items, los productos asignados y los
// datos del documento, también a la vez. `full` (el documento) pide además los activos de cada línea; la vista no los usa.
async function loadDelivery(params: DeliveryParams, { full = false }: { full?: boolean } = {}) {
  await connection();
  const { org, id, deliveryId } = await params;
  const supabase = await createClient();
  const [found, { data: delivery }, linesRes] = await Promise.all([
    getContract(org, id),
    supabase
      .from("deliveries")
      .select("id, list_id, number, delivered_on, received_by, notes, voided_at, void_reason, voided_lines")
      .eq("id", deliveryId)
      .eq("contract_id", id)
      .maybeSingle()
      .then((res) => ok("entrega", res)),
    supabase.from("delivery_lines").select("contract_item_id, quantity").eq("delivery_id", deliveryId),
  ]);
  if (!found) notFound();
  const { c } = found;
  if (!delivery) notFound();
  const d = delivery as DeliveryRow;
  const voided = d.voided_at !== null;
  const dl = (linesRes.data ?? []) as { contract_item_id: string; quantity: number }[];
  const lineIds = dl.map((l) => l.contract_item_id);

  const [listAndAsset, itemsRes, clientRes, managerRes, orgRes, linesView, loadedAssets] = await Promise.all([
    // La lista y, encadenado dentro de la misma ronda, su activo.
    supabase.from("contract_lists").select("id, name, asset_id").eq("id", d.list_id).maybeSingle().then(async (listRes) => {
      const l = listRes.data as { id: string; name: string; asset_id: string | null } | null;
      const assetRes = l?.asset_id
        ? await supabase.from("assets").select("name, kind, unit_number, brand, model, serial, engine, identifier, year, other").eq("id", l.asset_id).maybeSingle()
        : { data: null };
      return { list: l, assetRes };
    }),
    // Las líneas de la lista directo de su tabla (máx. 1.000): la vista de abastecimiento calcula estados de todo el
    // proceso antes de filtrar, y era lo que hacía lenta esta pantalla. El n.º es la posición en la lista.
    dl.length
      ? supabase
          .from("contract_items")
          .select("id, part_number, description, unit, quantity")
          .eq("contract_id", id)
          .eq("list_id", d.list_id)
          .order("created_at")
          .order("id")
          .limit(1000)
      : { data: [] },
    supabase.from("clients").select("name, ruc, address").eq("id", c.client_id).maybeSingle(),
    supabase.from("contract_managers").select("name").eq("id", c.manager_id).maybeSingle(),
    supabase.from("organizations").select("name").eq("id", c.organization_id).maybeSingle(),
    // Productos de la bodega que cubrieron cada línea. En una anulada las líneas volvieron a la bodega: ya no están asignadas.
    // Con los activos de cada línea, en una sola llamada a la base.
    voided || !dl.length ? null : loadDeliveryLinesView(supabase, deliveryId),
    // Activos relacionados con cada línea: solo el documento los muestra.
    full && !voided && dl.length ? assetsForLines(supabase, lineIds) : new Map<string, string[]>(),
  ]);
  const { list, assetRes } = listAndAsset;
  const qtyByItem = new Map(dl.map((l) => [l.contract_item_id, Number(l.quantity)]));
  const delivered = new Set(dl.map((l) => l.contract_item_id));
  const liveItems = ((itemsRes.data ?? []) as {
    id: string;
    part_number: string | null;
    description: string;
    unit: string;
    quantity: number;
  }[])
    .map((it, i) => ({ ...it, n: i + 1 }))
    .filter((it) => delivered.has(it.id));
  // Una entrega anulada muestra lo que llevaba (copia guardada al anular).
  const items = voided
    ? (d.voided_lines ?? []).map((l, i) => ({ id: `v${i}`, n: i + 1, part_number: l.part_number, description: l.description, unit: l.unit, quantity: Number(l.quantity) }))
    : liveItems;
  if (voided) for (const i of items) qtyByItem.set(i.id, i.quantity);
  const asset = assetRes.data as {
    name?: string;
    kind: string;
    unit_number: string | null;
    brand: string | null;
    model: string | null;
    serial: string | null;
    engine: string | null;
    identifier: string | null;
    year: number | null;
    other: string | null;
  } | null;
  const totalUnits = items.reduce((s, i) => s + (qtyByItem.get(i.id) ?? 0), 0);
  // Si la llamada única falla (migración sin aplicar), se piden los productos por el camino largo y la columna Activo queda vacía.
  const productsByLine = voided || !dl.length ? new Map<string, DeliveryProduct[]>()
    : linesView?.products ?? await loadLineProducts(supabase, lineIds, () => new Error("No se pudieron cargar los productos de la entrega."));
  const assetsOfLine = linesView?.assets ?? new Map<string, string[]>();
  const byLine = loadedAssets;

  const info: [string, string | null | undefined][] = asset
    ? [
        ["Tipo", ASSET_KIND_LABEL[asset.kind as AssetKind]],
        ["N.º de unidad", asset.unit_number],
        ["Marca", asset.brand],
        ["Modelo", asset.model],
        ["Serie", asset.serial],
        ["Serie del motor", asset.engine],
        ["Año de fabricación", asset.year === null ? null : String(asset.year)],
        ["N.º de identificación", asset.identifier],
        ["Otro", asset.other],
      ]
    : [];

  // Activos relacionados con los productos de cada línea (en una anulada ya no hay productos asignados).
  // Activo de la entrega: el de la lista; si la lista no tiene, los activos relacionados con los productos de sus líneas.
  let assetNames: string[] = [];
  if (asset?.name) {
    const detail = [asset.brand, asset.model].filter(Boolean).join(" ");
    assetNames = [detail && !asset.name.toLowerCase().includes(detail.toLowerCase()) ? `${asset.name} (${detail})` : asset.name];
  } else {
    assetNames = [...new Set([...byLine.values()].flat())];
  }
  // Activo de cada línea: los de sus productos o, si no tiene, el de la lista.
  const assetByLine = new Map<string, string[]>(items.map((i) => [i.id, byLine.get(i.id)?.length ? byLine.get(i.id)! : asset?.name ? assetNames : []]));

  return { org, id, deliveryId, found, c, d, list, voided, items, qtyByItem, productsByLine, assetsOfLine, totalUnits, info, assetNames, assetByLine, clientRes, managerRes, orgRes };
}

// Documento de la entrega, listo para imprimir o guardar como PDF.
async function Report({ params }: { params: DeliveryParams }) {
  const { org, id, deliveryId, d, voided, items, qtyByItem, totalUnits, info, assetNames, assetByLine, clientRes, managerRes, orgRes } = await loadDelivery(params, { full: true });
  return (
    <>
      {/* El encabezado lleva el nombre del documento y las acciones: volver a la entrega e imprimir. */}
      <HeaderCrumb>{`Reporte de entrega ${code(d.number)}${voided ? " (anulada)" : ""}`}</HeaderCrumb>
      <HeaderAction icon={ArrowLeft01Icon} label="Volver" title="Volver a la entrega" href={`/${org}/contratos/${id}/entregas/${deliveryId}`} secondary />
      <PrintAction />
      {voided && (
        <div role="status" className="border-b border-destructive/30 bg-destructive/5 px-6 py-3 text-sm text-destructive print:border-2 print:border-foreground print:bg-transparent print:text-foreground">
          <strong>Entrega anulada</strong> el {formatIso(String(d.voided_at).slice(0, 10))}
          {d.void_reason ? <> · {d.void_reason}</> : null}. Sus líneas volvieron a la bodega.
        </div>
      )}

      {/* El documento: en pantalla va sobre el fondo; al imprimir ocupa la hoja. */}
      <article className="mx-auto max-w-[210mm] bg-background px-6 py-8 text-sm print:max-w-none print:p-0 print:text-[11pt]">
        <header className="flex items-start justify-between gap-6 border-b-2 border-foreground pb-4">
          <div>
            <p className="caps-md text-muted-foreground">{orgRes.data?.name}</p>
            <h1 className="pt-1 text-xl font-semibold tracking-tight">Reporte de entrega{voided ? " (ANULADA)" : ""}</h1>
          </div>
          <div className="text-right">
            <p className="font-mono text-xl font-semibold">{code(d.number)}</p>
          </div>
        </header>

        <dl className="grid grid-cols-2 gap-x-8 gap-y-3 border-b py-4">
          <div>
            <dt className="caps text-muted-foreground">Cliente</dt>
            <dd>{clientRes.data?.name}</dd>
            {clientRes.data?.ruc && <dd className="font-mono text-xs text-muted-foreground">{clientRes.data.ruc}</dd>}
          </div>
          <div>
            <dt className="caps text-muted-foreground">Ejecutivo de negocios</dt>
            <dd>{managerRes.data?.name ?? "—"}</dd>
          </div>
          <div>
            <dt className="caps text-muted-foreground">Fecha de entrega</dt>
            <dd className="num">{formatIso(d.delivered_on)}</dd>
          </div>
          <div className="col-span-2">
            <dt className="caps text-muted-foreground">Activo</dt>
            <dd>{assetNames.length > 0 ? assetNames.join("; ") : "—"}</dd>
          </div>
        </dl>

        {info.some(([, v]) => v) && (
          <dl className="grid grid-cols-3 gap-x-8 gap-y-3 border-b py-4">
            {info
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt className="caps text-muted-foreground">{k}</dt>
                  <dd className="font-mono">{v}</dd>
                </div>
              ))}
          </dl>
        )}

        <table className="mt-6 w-full border-collapse text-sm">
          <thead>
            <tr className="border-y-2 border-foreground text-left caps">
              <th className="px-2 py-2 text-right">N.º</th>
              <th className="px-2 py-2">Descripción</th>
              <th className="px-2 py-2">Activo</th>
              <th className="px-2 py-2 text-right">Cantidad</th>
              <th className="px-2 py-2">Unidad</th>
              <th className="w-[30%] px-2 py-2">Observaciones</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b break-inside-avoid">
                <td className="num px-2 py-2 text-right">{i.n}</td>
                <td className="px-2 py-2">{i.description}</td>
                <td className="px-2 py-2">{assetByLine.get(i.id)?.join("; ") || "—"}</td>
                <td className="num px-2 py-2 text-right">{qtyByItem.get(i.id)}</td>
                <td className="px-2 py-2">{unitLabel(i.unit)}</td>
                {/* En blanco: se anota a mano por línea (faltante, daño, recibido parcial…). */}
                <td className="min-h-8 border-l px-2 py-2" />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-foreground">
              <td colSpan={3} className="px-2 py-2 caps-md">
                {items.length} {items.length === 1 ? "línea" : "líneas"}
              </td>
              <td className="num px-2 py-2 text-right font-semibold">{totalUnits}</td>
              <td />
              <td />
            </tr>
          </tfoot>
        </table>

        {/* Observación: lo escrito al generar la entrega o, si no hay nada, renglones en blanco para anotar a mano. */}
        <div className="mt-6 break-inside-avoid">
          <p className="caps text-muted-foreground">Observación</p>
          {d.notes ? (
            <p className="whitespace-pre-wrap border-b py-2">{d.notes}</p>
          ) : (
            <div aria-hidden className="mt-1">
              <div className="h-8 border-b" />
              <div className="h-8 border-b" />
              <div className="h-8 border-b" />
            </div>
          )}
        </div>

        <div className="mt-20 grid grid-cols-2 gap-16 break-inside-avoid">
          <div className="border-t border-foreground pt-2">
            <p className="caps text-muted-foreground">Entrega</p>
            <p>{orgRes.data?.name}</p>
          </div>
          <div className="border-t border-foreground pt-2">
            <p className="caps text-muted-foreground">Recibe</p>
            <p>{d.received_by ?? " "}</p>
          </div>
        </div>
      </article>
    </>
  );
}

export function DeliveryReportPage({ params }: { params: DeliveryParams }) {
  return (
    <Suspense fallback={<PageSection label="Cargando reporte…" />}>
      <Report params={params} />
    </Suspense>
  );
}

// Fotos de la entrega, con miniaturas firmadas en una sola llamada.
async function loadPhotos(contractId: string, deliveryId: string): Promise<DeliveryPhoto[]> {
  // Firmar las miniaturas usa la hora: se hace al atender la petición, no al prerenderizar.
  await connection();
  const supabase = await createClient();
  const { data } = ok("fotos de la entrega", await supabase.from("contract_files").select("id, name, thumb_path, created_at")
    .eq("contract_id", contractId).eq("source", "delivery").eq("source_id", deliveryId).order("created_at"));
  const rows = (data ?? []) as { id: string; name: string; thumb_path: string | null; created_at: string }[];
  const thumbPaths = rows.map((r) => r.thumb_path).filter((x): x is string => !!x);
  const thumbUrl = await signedUrls(supabase, thumbPaths);
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, thumbUrl: (r.thumb_path && thumbUrl.get(r.thumb_path)) || undefined }));
}

// Vista de la entrega dentro de la app: pestañas (líneas y fotos), los datos y las acciones. Mismo estilo que Abastecimiento.
// El documento para imprimir va aparte.
async function View({ params }: { params: DeliveryParams }) {
  // Los datos de la entrega y sus fotos se piden a la vez.
  const { id: contractParam, deliveryId: deliveryParam } = await params;
  const [loaded, photos] = await Promise.all([loadDelivery(params), loadPhotos(contractParam, deliveryParam)]);
  const { org, id, deliveryId, found, d, list, voided, items, qtyByItem, productsByLine, assetsOfLine, totalUnits, info } = loaded;
  const base = `/${org}/contratos/${id}`;
  const lineCosts = items.map((i) => lineCostCents(productsByLine.get(i.id) ?? []));
  const costTotal = lineCosts.reduce<number>((sum, c) => sum + (c ?? 0), 0);
  const costUnknown = lineCosts.filter((c) => c === null).length;

  return (
    <>
      {/* La última miga es el código de la entrega (ENT-001), no el nombre genérico de la pantalla. */}
      <HeaderCrumb>{code(d.number)}</HeaderCrumb>
      <HeaderAction icon={ArrowLeft01Icon} label="Volver" href={`${base}/entregas`} secondary />
      <HeaderAction icon={File01Icon} label="Ver documento" href={`${base}/entregas/${deliveryId}/documento`} />
      <DeliveryExport href={`${base}/entregas/${deliveryId}/excel`} pdfHref={`${base}/reportes/hoja-entrega/pdf?entrega=${deliveryId}`} lines={items.map((i) => ({ n: i.n, part_number: i.part_number, description: i.description }))} />
      <PageFigures figures={[
        { label: items.length === 1 ? "Línea" : "Líneas", value: String(items.length) },
        { label: totalUnits === 1 ? "Unidad" : "Unidades", value: String(totalUnits) },
        // Costo final de lo entregado (con IVA, transporte y descuento); las líneas sin costo conocido no suman.
        ...(voided ? [] : [{ label: "Costo total", value: formatCents(costTotal), ...(costUnknown > 0 ? { tone: "warn" as const, note: `${costUnknown} ${costUnknown === 1 ? "línea sin costo" : "líneas sin costo"}` } : {}) }]),
      ]} />
      {voided && (
        <div role="status" className="border-b border-destructive/30 bg-destructive/5 px-6 py-3 text-sm text-destructive">
          <strong>Entrega anulada</strong> el {formatIso(String(d.voided_at).slice(0, 10))}
          {d.void_reason ? <> · {d.void_reason}</> : null}. Sus líneas volvieron a la bodega.
        </div>
      )}
      <DeliveryBoard
        org={org}
        contractId={id}
        deliveryId={deliveryId}
        code={code(d.number)}
        voided={voided}
        canVoid={!voided && found.c.status === "in_progress"}
        date={d.delivered_on}
        listName={list?.name ?? "—"}
        receivedBy={d.received_by ?? ""}
        notes={d.notes ?? ""}
        facts={info.filter((f): f is [string, string] => Boolean(f[1]))}
        lines={items.map((i) => ({ id: i.id, n: i.n, part_number: i.part_number, description: i.description, unit: i.unit, quantity: qtyByItem.get(i.id) ?? 0, products: productsByLine.get(i.id) ?? [], assets: assetsOfLine.get(i.id) ?? [] }))}
        photos={photos}
      />
    </>
  );
}

export function DeliveryViewPage({ params }: { params: DeliveryParams }) {
  return (
    <>
      <h1 className="sr-only">Entrega</h1>
      <Suspense fallback={<PageLoading />}>
        <View params={params} />
      </Suspense>
    </>
  );
}
