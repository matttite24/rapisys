"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useState } from "react";
import Link from "next/link";
import { PageFigures } from "@/components/page-shortcuts";
import { PageSection } from "@/components/page-section";
import { SearchInput } from "@/components/search-input";
import { SearchBar } from "@/components/url-search";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ConsolidatedExport } from "@/components/consolidated-export";
import { DateRangeFilter } from "@/components/date-range-filter";
import { NavPending, PendingSwap } from "@/components/filter-pending";
import { Skeleton } from "@/components/ui/skeleton";
import { formatIso } from "@/lib/dates";

export type DeliveryListRow = {
  id: string; number: number; delivered_on: string; received_by: string | null;
  listName: string; lines: number; units: number; voided?: boolean;
};
const deliveryCode = (n: number) => `ENT-${String(n).padStart(3, "0")}`;
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Al cambiar de fechas el servidor vuelve a armar la lista: mientras tanto, filas de esqueleto en lugar de la tabla vieja.
const ROWS_SKELETON = (
  <div className="flex flex-col gap-3 p-4">
    {Array.from({ length: 6 }, (_, i) => (
      <Skeleton key={i} className="h-5 w-full" />
    ))}
  </div>
);

export function DeliveryList({ org, contractId: id, rows, from = "", to = "" }: { org: string; contractId: string; rows: DeliveryListRow[]; from?: string; to?: string }) {
  const [query, setQuery] = useState("");
  // Entregas elegidas para exportar (sin ninguna, se exportan todas las del filtro).
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const words = normalize(query).trim().split(/\s+/).filter(Boolean);
  const deliveries = rows.filter((row) => {
    const text = normalize([deliveryCode(row.number), row.voided ? "anulada" : "entregada", row.number, row.delivered_on, formatIso(row.delivered_on), row.listName, row.received_by].join(" "));
    return words.every((word) => text.includes(word));
  });
  const filtered = Boolean(from || to);
  // Solo cuentan las que siguen en la lista (el rango o la búsqueda pudieron quitar alguna) y las vigentes: las anuladas no se exportan.
  const exportable = rows.filter((r) => !r.voided);
  const chosen = exportable.filter((r) => picked.has(r.id)).map((r) => r.id);
  const shown = deliveries.filter((d) => !d.voided);
  const allShown = shown.length > 0 && shown.every((d) => picked.has(d.id));
  const toggle = (id: string) => setPicked((cur) => {
    const next = new Set(cur);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const toggleShown = () => setPicked((cur) => {
    const next = new Set(cur);
    for (const d of shown) {
      if (allShown) next.delete(d.id);
      else next.add(d.id);
    }
    return next;
  });
  return (
    <NavPending>
    <PageSection className="p-0">
      {rows.length > 0 && <ConsolidatedExport primary href={`/${org}/contratos/${id}/revision/consolidado/excel`} from={from} to={to} ids={chosen} />}
      <PageFigures figures={[{ label: rows.length === 1 ? "Entrega" : "Entregas", value: query.trim() ? `${deliveries.length} de ${rows.length}` : String(rows.length) }]} />
      <SearchBar inline>
        <SearchInput label="Buscar entregas" placeholder="Buscar por entrega, estado, fecha, lista o quién recibe" value={query} onChange={setQuery} />
      </SearchBar>
      {/* Fechas: este mes, mes anterior, año o un rango propio; el Excel exportado respeta el mismo rango. */}
      <div className="border-b px-4 py-2">
        <DateRangeFilter from={from} to={to} />
      </div>
      <PendingSwap fallback={ROWS_SKELETON}>
      {rows.length === 0 && filtered ? (
        <p role="status" className="p-6 text-sm text-muted-foreground">No hay entregas en estas fechas. Cambia el rango o quítalo para ver todas.</p>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-start gap-4 p-6">
          <p className="max-w-xl text-muted-foreground">
            Aún no hay entregas. Se generan desde Abastecimiento, con las líneas que ya tienen stock.
          </p>
          <Link href={`/${org}/contratos/${id}/abastecimiento`} className={buttonVariants({ variant: "outline" })}>
            Ir a Abastecimiento
          </Link>
        </div>
      ) : deliveries.length === 0 ? (
        <p role="status" className="p-6 text-sm text-muted-foreground">Ninguna entrega coincide con la búsqueda.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 pr-0">
                  <input type="checkbox" className="size-4 align-middle" checked={allShown} onChange={toggleShown} disabled={shown.length === 0} aria-label="Elegir todas las entregas de la lista para exportar" />
                </TableHead>
                <TableHead>Entrega</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead>Lista</TableHead>
                <TableHead className="text-right">Líneas</TableHead>
                <TableHead className="text-right">Unidades</TableHead>
                <TableHead>Recibe</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {deliveries.map((d) => (
                <TableRow key={d.id} className={`border-b last:border-b-0 hover:bg-accent/60 ${d.voided ? "text-muted-foreground line-through decoration-muted-foreground/40" : ""}`}>
                  <TableCell className="w-10 pr-0">
                    {!d.voided && (
                      <input type="checkbox" className="size-4 align-middle" checked={picked.has(d.id)} onChange={() => toggle(d.id)} aria-label={`Elegir ${deliveryCode(d.number)} para exportar`} />
                    )}
                  </TableCell>
                  <TableCell className="p-0">
                    <Link
                      href={`/${org}/contratos/${id}/entregas/${d.id}`}
                      className="block px-4 py-3 font-mono font-medium underline-offset-4 hover:underline"
                    >
                      {deliveryCode(d.number)}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge variant={d.voided ? "destructive" : "solid-stock"}>{d.voided ? "Anulada" : "Entregada"}</Badge>
                  </TableCell>
                  <TableCell className="num whitespace-nowrap">{formatIso(d.delivered_on)}</TableCell>
                  <TableCell>{d.listName}</TableCell>
                  <TableCell className="num text-right">{d.lines}</TableCell>
                  <TableCell className="num text-right">{d.units}</TableCell>
                  <TableCell>{d.received_by ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      </PendingSwap>
    </PageSection>
    </NavPending>
  );
}
