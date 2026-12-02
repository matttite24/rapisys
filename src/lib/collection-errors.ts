import { SCHEMA_MESSAGE, isSchemaError, logDbError, type DbError } from "@/lib/db-error";

// Mensaje claro para los errores del cobro de un proceso.
export function collectionError(error: DbError): string {
  const m = error.message;
  if (error.code === "42501" || m === "forbidden") return "No tienes permiso para registrar el cobro.";
  if (m === "bad_status") return "El proceso no está en el paso de cobro. Actualiza la pantalla.";
  if (m === "reconciled") return "El cobro ya está conciliado en Bancos: quita primero la conciliación para poder deshacerlo.";
  if (m === "bad_account") return "Esa cuenta no es de esta organización.";
  logDbError("cobro", error);
  return isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo registrar el cobro. Inténtalo de nuevo.";
}
