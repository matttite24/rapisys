"use server";

import { revalidatePath } from "next/cache";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export type MemberState = { error?: string; token?: string; email?: string; emailed?: boolean } | undefined;

const ROLES = ["admin", "operator"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Traduce los errores de la base a mensajes que el usuario pueda usar.
function friendly(error: { code?: string; message: string }) {
  if (error.message.includes("al menos un administrador")) {
    return "La organización debe conservar al menos un administrador.";
  }
  if (error.code === "23505") return "Ya hay una invitación pendiente para ese correo.";
  if (error.code === "42501") return "Solo los administradores pueden hacer esto.";
  logDbError("miembros", error);
  if (isSchemaError(error)) return SCHEMA_MESSAGE;
  return "No se pudo completar la acción. Inténtalo de nuevo.";
}

export async function inviteMember(
  org: string,
  _: MemberState,
  formData: FormData,
): Promise<MemberState> {
  await requireUser();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const role = String(formData.get("role") ?? "");
  if (!EMAIL.test(email)) return { error: "Escribe un correo válido." };
  if (!ROLES.includes(role)) return { error: "Elige un rol." };

  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };

  const supabase = await createClient();
  // Una invitación vencida y sin aceptar ya no se ve en la lista, pero sigue ocupando el lugar de "pendiente" para ese correo
  // (índice único) y no se podía volver a invitar. Se borra antes de crear la nueva (RLS: solo un administrador puede).
  const { error: staleError } = await supabase
    .from("invitations")
    .delete()
    .eq("organization_id", orgId)
    .ilike("email", email.replace(/[\\%_]/g, "\\$&"))
    .is("accepted_at", null)
    .lte("expires_at", new Date().toISOString());
  if (staleError) return { error: friendly(staleError) };
  const { data: settings } = await supabase.from("organizations").select("invitation_days").eq("id", orgId).maybeSingle();
  const days = Number(settings?.invitation_days ?? 7);
  const expires = new Date(Date.now() + days * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from("invitations")
    .insert({ organization_id: orgId, email, role, expires_at: expires })
    .select("token")
    .single();
  if (error) return { error: friendly(error) };

  // Si la persona aún no tiene cuenta, Supabase le crea el usuario y le envía el correo para elegir su contraseña; el enlace
  // vuelve a la invitación. Si ya tiene cuenta (o falta la clave de servicio), queda solo el enlace para compartir.
  let emailed = false;
  const admin = createAdminClient();
  const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  if (admin && site) {
    const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${site}/auth/invitado?next=${encodeURIComponent(`/invitacion/${data.token}`)}` });
    if (!inviteError) emailed = true;
    else if (inviteError.code !== "email_exists") logDbError("miembros: correo de invitación", inviteError as never);
  }

  revalidatePath(`/${org}/ajustes/miembros`);
  return { token: data.token, email, emailed };
}

export async function revokeInvitation(org: string, id: string): Promise<MemberState> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.from("invitations").delete().eq("id", id);
  if (error) return { error: friendly(error) };
  revalidatePath(`/${org}/ajustes/miembros`);
}

export async function changeRole(
  org: string,
  userId: string,
  role: string,
): Promise<MemberState> {
  await requireUser();
  if (!ROLES.includes(role)) return { error: "Rol no válido." };
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("memberships")
    .update({ role })
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .select("user_id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "Solo los administradores pueden cambiar roles." };
  revalidatePath(`/${org}/ajustes/miembros`);
}

export async function removeMember(org: string, userId: string): Promise<MemberState> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("memberships")
    .delete()
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .select("user_id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso para quitar a este miembro." };
  revalidatePath(`/${org}/ajustes/miembros`);
}
