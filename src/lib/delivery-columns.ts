// Columnas del Excel del detalle de una entrega, en su orden. Sin dependencias: las usan el modal del navegador y el generador.
export const DELIVERY_COLUMNS = [
  { key: "n", title: "N.º", width: 6, right: false },
  { key: "date", title: "Fecha de entrega", width: 15, right: false },
  { key: "part", title: "N.º de parte", width: 20, right: false },
  { key: "desc", title: "Descripción", width: 44, right: false },
  { key: "asset", title: "Activo", width: 32, right: false },
  { key: "products", title: "Productos entregados", width: 44, right: false },
  { key: "supplier", title: "Proveedor", width: 26, right: false },
  { key: "qty", title: "Cantidad", width: 11, right: true },
  { key: "unit", title: "Unidad", width: 10, right: false },
  { key: "cost", title: "Costo final (con IVA)", width: 18, right: true },
] as const satisfies readonly { key: string; title: string; width: number; right: boolean }[];

export type DeliveryColumnKey = (typeof DELIVERY_COLUMNS)[number]["key"];
export const ALL_DELIVERY_COLUMNS: DeliveryColumnKey[] = DELIVERY_COLUMNS.map((c) => c.key);

// ?cols=a,b,c: solo claves válidas, en el orden del reporte; sin nada válido, todas.
export function parseDeliveryColumns(raw: string | null | undefined): DeliveryColumnKey[] {
  const wanted = new Set((raw ?? "").split(",").map((x) => x.trim()));
  const picked = ALL_DELIVERY_COLUMNS.filter((k) => wanted.has(k));
  return picked.length ? picked : ALL_DELIVERY_COLUMNS;
}

// ?rows=1,2,5: números de línea a exportar; sin indicar (o sin nada válido), todas.
export function parseRowNumbers(raw: string | null | undefined): Set<number> | null {
  if (!raw) return null;
  const nums = raw.split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0);
  return nums.length ? new Set(nums) : null;
}
