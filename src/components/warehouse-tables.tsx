import Link from "next/link";
import { SkeletonRows, TableEmptyRow } from "@/components/table-skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ASSET_KIND_LABEL } from "@/lib/items";
import { formatCents, salePriceCents } from "@/lib/money";
import { cn } from "@/lib/utils";
import { DIM, useSlow } from "@/components/filter-pending";
import type { WarehouseItem, WarehouseAsset } from "@/lib/warehouse";

export function WarehouseItemsTable({ org, rows, loading, empty }: { org: string; rows: WarehouseItem[]; loading?: boolean; empty?: React.ReactNode }) {
  const slow = useSlow(!!loading);
  return (
          <div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>N.º de parte</TableHead>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Existencias</TableHead>
                  <TableHead className="text-right">Costo c/IVA</TableHead>
                  <TableHead className="text-right">Margen</TableHead>
                  <TableHead className="text-right">Precio de venta</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody aria-busy={loading || undefined} className={loading && !slow ? DIM : undefined}>
                {slow && <SkeletonRows rows={8} cols={6} />}
                {!slow && empty && <TableEmptyRow cols={6}>{empty}</TableEmptyRow>}
                {!slow && rows.map((r) => {
                  const cost = r.costCents ?? undefined;
                  return (
                    <TableRow key={r.id} className="border-b last:border-b-0 hover:bg-accent/60">
                      <TableCell className="num">
                        {r.part_numbers[0] ?? "—"}
                        {r.part_numbers.length > 1 && (
                          <span className="ml-1 text-muted-foreground">+{r.part_numbers.length - 1}</span>
                        )}
                      </TableCell>
                      <TableCell className="p-0">
                        <Link
                          href={`/${org}/bodega/${r.id}`}
                          className="block px-4 py-3 font-medium underline-offset-4 hover:underline"
                        >
                          {r.name}
                          {!r.is_active && (
                            <span className="ml-2 font-mono text-xs uppercase text-muted-foreground">inactivo</span>
                          )}
                        </Link>
                      </TableCell>
                      <TableCell className={cn("num text-right", !r.stock && "text-muted-foreground")}>
                        {r.stock}
                      </TableCell>
                      <TableCell className="num text-right">{cost !== undefined ? formatCents(cost) : "—"}</TableCell>
                      <TableCell className="num text-right">{Number(r.margin_percent)}%</TableCell>
                      <TableCell className="num text-right">
                        {cost !== undefined ? formatCents(salePriceCents(cost, Number(r.margin_percent))) : "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
  );
}
export function WarehouseAssetsTable({ org, rows, loading, empty }: { org: string; rows: WarehouseAsset[]; loading?: boolean; empty?: React.ReactNode }) {
  const slow = useSlow(!!loading);
  return (
        <div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tipo</TableHead>
                <TableHead>Nombre</TableHead>
                <TableHead>N.º unidad</TableHead>
                <TableHead>Marca / modelo</TableHead>
                <TableHead className="text-right">Año</TableHead>
                <TableHead>Placa / código</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody aria-busy={loading || undefined} className={loading && !slow ? DIM : undefined}>
              {slow && <SkeletonRows rows={8} cols={6} />}
                {!slow && empty && <TableEmptyRow cols={6}>{empty}</TableEmptyRow>}
              {!slow && rows.map((r) => (
                <TableRow key={r.id} className="border-b last:border-b-0 hover:bg-accent/60">
                  <TableCell>{ASSET_KIND_LABEL[r.kind]}</TableCell>
                  <TableCell className="p-0">
                    <Link
                      href={`/${org}/bodega/activos/${r.id}`}
                      className="block px-4 py-3 font-medium underline-offset-4 hover:underline"
                    >
                      {r.name}
                    </Link>
                  </TableCell>
                  <TableCell className="num">{r.unit_number ?? "—"}</TableCell>
                  <TableCell>{[r.brand, r.model].filter(Boolean).join(" ") || "—"}</TableCell>
                  <TableCell className="num text-right">{r.year ?? "—"}</TableCell>
                  <TableCell className="num">{r.plate ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
  );
}
