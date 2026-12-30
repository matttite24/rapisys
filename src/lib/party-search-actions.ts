"use server";

import { isSchemaError, logDbError, SCHEMA_MESSAGE } from "@/lib/db-error";
import { applySearch, cleanSearch } from "@/lib/search";
import { getOrgId } from "@/lib/orgs";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type PartyOption = { id: string; name: string; ruc: string | null };

// Busca clientes o responsables por nombre o RUC (hasta 15). Reemplaza al selector que cargaba todos los registros.
export async function searchParties(org: string, kind: "client" | "manager", q: string): Promise<PartyOption[]> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const term = cleanSearch(q).slice(0, 100);
  const supabase = await createClient();
  let query = supabase
    .from(kind === "client" ? "clients" : "contract_managers")
    .select("id, name, ruc")
    .eq("organization_id", orgId)
    .order("name")
    .order("id")
    .limit(15);
  query = applySearch(query, ["name", "ruc"], term);
  const { data, error } = await query;
  if (error) {
    logDbError("búsqueda de clientes y responsables", error);
    throw new Error(isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudieron buscar los clientes o ejecutivos de negocios. Inténtalo de nuevo.");
  }
  return (data ?? []) as PartyOption[];
}
