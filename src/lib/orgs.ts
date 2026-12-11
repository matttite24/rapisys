import { cache } from "react";
import { getSessionUser } from "@/lib/auth";
import type { Role } from "@/lib/roles";
import { ok } from "@/lib/db-error";
import { createClient } from "@/lib/supabase/server";

export type OrgOption = { name: string; slug: string };

// RLS ya limita el resultado a las organizaciones del usuario.
// cache() evita repetir la consulta entre componentes del mismo request.
export const getMyOrgs = cache(async (): Promise<OrgOption[]> => {
  const supabase = await createClient();
  const { data } = ok("organizaciones", await supabase
    .from("organizations")
    .select("name, slug")
    .order("name"));
  return data ?? [];
});

// Resuelve el id de la organización a partir del slug de la URL (RLS: solo miembros).
export const getOrgId = cache(async (slug: string): Promise<string | null> => {
  const supabase = await createClient();
  const { data } = ok("organización", await supabase
    .from("organizations")
    .select("id")
    .eq("slug", slug)
    .maybeSingle());
  return data?.id ?? null;
});

// Rol del usuario actual en la organización (null si no es miembro). El usuario sale del token (sin viaje a Supabase Auth).
export const getMyRole = cache(async (orgId: string): Promise<Role | null> => {
  const user = await getSessionUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data } = ok("membresía", await supabase
    .from("memberships")
    .select("role")
    .eq("organization_id", orgId)
    .eq("user_id", user.id)
    .maybeSingle());
  return (data?.role as Role | undefined) ?? null;
});
