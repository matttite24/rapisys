import type { NextRequest } from "next/server";
import { getContract } from "@/lib/contract-data";
import { formatIso } from "@/lib/dates";
import { parseDeliveryColumns, parseRowNumbers } from "@/lib/delivery-columns";
import { buildDeliveryWorkbook, splitLineByAssets, type DeliveryExcelLine } from "@/lib/delivery-excel";
import { assetsForLines, ownAssetsForLines } from "@/lib/line-assets";
import { loadLineProducts } from "@/lib/line-products";
import { lineCostCents } from "@/components/delivery-lines";
import { createClient } from "@/lib/supabase/server";
import { unitLabel } from "@/lib/units";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Descarga en Excel el detalle de una entrega: sus líneas, los productos que las cubrieron y el costo final de cada una.
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/entregas/[deliveryId]/excel">) {
  const { org, id, deliveryId } = await ctx.params;
  const supabase = await createClient();
  const [{ data: auth }, found] = await Promise.all([supabase.auth.getClaims(), getContract(org, id)]);
  if (!auth?.claims) return new Response("No autorizado", { status: 401 });
  if (!found) return new Response("No encontramos el proceso", { status: 404 });
  const { c } = found;

  const { data: d } = await supabase
    .from("deliveries")
    .select("id, number, delivered_on, received_by, list_id, voided_at, voided_lines")
    .eq("id", deliveryId).eq("contract_id", id).maybeSingle();
  if (!d) return new Response("No encontramos la entrega", { status: 404 });

  const voided = d.voided_at !== null;
  const dateText = formatIso(d.delivered_on);
  const [list, client, dl] = await Promise.all([
    supabase.from("contract_lists").select("name").eq("id", d.list_id).maybeSingle(),
    supabase.from("clients").select("name").eq("id", c.client_id).maybeSingle(),
    supabase.from("delivery_lines").select("contract_item_id, quantity").eq("delivery_id", deliveryId),
  ]);
  const delivered = (dl.data ?? []) as { contract_item_id: string; quantity: number }[];
  const qty = new Map(delivered.map((l) => [l.contract_item_id, Number(l.quantity)]));

  let lines: DeliveryExcelLine[];
  if (voided) {
    lines = ((d.voided_lines ?? []) as { part_number: string | null; description: string; quantity: number; unit: string }[]).map((l, i) => ({
      n: i + 1, date: dateText, partNumber: l.part_number ?? "", description: l.description, asset: "", quantity: Number(l.quantity), unit: unitLabel(l.unit), products: "", suppliers: "", costCents: null,
    }));
  } else {
    const { data: items } = delivered.length
      ? await supabase.from("contract_items").select("id, part_number, description, unit").eq("contract_id", id).eq("list_id", d.list_id).order("created_at").order("id").limit(1000)
      : { data: [] };
    const rows = ((items ?? []) as { id: string; part_number: string | null; description: string; unit: string }[]).map((it, i) => ({ ...it, n: i + 1 })).filter((it) => qty.has(it.id));
    let products;
    try {
      products = await loadLineProducts(supabase, rows.map((r) => r.id), () => new Error("productos"));
    } catch {
      return new Response("No se pudo preparar el Excel", { status: 500 });
    }
    // Activo de cada línea: el de sus productos y, si no tiene, el de la lista.
    const byLine = await assetsForLines(supabase, rows.map((r) => r.id));
    // Activos asignados a la línea (uno por unidad): con más de uno, el reporte lleva una fila por unidad.
    const own = await ownAssetsForLines(supabase, rows.map((r) => r.id));
    const { data: listRow } = await supabase.from("contract_lists").select("asset_id").eq("id", d.list_id).maybeSingle();
    const { data: listAsset } = listRow?.asset_id ? await supabase.from("assets").select("name, brand, model").eq("id", listRow.asset_id).maybeSingle() : { data: null };
    const listAssetName = listAsset
      ? (() => {
          const detail = [listAsset.brand, listAsset.model].filter(Boolean).join(" ");
          return detail && !String(listAsset.name).toLowerCase().includes(detail.toLowerCase()) ? `${listAsset.name} (${detail})` : String(listAsset.name);
        })()
      : "";
    lines = rows.flatMap((it) => {
      const ps = products.get(it.id) ?? [];
      const line: DeliveryExcelLine = {
        n: it.n, date: dateText, asset: byLine.get(it.id)?.length ? byLine.get(it.id)!.join("; ") : listAssetName, partNumber: it.part_number ?? "", description: it.description, quantity: qty.get(it.id) ?? 0, unit: unitLabel(it.unit),
        products: ps.map((p) => (ps.length > 1 ? `${p.name} (${p.quantity})` : p.name)).join("\n"),
        suppliers: [...new Set(ps.map((p) => p.supplier).filter(Boolean))].join("\n"),
        costCents: lineCostCents(ps),
      };
      return splitLineByAssets(line, (own.get(it.id) ?? []).map((a) => a.name));
    });
  }

  // Filas elegidas en el modal (?rows=1,2,5); sin indicar, todas.
  const only = parseRowNumbers(req.nextUrl.searchParams.get("rows"));
  if (only) lines = lines.filter((l) => only.has(l.n));
  const code = `ENT-${String(d.number).padStart(3, "0")}`;
  const file = await buildDeliveryWorkbook({
    contract: { code: c.code as string, name: c.name as string, client: client.data?.name ?? "—" },
    delivery: { code, date: dateText, list: ((list.data?.name as string | undefined) ?? "—").split(" · ")[0], receivedBy: d.received_by, voided },
    lines,
    columns: parseDeliveryColumns(req.nextUrl.searchParams.get("cols")),
  });
  const name = `entrega-${code}-${String(c.code).replace(/[^\w-]+/g, "_")}.xlsx`;
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
