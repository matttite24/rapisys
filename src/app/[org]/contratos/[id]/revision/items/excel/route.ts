import type { NextRequest } from "next/server";
import { buildItemsWorkbook, type ItemsExcelRow } from "@/lib/billing-excel";
import { getContract } from "@/lib/contract-data";
import { createClient } from "@/lib/supabase/server";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PAGE = 200;

type Raw = { number: number; delivered_on: string; description: string; cost_cents: number; sources: number; assets: string[] };

// Descarga el consolidado de items (fecha, entrega, item, activo y costo) de todas las entregas vigentes.
export async function GET(_req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/revision/items/excel">) {
  const { org, id } = await ctx.params;
  const supabase = await createClient();
  // La sesión y el proceso no dependen uno del otro: se piden a la vez.
  const [{ data: auth }, found] = await Promise.all([supabase.auth.getClaims(), getContract(org, id)]);
  if (!auth?.claims) return new Response("No autorizado", { status: 401 });
  if (!found) return new Response("No encontramos el proceso", { status: 404 });
  const { c } = found;

  const { data: client } = await supabase.from("clients").select("name").eq("id", c.client_id).maybeSingle();

  const rows: ItemsExcelRow[] = [];
  for (let offset = 0, total = Infinity; offset < total; offset += PAGE) {
    const { data, error } = await supabase.rpc("contract_billing_items", { p_contract_id: id, p_offset: offset, p_limit: PAGE });
    if (error || !data) return new Response("No se pudo preparar el reporte", { status: 500 });
    const view = data as { total: number; items: Raw[] };
    total = Number(view.total);
    for (const r of view.items) {
      rows.push({
        dateIso: r.delivered_on, delivery: `ENT-${String(Number(r.number)).padStart(3, "0")}`, description: r.description,
        assets: r.assets, costCents: Number(r.sources) > 0 ? Number(r.cost_cents) : null,
      });
    }
    if (view.items.length === 0) break;
  }

  const file = await buildItemsWorkbook({ contract: { code: c.code as string, name: c.name as string, client: client?.name ?? "—" }, rows });
  const name = `consolidado-de-items-${String(c.code).replace(/[^\w-]+/g, "_")}.xlsx`;
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
