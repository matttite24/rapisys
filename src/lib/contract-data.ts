import { cache } from "react";
import { ok } from "@/lib/db-error";
import { createClient } from "@/lib/supabase/server";

// Contrato de la URL (RLS: solo miembros). Una sola consulta: el slug de la
// organización se filtra con un join. cache() lo comparte entre el layout y la página.
export const getContract = cache(async (org: string, id: string) => {
  const supabase = await createClient();
  const { data } = ok("proceso", await supabase
    .from("contracts")
    .select("*, organizations!inner(slug)")
    .eq("id", id)
    .eq("organizations.slug", org)
    .maybeSingle());
  if (!data) return null;
  const { organizations: _org, ...c } = data;
  void _org;
  return { orgId: c.organization_id as string, c };
});

// Totales de cobro de un proceso a crédito (valor final y costo de lo entregado). Es un cálculo pesado (suma el costo de cada
// línea entregada) que piden el layout del proceso y la sección Utilidad: cache() hace que se calcule una sola vez por pedido.
export const getBillingTotals = cache(async (id: string) => {
  const supabase = await createClient();
  return supabase.rpc("contract_billing_totals", { p_contract_id: id });
});
