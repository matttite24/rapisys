import "server-only";
import { createClient } from "@supabase/supabase-js";

// Cliente con la clave de servicio (SUPABASE_SERVICE_ROLE_KEY): se salta RLS y puede crear usuarios. Solo para código de servidor
// (acciones y rutas); la clave no lleva el prefijo NEXT_PUBLIC_ para que nunca llegue al navegador. Devuelve null si falta la clave.
export function createAdminClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!key || !url) return null;
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}
