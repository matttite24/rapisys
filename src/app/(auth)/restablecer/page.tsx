import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/password-forms";

async function Form({ searchParams }: { searchParams: PageProps<"/restablecer">["searchParams"] }) {
  const { next } = await searchParams;
  return <ResetPasswordForm next={typeof next === "string" ? next : undefined} />;
}

// Se llega desde el enlace del correo (que abre una sesión en /auth/callback o /auth/confirm). Sin sesión, el proxy manda al inicio de sesión.
export default function ResetPasswordPage({ searchParams }: PageProps<"/restablecer">) {
  return (
    <Suspense>
      <Form searchParams={searchParams} />
    </Suspense>
  );
}
