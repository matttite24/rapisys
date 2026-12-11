import type { createClient } from "@/lib/supabase/server";
import type { DeliveryProduct } from "@/lib/line-products";
import { logDbError } from "@/lib/db-error";
import { finalUnitCost } from "@/lib/vat-cost";

type Db = Awaited<ReturnType<typeof createClient>>;
type Raw = {
  line_id: string;
  products: {
    id: string; name: string | null; sku: string | null; part_numbers: string[]; description: string | null; line: string | null;
    supplier: string | null; quantity: number; unit_cost_cents: number | null; unit_freight_cents: number | null; vat_rate: number | null;
  }[];
  assets: string[];
};

// Productos de la bodega y activo de cada línea de una entrega, con una sola llamada a la base. Devuelve null si falla (por ejemplo, si
// la migración aún no está aplicada): quien llama usa entonces el camino largo.
export async function loadDeliveryLinesView(db: Db, deliveryId: string): Promise<{ products: Map<string, DeliveryProduct[]>; assets: Map<string, string[]> } | null> {
  const { data, error } = await db.rpc("delivery_lines_view", { p_delivery_id: deliveryId });
  if (error) {
    logDbError("entrega: líneas", error);
    return null;
  }
  const products = new Map<string, DeliveryProduct[]>();
  const assets = new Map<string, string[]>();
  for (const row of (data ?? []) as Raw[]) {
    products.set(row.line_id, row.products.map((p) => ({
      id: p.id, name: p.name ?? "Producto no disponible", sku: p.sku, partNumbers: p.part_numbers ?? [], description: p.description,
      line: p.line, supplier: p.supplier ?? "", quantity: Number(p.quantity),
      ...(p.unit_cost_cents == null ? {} : { unitCostCents: finalUnitCost(Number(p.unit_cost_cents), p.vat_rate, p.unit_freight_cents) }),
    })));
    if (row.assets.length) assets.set(row.line_id, [...new Set(row.assets)]);
  }
  return { products, assets };
}
