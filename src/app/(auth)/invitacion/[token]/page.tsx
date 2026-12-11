import { Suspense } from "react";
import { InviteForm, type InvitePreview } from "@/components/invite-form";
import { getUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Invitación a una organización: muestra a qué organización, con qué rol y para qué correo antes de aceptar.
async function Invite({ params }: { params: PageProps<"/invitacion/[token]">["params"] }) {
  const { token } = await params;
  const [user, supabase] = await Promise.all([getUser(), createClient()]);
  const { data } = UUID.test(token) ? await supabase.rpc("invitation_preview", { p_token: token }) : { data: null };
  return <InviteForm token={token} preview={(data as InvitePreview | null) ?? null} userEmail={user?.email ?? ""} />;
}

export default function InvitePage({ params }: PageProps<"/invitacion/[token]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Abriendo tu invitación…</p>}>
      <Invite params={params} />
    </Suspense>
  );
}
