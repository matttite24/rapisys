// Descarga un archivo que el servidor arma al momento (un Excel, por ejemplo) y avisa cómo va. Con un enlace `<a download>` el
// navegador no muestra nada mientras el servidor trabaja y la pantalla parece colgada; aquí se pide el archivo con fetch, así la
// pantalla puede mostrar «Exportando…» y, al final, el resultado (o el error, en vez de guardar un archivo vacío o de error).
export async function downloadFile(url: string, fallbackName = "descarga"): Promise<void> {
  const res = await fetch(url, { credentials: "same-origin" });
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
}
