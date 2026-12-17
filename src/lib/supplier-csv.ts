// Lectura del CSV de proveedores. Solo lee y valida; guardar es cosa de supplier-import-actions.
// Misma lectura que los demás CSV: coma o punto y coma, comillas, encabezados con o sin tildes.
import { splitCsv } from "@/lib/item-csv";
import { rucError } from "@/lib/parties";
import { upperText } from "@/lib/upper";
export { upperText };

export type SupplierColumnKey = "name" | "trade_name" | "ruc" | "city" | "address" | "company_contact" | "seller_contact";

export const SUPPLIER_COLUMNS: { key: SupplierColumnKey; label: string; required?: boolean }[] = [
  { key: "name", label: "Razón social", required: true },
  { key: "trade_name", label: "Nombre comercial" },
  { key: "ruc", label: "Número de RUC" },
  { key: "city", label: "Ciudad" },
  { key: "address", label: "Dirección" },
  { key: "company_contact", label: "Contacto de empresa" },
  { key: "seller_contact", label: "Contacto de vendedor" },
];

export const SUPPLIER_TEMPLATE = SUPPLIER_COLUMNS.map((c) => c.label).join(";") + "\nFerretería El Tornillo S.A.;El Tornillo;1790012345001;Quito;Av. Principal 123;Ana Pérez 0999999999;Luis Mora 0988888888\n";
export const MAX_SUPPLIER_IMPORT_ROWS = 500;

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const ALIASES: Record<string, SupplierColumnKey> = {
  nombre: "name", proveedor: "name", "razon social": "name",
  "nombre comercial": "trade_name", comercial: "trade_name",
  ruc: "ruc", cedula: "ruc", "ruc o cedula": "ruc", "ruc/cedula": "ruc", "numero de ruc": "ruc", "numero ruc": "ruc",
  ciudad: "city", direccion: "address",
  "contacto de empresa": "company_contact", "contacto empresa": "company_contact", "contacto de la empresa": "company_contact",
  "contacto de vendedor": "seller_contact", "contacto vendedor": "seller_contact", vendedor: "seller_contact",
};

export type RawSupplierRow = Partial<Record<SupplierColumnKey, string>>;
export type SupplierImportRow = { name: string; trade_name: string; ruc: string; city: string; address: string; company_contact: string; seller_contact: string; error?: string };

export function readSuppliersCsv(raw: string): { present: SupplierColumnKey[]; rows: RawSupplierRow[]; error?: string } {
  const table = splitCsv(raw);
  if (table.length < 2) return { present: [], rows: [], error: "El archivo no tiene filas para importar." };
  const columns = table[0].map((h) => ALIASES[norm(h)]);
  for (const c of SUPPLIER_COLUMNS) {
    if (c.required && !columns.includes(c.key)) return { present: [], rows: [], error: `Falta la columna «${c.label}» en el encabezado.` };
  }
  if (table.length - 1 > MAX_SUPPLIER_IMPORT_ROWS) return { present: [], rows: [], error: `Máximo ${MAX_SUPPLIER_IMPORT_ROWS} proveedores por importación.` };
  const present = SUPPLIER_COLUMNS.map((c) => c.key).filter((k) => columns.includes(k));
  const rows = table.slice(1).map((cells) => {
    const row: RawSupplierRow = {};
    columns.forEach((key, i) => { if (key && row[key] === undefined) row[key] = (cells[i] ?? "").trim(); });
    return row;
  });
  return { present, rows };
}

// Aplica las columnas elegidas y valida cada fila con las mismas reglas del formulario de un proveedor.
export function buildSupplierRows(raw: RawSupplierRow[], selected: ReadonlySet<SupplierColumnKey>): SupplierImportRow[] {
  const get = (r: RawSupplierRow, k: SupplierColumnKey) => upperText(selected.has(k) || SUPPLIER_COLUMNS.find((c) => c.key === k)?.required ? (r[k] ?? "") : "");
  const seenRuc = new Set<string>();
  return raw.map((r) => {
    const row: SupplierImportRow = {
      name: get(r, "name"), trade_name: get(r, "trade_name"), ruc: get(r, "ruc").replace(/[\s.-]/g, ""), city: get(r, "city"), address: get(r, "address"),
      company_contact: get(r, "company_contact"), seller_contact: get(r, "seller_contact"),
    };
    if (!row.name) row.error = "Falta el nombre.";
    else if (row.name.length > 200) row.error = "El nombre pasa de 200 caracteres.";
    else if (row.trade_name.length > 200) row.error = "El nombre comercial pasa de 200 caracteres.";
    else if (row.city.length > 100) row.error = "La ciudad pasa de 100 caracteres.";
    else if (row.address.length > 300) row.error = "La dirección pasa de 300 caracteres.";
    else if (row.company_contact.length > 200 || row.seller_contact.length > 200) row.error = "Un contacto pasa de 200 caracteres.";
    else row.error = rucError(row.ruc) ?? undefined;
    if (!row.error && row.ruc) {
      if (seenRuc.has(row.ruc)) row.error = "RUC repetido en el archivo.";
      seenRuc.add(row.ruc);
    }
    return row;
  });
}
