// Datos de la hoja de una entrega: una fila por línea entregada, con la fecha, el activo, los productos de la bodega que la cubrieron
// y su costo final (con IVA y con el descuento al pagar). El documento se arma en report-docs y sale por el motor único (report-export).
import type { DeliveryColumnKey } from "@/lib/delivery-columns";

export type DeliveryExcelLine = {
  n: number;
  date: string;
  partNumber: string;
  description: string;
  asset: string;
  quantity: number;
  unit: string;
  products: string;
  suppliers: string;
  // Costo final con IVA de la línea (suma de sus productos); null si algún producto no tiene costo.
  costCents: number | null;
};

// Una línea con varios activos sale en una fila por unidad con activo (cantidad 1, su costo en proporción) y, si faltan activos
// para todas las unidades, una última fila con el resto sin activo. Con un activo o ninguno, la línea sale entera.
export function splitLineByAssets(line: DeliveryExcelLine, assets: string[]): DeliveryExcelLine[] {
  const withAsset = Math.min(assets.length, Math.floor(line.quantity));
  if (assets.length < 2 || withAsset < 1) return [line];
  const parts = assets.slice(0, withAsset).map((asset) => ({ asset, quantity: 1 }));
  const rest = line.quantity - withAsset;
  if (rest > 0) parts.push({ asset: "", quantity: rest });
  let left = line.costCents;
  return parts.map((p, i) => {
    let cost: number | null = null;
    if (line.costCents !== null && left !== null) {
      cost = i === parts.length - 1 ? left : Math.round((line.costCents * p.quantity) / line.quantity);
      left -= cost;
    }
    return { ...line, asset: p.asset, quantity: p.quantity, costCents: cost };
  });
}

export type DeliveryExcelInput = {
  contract: { code: string; name: string; client: string };
  delivery: { code: string; date: string; list: string; receivedBy: string | null; voided: boolean };
  lines: DeliveryExcelLine[];
  columns?: DeliveryColumnKey[];
};
