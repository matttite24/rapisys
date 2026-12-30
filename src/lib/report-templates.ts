// Plantillas de la tabla de trabajo de un proceso: cada una dice qué es una fila y trae las vistas ya armadas que reemplazan a los
// reportes sueltos. Los datos salen de report-tables; las columnas de las vistas se nombran por su título.
import { EMPTY_VIEW, type GridView } from "@/lib/grid-view";

export type ReportTemplate = {
  id: string; // también es la dirección: /reportes/{id}/ver
  title: string;
  row: string; // qué es cada fila
  // Qué fecha cortan «Desde» y «Hasta»; vacío = sin fechas.
  dates: string;
  presets: { name: string; view: GridView }[];
};

const view = (p: Partial<GridView>): GridView => ({ ...EMPTY_VIEW, ...p });
// «Mayor que cero»: desde un centavo (o una centésima de unidad).
const some = (col: string) => ({ col, op: "gte" as const, value: "0,01" });
const is = (col: string, value: string) => ({ col, op: "eq" as const, value });

export const REPORT_TEMPLATES: ReportTemplate[] = [
  {
    id: "tabla-items", title: "Ítems comprados", row: "Un ítem de cada factura, con lo comprado, lo entregado y lo que queda en bodega.", dates: "Período de la factura",
    presets: [
      { name: "Por producto", view: view({ group: "Ítem" }) },
      { name: "Por proveedor", view: view({ group: "Proveedor" }) },
      { name: "En bodega", view: view({ filters: [some("Cant. en bodega")] }) },
    ],
  },
  {
    id: "tabla-facturas", title: "Facturas", row: "Una factura, con lo pagado, el saldo y su vencimiento.", dates: "Período de la factura",
    presets: [
      { name: "Cuentas por pagar", view: view({ filters: [some("Saldo")], group: "Proveedor" }) },
      { name: "Pagadas", view: view({ filters: [is("Estado de pago", "Pagada")] }) },
    ],
  },
  {
    id: "tabla-pagos", title: "Pagos y gastos", row: "Un movimiento: pago de factura, gasto del proceso o anticipo.", dates: "Fecha del movimiento",
    presets: [
      { name: "Gastos", view: view({ filters: [is("Origen", "Gasto")] }) },
      { name: "Anticipos", view: view({ filters: [is("Origen", "Anticipo")] }) },
      { name: "Cheques por cobrar", view: view({ filters: [is("Tipo", "Cheque posfechado")] }) },
      { name: "Salidas por cuenta", view: view({ filters: [some("Salida de dinero")], group: "Cuenta bancaria" }) },
    ],
  },
  {
    id: "tabla-entregas", title: "Entregas", row: "Un ítem entregado, con su entrega, activo y costo.", dates: "Fecha de entrega",
    presets: [
      { name: "Costo por activo", view: view({ group: "Activo" }) },
      { name: "Por entrega", view: view({ group: "Entrega" }) },
    ],
  },
  {
    id: "tabla-lineas", title: "Líneas del proceso", row: "Una línea pedida, con cuánto está cubierto y cuánto falta.", dates: "",
    presets: [
      { name: "Sin cubrir", view: view({ filters: [some("Sin cubrir")] }) },
      { name: "Por lista", view: view({ group: "Lista" }) },
      { name: "Por estado", view: view({ group: "Estado" }) },
    ],
  },
];

// Reportes sueltos que la tabla ya cubre por completo: no salen como tarjeta (sus botones «Exportar» y direcciones siguen sirviendo).
export const COVERED_REPORTS = new Set(["base-items", "facturas-pagos", "por-pagar", "gastos-anticipos", "costo-activo", "abastecimiento", "items-entregados"]);
