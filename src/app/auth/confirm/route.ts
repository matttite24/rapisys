import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

// Destino del enlace del correo de invitación (plantilla con token_hash). Abre la sesión y lleva a elegir la contraseña;
// `redirect_to` es la dirección a la que seguir después (solo se acepta la del propio sitio).
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  let next = "/";
  const target = searchParams.get("redirect_to") ?? searchParams.get("next");
  if (target) {
    try {
      const u = new URL(target, origin);
      if (u.origin === origin) next = safeNext(u.pathname + u.search);
    } catch {}
  }

  if (tokenHash && type) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) {
      const dest = type === "invite" || type === "recovery" ? `/restablecer?next=${encodeURIComponent(next)}` : next;
      return NextResponse.redirect(`${origin}${dest}`);
    }
  }
  return NextResponse.redirect(`${origin}/login`);
}
