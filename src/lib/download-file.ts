// Descarga un archivo que el servidor arma al momento (un Excel, por ejemplo) y avisa cómo va. Con un enlace `<a download>` el
// navegador no muestra nada mientras el servidor trabaja y la pantalla parece colgada; aquí se pide el archivo con fetch y, mientras
// tanto, `DownloadOverlay` muestra el modal «Generando…» (con opción de cancelar). Al final, el resultado o el error (en vez de
// guardar un archivo vacío o de error).

export type ActiveDownload = { id: number; label: "Excel" | "PDF" | "archivo"; cancel: () => void };

let active: ActiveDownload[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const publish = (next: ActiveDownload[]) => {
  active = next;
  listeners.forEach((l) => l());
};

export const downloads = {
  subscribe(cb: () => void) {
    listeners.add(cb);
    return () => void listeners.delete(cb);
  },
  snapshot: () => active,
};

const labelOf = (name: string): ActiveDownload["label"] => (/\.pdf$/i.test(name) ? "PDF" : /\.xlsx$/i.test(name) ? "Excel" : "archivo");

export async function downloadFile(url: string, fallbackName = "descarga"): Promise<void> {
  const abort = new AbortController();
  const id = ++nextId;
  publish([...active, { id, label: labelOf(fallbackName), cancel: () => abort.abort() }]);
  try {
    const res = await fetch(url, { credentials: "same-origin", signal: abort.signal });
    if (!res.ok) {
      const text = (await res.text().catch(() => "")).trim();
      throw new Error(res.status === 401 ? "Tu sesión venció. Vuelve a iniciar sesión." : text && text.length < 200 ? text : "No se pudo preparar el archivo.");
    }
    const blob = await res.blob();
    // Nombre que propone el servidor (Content-Disposition); si no llega, el de respaldo.
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const name = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? fallbackName;
    const href = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    // El navegador necesita un momento para empezar a guardar antes de soltar el archivo de memoria.
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
  } catch (e) {
    if (abort.signal.aborted) throw new Error("Descarga cancelada.");
    throw e;
  } finally {
    publish(active.filter((d) => d.id !== id));
  }
}
