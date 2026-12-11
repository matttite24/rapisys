import type { NextRequest } from "next/server";
import { getContract } from "@/lib/contract-data";
import { queryDate } from "@/lib/date-params";
import { formatIso } from "@/lib/dates";
import { loadInvoiceData, MAX_INVOICES } from "@/lib/invoice-data";
import { buildInvoicesWorkbook } from "@/lib/invoices-excel";
import { createClient } from "@/lib/supabase/server";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";


// Facturas de compra del proceso con su estado de pago, y todos sus movimientos con la cuenta bancaria usada.
// ?desde=&hasta= (fecha de la factura), ?estado=pending (con saldo) | paid (pagadas).
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/compras/excel">) {
  const { org, id } = await ctx.params;
  const supabase = await createClient();
  const [{ data: auth }, found] = await Promise.all([supabase.auth.getClaims(), getContract(org, id)]);
  if (!auth?.claims) return new Response("No autorizado", { status: 401 });
  if (!found) return new Response("No encontramos el proceso", { status: 404 });
  const { c } = found;

  const sp = req.nextUrl.searchParams;
  const from = queryDate(sp.get("desde") ?? undefined);
  const to = queryDate(sp.get("hasta") ?? undefined);
  const stateParam = sp.get("estado");
  const only = stateParam === "pending" || stateParam === "paid" ? stateParam : "";

  const [data, client] = await Promise.all([
    loadInvoiceData(supabase, found.orgId, id, { from, to }),
    supabase.from("clients").select("name").eq("id", c.client_id).maybeSingle(),
  ]);
  if (!data) return new Response("No se pudo preparar el reporte", { status: 500 });
  const paid = (label: string) => label === "Pagada";
  const kept = data.invoices.filter((r) => (only === "paid" ? paid(r.state) : only === "pending" ? !paid(r.state) : true));
  const codes = new Set(kept.map((r) => `${r.code}|${r.number}`));
  const invoices = kept;
  const payments = data.payments.filter((p) => codes.has(`${p.code}|${p.number}`));

  const filters = [
    from || to ? `Facturas del ${from ? formatIso(from) : "…"} al ${to ? formatIso(to) : "…"}` : "",
    only === "pending" ? "Con saldo pendiente" : only === "paid" ? "Solo pagadas" : "",
    data.truncated ? `Se muestran las primeras ${MAX_INVOICES} facturas` : "",
  ].filter(Boolean);
  const file = await buildInvoicesWorkbook({ contract: { code: c.code as string, name: c.name as string, client: client.data?.name ?? "—" }, filters, invoices, payments });
  const name = `facturas-y-pagos-${String(c.code).replace(/[^\w-]+/g, "_")}.xlsx`;
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
