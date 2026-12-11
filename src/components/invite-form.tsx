"use client";

import Link from "next/link";
import { useActionState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Alert02Icon, Building03Icon } from "@hugeicons/core-free-icons";
import { acceptInvitation } from "@/app/(auth)/invitacion/[token]/actions";
import { logout } from "@/app/(auth)/actions";
import { AuthFrame } from "@/components/auth-form";
import { Button, buttonVariants } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { ROLE_LABEL, type Role } from "@/lib/roles";

export type InvitePreview = {
  organization: string;
  slug: string;
  email: string;
  role: Role;
  expires_at: string;
  invited_by: string | null;
  state: "pending" | "expired" | "accepted" | "member";
};

const ROLE_HINT: Record<Role, string> = {
  admin: "Gestiona procesos, compras y bodega, y también los miembros y ajustes de la organización.",
  operator: "Gestiona procesos, compras, bodega y pagos.",
};

const date = (iso: string) =>
  new Date(iso).toLocaleDateString("es-EC", { timeZone: "America/Guayaquil", day: "numeric", month: "long", year: "numeric" });

// Encabezado común: el icono y un rótulo corto sobre el título.
function Head({ kicker, title, tone = "brand" }: { kicker: string; title: string; tone?: "brand" | "muted" }) {
  return (
    <div className="flex flex-col items-center gap-5 text-center">
      <span className={tone === "brand" ? "grid size-12 place-items-center bg-brand text-brand-foreground" : "grid size-12 place-items-center bg-muted text-muted-foreground"}>
        <HugeiconsIcon icon={tone === "brand" ? Building03Icon : Alert02Icon} aria-hidden className="size-7" strokeWidth={2} />
      </span>
      <div className="flex flex-col items-center gap-1">
        <p className="caps text-muted-foreground">{kicker}</p>
        <h1 className="text-2xl font-semibold tracking-tight text-balance break-words">{title}</h1>
      </div>
    </div>
  );
}

function Body({ children }: { children: React.ReactNode }) {
  return (
    <AuthFrame>
      <div className="relative flex flex-col gap-8 px-6 py-10 sm:gap-9 sm:px-14 sm:py-14">{children}</div>
    </AuthFrame>
  );
}

// Cerrar sesión y volver a esta misma invitación con otra cuenta.
function SwitchAccount({ token, label, variant = "outline" }: { token: string; label: string; variant?: "outline" | "brand" }) {
  return (
    <form action={logout}>
      <input type="hidden" name="next" value={`/invitacion/${token}`} />
      <Button type="submit" variant={variant} size="lg" className="w-full">{label}</Button>
    </form>
  );
}

export function InviteForm({ token, preview, userEmail }: { token: string; preview: InvitePreview | null; userEmail: string }) {
  const [state, action, pending] = useActionState(acceptInvitation.bind(null, token), undefined);

  if (!preview) {
    return (
      <Body>
        <Head kicker="Invitación" title="Este enlace no es válido" tone="muted" />
        <p className="text-center text-sm text-muted-foreground">
          Revisa que el enlace esté completo o pide al administrador de la organización que te envíe uno nuevo.
        </p>
        <Link href="/" className={buttonVariants({ variant: "outline", size: "lg", className: "w-full" })}>Ir al inicio</Link>
      </Body>
    );
  }

  if (preview.state === "member") {
    return (
      <Body>
        <Head kicker="Invitación" title={`Ya eres parte de ${preview.organization}`} />
        <Link href={`/${preview.slug}`} className={buttonVariants({ variant: "brand", size: "lg", className: "w-full" })}>
          Entrar a {preview.organization}
        </Link>
      </Body>
    );
  }

  if (preview.state !== "pending") {
    return (
      <Body>
        <Head kicker={preview.organization} title={preview.state === "expired" ? "La invitación venció" : "La invitación ya se usó"} tone="muted" />
        <p className="text-center text-sm text-muted-foreground">
          {preview.state === "expired" ? `Venció el ${date(preview.expires_at)}. ` : "Se aceptó con otra cuenta. "}
          Pide {preview.invited_by ? `a ${preview.invited_by}` : "al administrador"} que te invite de nuevo.
        </p>
        <Link href="/" className={buttonVariants({ variant: "outline", size: "lg", className: "w-full" })}>Ir al inicio</Link>
      </Body>
    );
  }

  const otherAccount = userEmail.toLowerCase() !== preview.email.toLowerCase();

  return (
    <Body>
      <Head kicker={preview.invited_by ? `${preview.invited_by} te invita a` : "Te invitan a"} title={preview.organization} />

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 border-y py-5 text-sm">
        <dt className="text-muted-foreground">Rol</dt>
        <dd>
          <span className="font-medium">{ROLE_LABEL[preview.role]}</span>
          <span className="block text-muted-foreground">{ROLE_HINT[preview.role]}</span>
        </dd>
        <dt className="text-muted-foreground">Para</dt>
        <dd className="truncate font-mono" title={preview.email}>{preview.email}</dd>
        <dt className="text-muted-foreground">Vence</dt>
        <dd>{date(preview.expires_at)}</dd>
      </dl>

      {otherAccount ? (
        <div className="flex flex-col gap-4">
          <p role="alert" className="text-sm">
            Iniciaste sesión como <span className="font-mono break-all">{userEmail || "otra cuenta"}</span>. Para aceptar, entra con{" "}
            <span className="font-mono break-all">{preview.email}</span>.
          </p>
          <SwitchAccount token={token} label={`Entrar como ${preview.email}`} variant="brand" />
        </div>
      ) : (
        <form action={action} className="flex flex-col gap-3">
          {state?.error && <FieldError>{state.error}</FieldError>}
          <Button type="submit" variant="brand" size="lg" disabled={pending} className="w-full">
            {pending ? "Uniéndote…" : `Unirme a ${preview.organization}`}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Entrarás con <span className="font-mono">{userEmail}</span>.
          </p>
        </form>
      )}
    </Body>
  );
}
