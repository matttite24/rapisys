"use client";

import Link from "next/link";
import { useActionState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { PowerServiceIcon } from "@hugeicons/core-free-icons";
import { AuthFrame } from "@/components/auth-form";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { requestPasswordReset, updatePassword } from "@/app/(auth)/actions";

function Head({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col items-center gap-5">
      <span className="grid size-12 place-items-center bg-brand text-brand-foreground">
        <HugeiconsIcon icon={PowerServiceIcon} aria-hidden className="size-7" strokeWidth={2} />
      </span>
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="max-w-sm text-sm text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}

// Pedir el enlace para recuperar la contraseña.
export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState(requestPasswordReset, undefined);
  return (
    <AuthFrame>
      <div className="relative flex flex-col gap-8 px-6 py-10 sm:gap-9 sm:px-14 sm:py-14">
        <Head title="Recuperar contraseña" text="Escribe el correo de tu cuenta y te enviamos un enlace para elegir una contraseña nueva." />
        <form action={action} className="flex flex-col gap-6">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="email">Correo</FieldLabel>
              <Input id="email" name="email" type="email" autoComplete="email" required autoFocus className="h-11" />
            </Field>
            {state?.error && <FieldError>{state.error}</FieldError>}
            {state?.message && <p role="status" className="text-sm text-foreground">{state.message}</p>}
          </FieldGroup>
          <Button type="submit" variant="brand" size="lg" disabled={pending} className="w-full">
            {pending ? "Enviando…" : "Enviar enlace"}
          </Button>
        </form>
        <p className="text-center text-sm text-muted-foreground">
          <Link href="/login" className="font-medium text-foreground underline underline-offset-4">Volver a iniciar sesión</Link>
        </p>
      </div>
    </AuthFrame>
  );
}

// Elegir la contraseña nueva (con la sesión que abrió el enlace del correo).
export function ResetPasswordForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(updatePassword, undefined);
  return (
    <AuthFrame>
      <div className="relative flex flex-col gap-8 px-6 py-10 sm:gap-9 sm:px-14 sm:py-14">
        <Head title="Contraseña nueva" text="Elige una contraseña de al menos 8 caracteres." />
        <form action={action} className="flex flex-col gap-6">
          {next && <input type="hidden" name="next" value={next} />}
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="password">Contraseña nueva</FieldLabel>
              <Input id="password" name="password" type="password" minLength={8} autoComplete="new-password" required autoFocus className="h-11" />
            </Field>
            <Field>
              <FieldLabel htmlFor="confirm">Repite la contraseña</FieldLabel>
              <Input id="confirm" name="confirm" type="password" minLength={8} autoComplete="new-password" required className="h-11" />
            </Field>
            {state?.error && <FieldError>{state.error}</FieldError>}
          </FieldGroup>
          <Button type="submit" variant="brand" size="lg" disabled={pending} className="w-full">
            {pending ? "Guardando…" : "Guardar contraseña"}
          </Button>
        </form>
      </div>
    </AuthFrame>
  );
}
