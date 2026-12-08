import { finishUpload, prepareUpload } from "@/lib/file-actions";
import { FILES_BUCKET } from "@/lib/files";
import { createClient } from "@/lib/supabase/client";
import { makeThumbnail } from "@/lib/thumbnail";

// Sube un archivo a una compra del proceso (directo a Storage con URL firmada) y devuelve el id del archivo.
export async function uploadPurchaseFile(org: string, contractId: string, purchaseId: string, f: File): Promise<{ id?: string; error?: string }> {
  const meta = { name: f.name, size: f.size, type: f.type, source: "purchase" as const, sourceId: purchaseId };
  try {
    const prep = await prepareUpload(org, contractId, meta);
    if (prep.error || !prep.path || !prep.token) return { error: prep.error ?? "No se pudo preparar la subida." };
    const supabase = createClient();
    const { error } = await supabase.storage.from(FILES_BUCKET).uploadToSignedUrl(prep.path, prep.token, f, { contentType: prep.mime });
    if (error) return { error: "No se pudo subir el archivo. Revisa tu conexión." };
    let thumbPath: string | undefined;
    if (prep.thumbPath && prep.thumbToken) {
      const blob = await makeThumbnail(f);
      if (blob) {
        const up = await supabase.storage.from(FILES_BUCKET).uploadToSignedUrl(prep.thumbPath, prep.thumbToken, blob, { contentType: "image/webp" });
        if (!up.error) thumbPath = prep.thumbPath;
      }
    }
    const fin = await finishUpload(org, contractId, { ...meta, path: prep.path, thumbPath });
    return fin.error || !fin.id ? { error: fin.error ?? "No se pudo guardar el archivo." } : { id: fin.id };
  } catch {
    return { error: "No se pudo subir el archivo." };
  }
}
