// Lectura de un valor de la dirección (`?desde=…`): el primero si viene repetido y, si es una fecha AAAA-MM-DD válida, ella; si no, vacío.
export const firstParam = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? "";
export const queryDate = (v: string | string[] | undefined): string => {
  const s = firstParam(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : "";
};
