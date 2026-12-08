// Costo con IVA de una unidad: el costo sin IVA (que puede traer decimales de centavo) más el IVA de su línea (15 % si no se conoce,
// como en la utilidad). No se redondea aquí: se redondea el total de cada fila, para que la suma cuadre con lo pagado.
export const DEFAULT_VAT = 15;
export const withVat = (cents: number, vat: number | null | undefined): number => (cents * (100 + (vat ?? DEFAULT_VAT))) / 100;
