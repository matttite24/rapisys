"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { MAX_SUPPLIER_IMPORT_ROWS, buildSupplierRows, type SupplierImportRow } from "@/lib/supplier-csv";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export type SupplierImportResult = { error?: string; count?: number; rowErrors?: Record<number, string> } | undefined;

// Importa proveedores desde las filas ya leídas del CSV. Todo o nada: si una fila no es válida o su RUC ya existe,
// no se guarda ninguna y se devuelve el motivo por fila (posición en el archivo).
export async function importSuppliers(org: string, rows: SupplierImportRow[]): Promise<SupplierImportResult> {
  await requireUser();
  if (!Array.isArray(rows) || rows.length === 0) return { error: "No hay proveedores para importar." };
  if (rows.length > MAX_SUPPLIER_IMPORT_ROWS) return { error: `Máximo ${MAX_SUPPLIER_IMPORT_ROWS} proveedores por importación.` };
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };

  // El servidor vuelve a validar con las mismas reglas del archivo (no confía en lo que manda el navegador).
  const str = (v: unknown) => String(v ?? "");
  const checked = buildSupplierRows(
    rows.map((r) => ({ name: str(r.name), trade_name: str(r.trade_name), ruc: str(r.ruc), city: str(r.city), address: str(r.address), company_contact: str(r.company_contact), seller_contact: str(r.seller_contact) })),
    new Set(["name", "trade_name", "ruc", "city", "address", "company_contact", "seller_contact"]),
  );
  const rowErrors: Record<number, string> = {};
  checked.forEach((r, i) => { if (r.error) rowErrors[i] = r.error; });
  if (Object.keys(rowErrors).length) return { rowErrors };

  const clean = checked.map((r) => ({ organization_id: orgId, name: r.name, trade_name: r.trade_name || null, ruc: r.ruc || null, city: r.city || null, address: r.address || null, company_contact: r.company_contact || null, seller_contact: r.seller_contact || null }));

  const supabase = await createClient();
  const rucs = clean.map((c) => c.ruc).filter((v): v is string => Boolean(v));
  if (rucs.length) {
    const { data, error } = await supabase.from("suppliers").select("ruc").eq("organization_id", orgId).in("ruc", rucs);
    if (error) { logDbError("importSuppliers: RUC", error); return { error: isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo revisar los RUC. Inténtalo de nuevo." }; }
    const taken = new Set((data ?? []).map((d) => String(d.ruc)));
    clean.forEach((c, i) => { if (c.ruc && taken.has(c.ruc)) rowErrors[i] = "Ya existe un proveedor con ese RUC."; });
    if (Object.keys(rowErrors).length) return { rowErrors };
  }

  const { error } = await supabase.from("suppliers").insert(clean);
  if (error) {
    if (error.code === "42501") return { error: "No tienes permiso para importar proveedores." };
    logDbError("importSuppliers", error);
    return { error: isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo importar. Revisa el archivo e inténtalo de nuevo." };
  }
  revalidatePath(`/${org}/bodega`);
  return { count: clean.length };
}
