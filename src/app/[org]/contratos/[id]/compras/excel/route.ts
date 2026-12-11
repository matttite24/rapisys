import type { NextRequest } from "next/server";
import { exportReport } from "@/lib/report-export";

// Facturas de compra del proceso con su estado de pago, y sus movimientos con la cuenta bancaria usada.
// ?desde=&hasta= (fecha de la factura), ?estado=pending (con saldo) | paid (pagadas). Mismo motor que el resto (report-export).
export async function GET(req: NextRequest, ctx: RouteContext<"/[org]/contratos/[id]/compras/excel">) {
  const { org, id } = await ctx.params;
  return exportReport("xlsx", "facturas-pagos", org, id, req.nextUrl.searchParams);
}
