import { finishUpload, prepareUpload } from "@/lib/file-actions";
import { FILE_CACHE, FILES_BUCKET } from "@/lib/files";
import { makeThumbnail } from "@/lib/thumbnail";
import { shrinkIfPhoto } from "@/lib/image-compress";

// Sube un archivo a una compra del proceso (directo a Storage con URL firmada) y devuelve el id del archivo.
export async function uploadPurchaseFile(org: string, contractId: string, purchaseId: string, original: File): Promise<{ id?: string; error?: string }> {
  // Una foto de celular (5–10 MB) se achica antes de subir: carga más rápido y abre al instante.
  const f = await shrinkIfPhoto(original);
  const meta = { name: f.name, size: f.size, type: f.type, source: "purchase" as const, sourceId: purchaseId };
  try {
    const prep = await prepareUpload(org, contractId, meta);
    if (prep.error || !prep.path || !prep.token) return { error: prep.error ?? "No se pudo preparar la subida." };
    // El cliente de Supabase del navegador solo hace falta al subir: se carga entonces, no con la pantalla.
    const supabase = (await import("@/lib/supabase/client")).createClient();
    const { error } = await supabase.storage.from(FILES_BUCKET).uploadToSignedUrl(prep.path, prep.token, f, { contentType: prep.mime, cacheControl: FILE_CACHE });
    if (error) return { error: "No se pudo subir el archivo. Revisa tu conexión." };
    let thumbPath: string | undefined;
    if (prep.thumbPath && prep.thumbToken) {
      const blob = await makeThumbnail(f);
      if (blob) {
        const up = await supabase.storage.from(FILES_BUCKET).uploadToSignedUrl(prep.thumbPath, prep.thumbToken, blob, { contentType: "image/webp", cacheControl: FILE_CACHE });
        if (!up.error) thumbPath = prep.thumbPath;
      }
    }
    const fin = await finishUpload(org, contractId, { ...meta, path: prep.path, thumbPath });
    return fin.error || !fin.id ? { error: fin.error ?? "No se pudo guardar el archivo." } : { id: fin.id };
  } catch {
    return { error: "No se pudo subir el archivo." };
  }
}
