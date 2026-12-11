import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { FILES_BUCKET } from "@/lib/files";

type Db = Awaited<ReturnType<typeof createClient>>;

// URLs firmadas estables. Supabase firma cada URL con la hora en que se pidió, así que una URL nueva en cada visita hace que el
// navegador descargue otra vez la misma imagen. Aquí se reutiliza la misma URL mientras le quede vida suficiente, y con el
// Cache-Control largo de lo subido (FILE_CACHE) la miniatura o la foto sale de la caché del navegador.
//
// Seguridad: solo se firman rutas que quien llama ya leyó de filas protegidas por RLS (contract_files de su organización),
// y la ruta incluye el id de la organización, así que reutilizar la URL de una ruta no da acceso a nada que no pudiera ver.
const cache = new Map<string, { url: string; until: number }>();
const MAX_ENTRIES = 5000;

export async function signedUrls(db: Db, paths: string[], ttlSeconds = 6 * 3600): Promise<Map<string, string>> {
  const now = Date.now();
  // Se reutiliza si le queda al menos un tercio de su vida (así nunca vence mientras la página está abierta).
  const minLeft = (ttlSeconds * 1000) / 3;
  const out = new Map<string, string>();
  const missing: string[] = [];
  for (const path of new Set(paths)) {
    const hit = cache.get(`${ttlSeconds}:${path}`);
    if (hit && hit.until - now > minLeft) out.set(path, hit.url);
    else missing.push(path);
  }
  if (missing.length) {
    const { data } = await db.storage.from(FILES_BUCKET).createSignedUrls(missing, ttlSeconds);
    if (cache.size > MAX_ENTRIES) {
      for (const [k, v] of cache) if (v.until - now <= minLeft) cache.delete(k);
      if (cache.size > MAX_ENTRIES) cache.clear();
    }
    for (const s of data ?? []) {
      if (!s.path || !s.signedUrl) continue;
      cache.set(`${ttlSeconds}:${s.path}`, { url: s.signedUrl, until: now + ttlSeconds * 1000 });
      out.set(s.path, s.signedUrl);
    }
  }
  return out;
}
