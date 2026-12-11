// De dónde viene el transporte de una factura: una línea de transporte dentro de la factura, un valor aparte («Añadir transporte»), o ambos.
// Su valor no se guarda como un producto: se reparte en el costo final de cada producto de la factura.
export type FreightKind = "invoice" | "apart" | "both";

export function freightKindOf(inInvoice: boolean, apart: boolean): FreightKind | null {
  return inInvoice && apart ? "both" : inInvoice ? "invoice" : apart ? "apart" : null;
}
