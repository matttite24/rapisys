import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageSection } from "@/components/page-section";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fetchAll, fetchIn } from "@/lib/db-error";
import { formatCents } from "@/lib/money";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;
type One<T> = T | T[] | null;
const first = <T,>(v: One<T>) => (Array.isArray(v) ? v[0] : v) ?? null;

export type ServiceRow = {
  id: string;
  name: string;
  supplier: string;
  invoice: string;
  quantity: number;
  // Lo pagado por el servicio con IVA.
  totalCents: number;
  available: number;
  // Líneas de lista a las que se asignó.
  uses: { quantity: number; description: string }[];
};

// Servicios cargados con las facturas del proceso (torno, reparaciones, tapizado…): el proveedor, lo que costó y en qué líneas se usó.
export async function serviceRows(supabase: Supabase, contractId: string): Promise<ServiceRow[]> {
  type L = { id: string; item_id: string | null; quantity: number; unit_cost_cents: number; line_total_cents: number | null; vat_rate: number; purchases: One<{ number: string | null; suppliers: One<{ name: string }> }> };
  const lines = await fetchAll<L>("revisión: servicios", (from, to) =>
    supabase
      .from("purchase_lines")
      .select("id, item_id, quantity, unit_cost_cents, line_total_cents, vat_rate, purchases!inner(number, contract_id, suppliers(name))")
      .eq("purchases.contract_id", contractId)
      .eq("is_service", true)
      .order("id")
      .range(from, to) as unknown as PromiseLike<{ data: L[] | null; error: { message: string } | null }>,
  );
  if (!lines.length) return [];
  const ids = lines.map((l) => l.id);
  const [{ data: itemRows }, { data: lotRows }] = await Promise.all([
    fetchIn<Record<string, unknown>>("servicios", [...new Set(lines.map((l) => l.item_id).filter((v): v is string => !!v))], (g) => supabase.from("items").select("id, name").in("id", g)),
    fetchIn<Record<string, unknown>>("servicios: lotes", ids, (g) => supabase.from("stock_lots").select("id, purchase_line_id, remaining_qty").in("purchase_line_id", g).limit(5000)),
  ]);
  const names = new Map(((itemRows ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name]));
  const lots = (lotRows ?? []) as { id: string; purchase_line_id: string; remaining_qty: number }[];
  const lotIds = lots.map((l) => l.id);
  type U = { lot_id: string; quantity: number; contract_items: One<{ description: string }> };
  const { data: usedRows } = await fetchIn<Record<string, unknown>>("servicios: usos", lotIds, (g) => supabase.from("supply_sources").select("lot_id, quantity, contract_items(description)").in("lot_id", g).limit(5000));
  const usedByLot = new Map<string, U[]>();
  for (const u of (usedRows ?? []) as unknown as U[]) usedByLot.set(u.lot_id, [...(usedByLot.get(u.lot_id) ?? []), u]);

  return lines.map((l) => {
    const mine = lots.filter((x) => x.purchase_line_id === l.id);
    const subtotal = l.line_total_cents ?? Math.round(Number(l.quantity) * Number(l.unit_cost_cents));
    const purchase = first(l.purchases);
    return {
      id: l.id,
      name: (l.item_id && names.get(l.item_id)) || "—",
      supplier: first(purchase?.suppliers ?? null)?.name ?? "—",
      invoice: purchase?.number ?? "—",
      quantity: Number(l.quantity),
      totalCents: subtotal + Math.round((subtotal * Number(l.vat_rate)) / 100),
      available: mine.reduce((s, x) => s + Number(x.remaining_qty), 0),
      uses: mine.flatMap((x) => usedByLot.get(x.id) ?? []).map((u) => ({ quantity: Number(u.quantity), description: first(u.contract_items)?.description ?? "Línea del proceso" })),
    };
  });
}

export function ServicesPanel({ rows, org }: { rows: ServiceRow[]; org: string }) {
  if (!rows.length) {
    return (
      <PageSection className="p-0">
        <EmptyState fill image="File Cabinet ">Este proceso aún no tiene servicios. Marca una línea de la factura como servicio al cargar una compra.</EmptyState>
      </PageSection>
    );
  }
  return (
    <PageSection className="p-0">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Servicio</TableHead>
              <TableHead>Proveedor</TableHead>
              <TableHead>Factura</TableHead>
              <TableHead className="text-right">Cant.</TableHead>
              <TableHead className="text-right">Total c/IVA</TableHead>
              <TableHead className="text-right">Disponible</TableHead>
              <TableHead>Asignado a</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="border-b last:border-b-0 hover:bg-accent/60">
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell>{r.supplier}</TableCell>
                <TableCell className="num">{r.invoice}</TableCell>
                <TableCell className="num text-right">{r.quantity}</TableCell>
                <TableCell className="num text-right">{formatCents(r.totalCents)}</TableCell>
                <TableCell className="num text-right font-medium">{r.available === 0 ? "Agotado" : r.available}</TableCell>
                <TableCell className="max-w-72">
                  {r.uses.length === 0 ? (
                    <Link href={`/${org}/bodega/servicios`} className="text-muted-foreground underline-offset-4 hover:underline">Sin asignar</Link>
                  ) : (
                    <ul className="flex flex-col gap-0.5">
                      {r.uses.map((u, i) => (
                        <li key={i} className="truncate" title={`${u.quantity} × ${u.description}`}>{u.quantity} × {u.description}</li>
                      ))}
                    </ul>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </PageSection>
  );
}
