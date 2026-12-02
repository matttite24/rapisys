"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/client";
import { safeNext } from "@/lib/safe-next";

// Destino del enlace del correo de invitación con la plantilla estándar de Supabase: la sesión llega en el fragmento (#access_token=…),
// que el servidor no ve; aquí se lee, se abre la sesión y se lleva a elegir la contraseña.
function Open() {
  const router = useRouter();
  const params = useSearchParams();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    async function open() {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const access_token = hash.get("access_token");
      const refresh_token = hash.get("refresh_token");
      if (!access_token || !refresh_token) return setFailed(true);
      const { error } = await createClient().auth.setSession({ access_token, refresh_token });
      if (error) return setFailed(true);
      router.replace(`/restablecer?next=${encodeURIComponent(safeNext(params.get("next")))}`);
    }
    void open();
  }, [params, router]);

  return (
    <main className="flex min-h-svh items-center justify-center p-6 text-sm text-muted-foreground">
      {failed ? (
        <p role="alert">
          El enlace venció o ya se usó. Pide que te inviten de nuevo, o <Link href="/login" className="underline">inicia sesión</Link>.
        </p>
      ) : (
        <p>Abriendo tu invitación…</p>
      )}
    </main>
  );
}

export default function InvitedPage() {
  return (
    <Suspense>
      <Open />
    </Suspense>
  );
}
