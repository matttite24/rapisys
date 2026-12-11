import type { NextRequest } from "next/server";
import { getContract } from "@/lib/contract-data";
import { queryDate } from "@/lib/date-params";
import { REPORT_BUILDERS } from "@/lib/report-builders";
import { createClient } from "@/lib/supabase/server";
import { buildTableWorkbook } from "@/lib/table-excel";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Reportes de tablas de UN proceso (cuentas por pagar, compras por producto, gastos y anticipos, utilidad, costo por activo y estado
// de abastecimiento). Todo se lee con la sesión del usuario: RLS limita a su organización, y cada consulta va filtrada por el proceso.
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/reportes/[report]/excel">) {
  const { org, id, report } = await ctx.params;
  const build = Object.hasOwn(REPORT_BUILDERS, report) ? REPORT_BUILDERS[report] : undefined;
  if (!build) return new Response("No existe ese reporte", { status: 404 });

  const supabase = await createClient();
  const [{ data: auth }, found] = await Promise.all([supabase.auth.getClaims(), getContract(org, id)]);
  if (!auth?.claims) return new Response("No autorizado", { status: 401 });
  if (!found) return new Response("No encontramos el proceso", { status: 404 });
  const { c } = found;

  const sp = req.nextUrl.searchParams;
  const from = queryDate(sp.get("desde") ?? undefined);
  const to = queryDate(sp.get("hasta") ?? undefined);
  const [built, client] = await Promise.all([
    build({ supabase, orgId: found.orgId, contractId: id, from, to }),
    supabase.from("clients").select("name").eq("id", c.client_id).maybeSingle(),
  ]);
  if (!built) return new Response("No se pudo preparar el reporte", { status: 500 });

  const file = await buildTableWorkbook({
    info: [
      ["Proceso", `${c.code} · ${c.name}`],
      ["Cliente", client.data?.name ?? "—"],
      ["Filtros", built.filters.length ? built.filters.join(" · ") : "Sin filtros"],
    ],
    sheets: built.sheets,
  });
  const name = built.filename.replace(/\.xlsx$/, `-${String(c.code).replace(/[^\w-]+/g, "_")}.xlsx`);
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
