"use client";

import { useSearchParams } from "next/navigation";
import { PageSection } from "@/components/page-section";
import { SearchInput } from "@/components/search-input";
import { SkeletonRows } from "@/components/table-skeleton";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchBar } from "@/components/url-search";
import { cn } from "@/lib/utils";

export type FallbackColumn = string | { title: string; right?: boolean; className?: string };

// Carga de un listado con su estructura real: la búsqueda (con lo que diga ?q=) y la cabecera de la tabla son las mismas que pinta la
// pantalla ya cargada, así que al llegar los datos solo cambian las filas: nada salta ni parpadea. `before` es lo que va entre la
// búsqueda y la tabla (por ejemplo, los filtros de existencias). La búsqueda aquí es solo visual: la real la reemplaza al cargar.
export function ListFallback({
  columns,
  search,
  rows = 8,
  before,
  section = true,
}: {
  columns: readonly FallbackColumn[];
  search?: { label: string; placeholder: string };
  rows?: number;
  before?: React.ReactNode;
  // Envolver en PageSection (como la mayoría de listados). Con `false`, solo la tabla.
  section?: boolean;
}) {
  const q = useSearchParams().get("q") ?? "";
  const table = (
    <>
      {before}
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((c) => {
              const col = typeof c === "string" ? { title: c } : c;
              return (
                <TableHead key={col.title} className={cn(col.right && "text-right", col.className)}>
                  {col.title}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody aria-busy>
          <SkeletonRows rows={rows} cols={columns.length} />
        </TableBody>
      </Table>
    </>
  );
  return (
    <>
      {search && (
        <SearchBar>
          <SearchInput key={q} label={search.label} placeholder={search.placeholder} defaultValue={q} />
        </SearchBar>
      )}
      {section ? <PageSection className="p-0">{table}</PageSection> : table}
    </>
  );
}
