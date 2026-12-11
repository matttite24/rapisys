// Reglas de celda comunes a las tres salidas de un reporte (Excel, PDF e impresión): qué columnas son numéricas y cómo se lee cada
// valor en papel. Sin dependencias pesadas: lo puede importar cualquier módulo.
import { formatIso } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import type { Cell, TableCol } from "@/lib/table-excel";

const num = new Intl.NumberFormat("es-EC", { maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("es-EC", { maximumFractionDigits: 0 });
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Columnas numéricas (alineadas a la derecha).
export const isNumericCol = (c: TableCol) => c.fmt !== undefined && c.fmt !== "text" && c.fmt !== "date";

// Valor de una celda tal como se lee en el papel: dinero con su signo, porcentajes con un decimal, cantidades sin ceros de más y
// fechas ISO como «09 nov 2026».
export function showCell(v: Cell, fmt: TableCol["fmt"]): string {
  if (v === null || v === undefined || v === "") return "";
  if (fmt === "date" && typeof v === "string" && ISO_DATE.test(v)) return formatIso(v);
  if (typeof v === "string") return v;
  switch (fmt) {
    case "usd": return formatCents(v);
    case "pct": return `${num.format(Math.round(v * 10) / 10)} %`;
    case "int": return int.format(v);
    case "qty": return num.format(v);
    default: return String(v);
  }
}
