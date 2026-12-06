"use client";

// Último recurso: reemplaza al layout raíz, así que no dispone de estilos ni de tema. Se mantiene mínimo.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="es">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", display: "grid", minHeight: "100svh", placeItems: "center" }}>
        <div style={{ textAlign: "center", padding: 24 }}>
          <h1 style={{ fontSize: 20, fontWeight: 600 }}>Algo salió mal</h1>
          <button
            type="button"
            onClick={() => retry()}
            style={{ marginTop: 12, padding: "8px 16px", borderRadius: 8, border: "1px solid #ccc", background: "transparent", cursor: "pointer", font: "inherit" }}
          >
            Reintentar
          </button>
        </div>
      </body>
    </html>
  );
}
