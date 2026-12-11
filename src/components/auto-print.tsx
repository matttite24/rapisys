"use client";

import { useEffect, useRef } from "react";

// Abre el diálogo de impresión del navegador (desde ahí se imprime o se guarda como PDF) apenas el documento está listo:
// espera a que carguen las fuentes, para que la hoja no salga con la tipografía de reemplazo. Una sola vez por visita.
export function AutoPrint({ enabled }: { enabled: boolean }) {
  const fired = useRef(false);
  useEffect(() => {
    if (!enabled || fired.current) return;
    let alive = true;
    const go = () => {
      if (!alive || fired.current) return;
      fired.current = true;
      window.print();
    };
    const fallback = window.setTimeout(go, 1500);
    void document.fonts?.ready.then(() => window.setTimeout(go, 200));
    return () => {
      alive = false;
      window.clearTimeout(fallback);
    };
  }, [enabled]);
  return null;
}
