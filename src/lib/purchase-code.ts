// Código secuencial de una factura de compra dentro de su organización: FC-0001, FC-0002… (lo asigna la base al crearla).
export function purchaseCode(seq: number | null | undefined): string {
  return seq ? `FC-${String(seq).padStart(4, "0")}` : "";
}
