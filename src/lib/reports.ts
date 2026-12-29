// Reportes de un proceso: cada uno es una entrada de este catálogo. La pantalla Reportes del proceso lista los títulos con su
// explicación y, al tocar uno, abre un panel con SOLO los parámetros que ese reporte admite (`fields`). Agregar un reporte nuevo es
// agregar una entrada aquí (y su ruta de descarga); el panel y la lista no cambian.

// Conjunto de columnas que se puede elegir (ver billing-columns y delivery-columns).
export type ColumnSet = "billing-all" | "billing" | "delivery";

export type ReportFields = {
  // Rango de fechas de entrega.
  dates?: boolean;
  // Qué entregas entran: `many` = todas o las que se elijan; `one` = una sola, obligatoria.
  deliveries?: "many" | "one";
  columns?: ColumnSet;
  // Estado de pago de las facturas: todas, con saldo o pagadas.
  payState?: boolean;
  // Qué fecha corta el reporte de adquisición: la de compra de la factura, la del movimiento bancario o la de entrega.
  cut?: boolean;
};

export type ReportValues = {
  from?: string;
  to?: string;
  // `many`: ids elegidos (vacío = todas). `one`: el id.
  deliveries?: string[];
  cols?: string[];
  payState?: "pending" | "paid";
  cut?: "purchase" | "bank" | "delivery";
};

export type ReportDef = {
  id: string;
  title: string;
  // Explicación que se ve en la lista.
  description: string;
  // Qué lleva el archivo, en el panel.
  includes: readonly string[];
  fields: ReportFields;
  filename: string;
  // Demasiadas columnas para una hoja de papel: solo pantalla y Excel.
  noPdf?: boolean;
  // Dirección de la descarga; `base` es /{org}/contratos/{id}.
  url: (base: string, v: ReportValues) => string;
};

function query(pairs: Record<string, string | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(pairs)) if (v) p.set(k, v);
  return p.size ? `?${p}` : "";
}

// Corte del reporte de adquisición en la dirección (la compra es el corte por defecto: no se manda).
const CUT_PARAM = { purchase: undefined, bank: "banco", delivery: "entrega" } as const;

export const REPORTS: readonly ReportDef[] = [
  {
    id: "base-items",
    title: "Base por ítem",
    description: "Todo en una sola tabla para armar tus propios reportes: cada ítem con su factura, proveedor, lo comprado, lo entregado y lo que queda en bodega.",
    includes: [
      "Una fila por ítem de cada factura, con fecha, proveedor, estado de pago y costo final.",
      "Cantidad y valor comprado, por entregar, entregado, usado en otros procesos y en bodega.",
      "Línea, lista, activo y entregas donde se usó.",
      "También lo usado de facturas de otros procesos y la carga inicial. El período es el mes al que se carga cada factura.",
    ],
    fields: { dates: true },
    filename: "base-por-item.xlsx",
    noPdf: true,
    url: (base, v) => `${base}/reportes/base-items/excel${query({ desde: v.from, hasta: v.to })}`,
  },
  {
    id: "adquisicion-pagos",
    title: "Adquisición y pagos",
    description: "Cada factura del proceso con sus pagos (fecha real del banco, banco y cuenta), lo comprado, lo entregado, lo que queda en bodega y los servicios; más las facturas compradas en el período y su remanente de stock.",
    includes: [
      "Una fila por pago de cada factura, con la fecha del movimiento del estado de cuenta, el banco y la cuenta.",
      "Comprado, entregado, remanente en bodega y servicios (comprados y entregados) de cada factura.",
      "Lo entregado al proceso sin factura aparece como «Carga inicial»; el remanente en dinero del stock de cada proveedor.",
      "Hojas «Facturas compradas» y «Remanentes de stock»: lo comprado en el período (el mes al que se carga la factura, sea cual sea el corte) y lo que de eso sigue en bodega.",
      "Hoja «Carga inicial»: item por item, lo entregado al proceso sin factura y lo que de la carga inicial sigue en bodega.",
    ],
    fields: { dates: true, cut: true },
    filename: "adquisicion-y-pagos.xlsx",
    url: (base, v) => `${base}/reportes/adquisicion-pagos/excel${query({ desde: v.from, hasta: v.to, corte: CUT_PARAM[v.cut ?? "purchase"] })}`,
  },
  {
    id: "cobro-entregas",
    title: "Reporte de todas las entregas",
    description: "El consolidado para cobrar: una fila por entrega y el detalle de cada línea con su costo, margen, valor final y utilidad.",
    includes: [
      "Hoja «Resumen»: una fila por entrega con su costo, valor final y utilidad.",
      "Hoja «Detalle»: cada línea de las entregas, con las columnas que elijas.",
      "Solo entregas vigentes; las anuladas no entran.",
    ],
    fields: { dates: true, deliveries: "many", columns: "billing-all" },
    filename: "reporte-de-entregas.xlsx",
    url: (base, v) => `${base}/revision/consolidado/excel${query({
      desde: v.from, hasta: v.to,
      entregas: v.deliveries?.length ? v.deliveries.join(",") : undefined,
      cols: v.cols?.join(","),
    })}`,
  },
  {
    id: "cobro-entrega",
    title: "Reporte de una entrega",
    description: "El reporte de una sola entrega: sus líneas con costo, margen aplicado, valor final y utilidad.",
    includes: [
      "Las líneas incluidas en Utilidad de la entrega elegida.",
      "Totales de costo, valor final y utilidad.",
      "Las columnas que elijas.",
    ],
    fields: { deliveries: "one", columns: "billing" },
    filename: "reporte-de-entrega.xlsx",
    url: (base, v) => `${base}/revision/entrega/${v.deliveries?.[0]}/excel${query({ cols: v.cols?.join(",") })}`,
  },
  {
    id: "hoja-entrega",
    title: "Hoja de una entrega",
    description: "El detalle operativo de una entrega: qué productos y de qué proveedor se entregaron en cada línea, con su activo y costo final.",
    includes: [
      "Cada línea con sus productos entregados y proveedor.",
      "Activo relacionado, cantidad y costo final con IVA.",
      "Las columnas que elijas.",
    ],
    fields: { deliveries: "one", columns: "delivery" },
    filename: "hoja-de-entrega.xlsx",
    url: (base, v) => `${base}/entregas/${v.deliveries?.[0]}/excel${query({ cols: v.cols?.join(",") })}`,
  },
  {
    id: "facturas-pagos",
    title: "Facturas y pagos",
    description: "Las facturas de compra del proceso con su estado de pago y cada movimiento: pagos, anticipos, notas de crédito y descuentos, con la cuenta bancaria usada.",
    includes: [
      "Hoja «Facturas»: proveedor, total a pagar, pagado, descuento, crédito, saldo, estado de pago y vencimiento.",
      "Hoja «Pagos»: cada movimiento con su fecha, forma de pago, cuenta bancaria y comprobante.",
      "Solo facturas completas; los borradores no entran.",
    ],
    fields: { dates: true, payState: true },
    filename: "facturas-y-pagos.xlsx",
    url: (base, v) => `${base}/compras/excel${query({ desde: v.from, hasta: v.to, estado: v.payState })}`,
  },
  {
    id: "por-pagar",
    title: "Cuentas por pagar",
    description: "Lo que falta pagar a cada proveedor de este proceso: saldo, lo vencido y las facturas abiertas con sus vencimientos.",
    includes: [
      "Hoja «Por proveedor»: facturas abiertas, total facturado, pagado, saldo, vencido y próximo vencimiento.",
      "Hoja «Facturas abiertas»: cada factura con saldo, su estado y los días de atraso.",
    ],
    fields: {},
    filename: "cuentas-por-pagar.xlsx",
    url: (base) => `${base}/reportes/por-pagar/excel`,
  },
  {
    id: "compras-productos",
    title: "Compras por producto",
    description: "Qué se compró en este proceso, a quién y a qué costo final, para comparar precios entre proveedores.",
    includes: [
      "Hoja «Por producto»: cantidad, proveedores, costo final promedio, mínimo y máximo.",
      "Hoja «Detalle de compras»: cada línea de factura con su precio, IVA y costo final con transporte y descuento.",
    ],
    fields: { dates: true },
    filename: "compras-por-producto.xlsx",
    url: (base, v) => `${base}/reportes/compras-productos/excel${query({ desde: v.from, hasta: v.to })}`,
  },
  {
    id: "gastos-anticipos",
    title: "Gastos y anticipos",
    description: "Los gastos del proceso y los anticipos entregados a proveedores, con la cuenta de donde salió cada pago.",
    includes: [
      "Hoja «Gastos»: concepto, categoría, beneficiario, forma de pago, cuenta y documento.",
      "Hoja «Anticipos»: monto, lo aplicado a facturas y el saldo de cada anticipo.",
    ],
    fields: { dates: true },
    filename: "gastos-y-anticipos.xlsx",
    url: (base, v) => `${base}/reportes/gastos-anticipos/excel${query({ desde: v.from, hasta: v.to })}`,
  },
  {
    id: "utilidad",
    title: "Utilidad del proceso",
    description: "Cuánto deja el proceso: precio referencial menos el costo de compra y los gastos, en total y por lista.",
    includes: [
      "Hoja «Resumen»: valor del contrato, costo, gastos, utilidad y margen.",
      "Hoja «Por lista»: la utilidad de cada lista y cuántas líneas faltan por costear.",
    ],
    fields: {},
    filename: "utilidad-del-proceso.xlsx",
    url: (base) => `${base}/reportes/utilidad/excel`,
  },
  {
    id: "costo-activo",
    title: "Costo por activo",
    description: "Cuánto costó lo entregado para cada vehículo o maquinaria del proceso.",
    includes: [
      "Hoja «Por activo»: ítems entregados y costo total con IVA de cada activo.",
      "Hoja «Detalle»: cada ítem entregado con su activo, entrega y costo.",
    ],
    fields: {},
    filename: "costo-por-activo.xlsx",
    url: (base) => `${base}/reportes/costo-activo/excel`,
  },
  {
    id: "abastecimiento",
    title: "Estado de abastecimiento",
    description: "Cómo va cada línea pedida: cuánto está en bodega, cuánto viene por llegar, cuánto falta cubrir y cuánto se entregó.",
    includes: [
      "Hoja «Resumen»: cuántas líneas hay en cada estado, por lista.",
      "Hoja «Líneas»: cada línea con sus cantidades y su estado.",
    ],
    fields: {},
    filename: "estado-de-abastecimiento.xlsx",
    url: (base) => `${base}/reportes/abastecimiento/excel`,
  },
  {
    id: "items-entregados",
    title: "Ítems entregados",
    description: "Todos los ítems entregados del proceso, uno por fila, con su fecha, entrega, activo y costo total.",
    includes: [
      "Fecha y número de entrega de cada ítem.",
      "Activo relacionado: el asignado a la línea o, si no tiene, el de su lista.",
      "Costo total con IVA, transporte y descuento.",
    ],
    fields: {},
    filename: "items-entregados.xlsx",
    url: (base) => `${base}/revision/items/excel`,
  },
];

// Dirección del PDF de un reporte (o, con `/imprimir`, de su página para imprimir; con `/ver`, de su tabla en pantalla): la misma ruta para todos, con lo elegido en el panel.
export function reportPdfUrl(def: ReportDef, base: string, v: ReportValues, page: "pdf" | "imprimir" | "ver" = "pdf"): string {
  return `${base}/reportes/${def.id}/${page}${query({
    desde: v.from, hasta: v.to,
    entregas: def.fields.deliveries === "many" && v.deliveries?.length ? v.deliveries.join(",") : undefined,
    entrega: def.fields.deliveries === "one" ? v.deliveries?.[0] : undefined,
    cols: v.cols?.join(","),
    estado: v.payState,
    corte: CUT_PARAM[v.cut ?? "purchase"],
  })}`;
}

// Lo que falta elegir para poder generar el archivo (null = nada).
export function missingField(def: ReportDef, v: ReportValues): string | null {
  if (def.fields.deliveries === "one" && !v.deliveries?.[0]) return "Elige la entrega.";
  if (def.fields.dates && v.from && v.to && v.from > v.to) return "La fecha «Desde» es posterior a «Hasta».";
  if (def.fields.columns && v.cols && v.cols.length === 0) return "Elige al menos una columna.";
  return null;
}
