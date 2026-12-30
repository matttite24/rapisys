// Procesos anteriores al sistema (ver supabase/migrations/20261229100000_legacy_processes.sql).
export type LegacyProcess = { id: string; name: string };
export const LEGACY_NAME_MAX = 200;

// Nombres pegados o leídos de un archivo: uno por línea, sin vacíos ni repetidos (sin distinguir mayúsculas) y sin los que ya están.
export function legacyNames(text: string, existing: string[] = []): string[] {
  const seen = new Set(existing.map((n) => n.toLocaleLowerCase("es")));
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const name = line.replace(/\s+/g, " ").trim().slice(0, LEGACY_NAME_MAX).trim();
    const key = name.toLocaleLowerCase("es");
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}
