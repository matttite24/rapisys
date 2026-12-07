import { PagePagination } from "@/components/page-shortcuts";

// Paginación de un listado: vive siempre en el pie fijo (y en la barra del móvil), con la misma forma en todas las pantallas.
// `params` conserva otros filtros (p. ej. la búsqueda). No pinta nada en la página.
export function Pager({
  basePath,
  page,
  total,
  params = {},
  size,
  always,
}: {
  basePath: string;
  page: number;
  total: number;
  params?: Record<string, string>;
  size?: number;
  // Se muestra aunque haya una sola página.
  always?: boolean;
  className?: string;
}) {
  return <PagePagination basePath={basePath} page={page} total={total} params={params} size={size} always={always} />;
}
