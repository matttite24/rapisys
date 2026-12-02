import { ResetPasswordForm } from "@/components/password-forms";

// Se llega desde el enlace del correo (que abre una sesión en /auth/callback). Sin sesión, el proxy manda al inicio de sesión.
export default function ResetPasswordPage() {
  return <ResetPasswordForm />;
}
