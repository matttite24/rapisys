import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Usuario de la sesión. getUser() consulta al servidor de autenticación, así que
// se hace una sola vez por petición aunque varios componentes lo pidan.
export const getUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});

// Usuario de la sesión leído del token (getClaims verifica su firma sin ir al servidor de autenticación en cada
// petición; el proxy ya lo renovó). Basta para saber quién es (id, correo, nombre) y su rol; los datos los protege RLS.
// Úsalo en lugar de getUser() salvo que haga falta el usuario recién leído de Supabase Auth.
export type SessionUser = { id: string; email?: string; user_metadata: Record<string, unknown> };
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return null;
  return { id: claims.sub, email: claims.email, user_metadata: (claims.user_metadata ?? {}) as Record<string, unknown> };
});

// Barrera de las acciones del servidor: sin sesión válida no se hace nada y se manda a iniciar sesión.
// Los datos siguen protegidos por RLS; esto es una segunda barrera, no la única.
export const requireUser = cache(async () => {
  if (!(await getSessionUser())) redirect("/login");
});
