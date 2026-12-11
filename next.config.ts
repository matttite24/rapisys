import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Reutiliza secciones recién visitadas; las acciones invalidan sus rutas al guardar.
  experimental: {
    staleTimes: { dynamic: 60 },
    // La carga masiva sube Excel de hasta 4 MB a una acción del servidor.
    serverActions: { bodySizeLimit: "5mb" },
  },
  cacheComponents: true,
  // pdfmake (y pdfkit, que va dentro) se cargan con require de Node, sin empaquetar: leen sus fuentes de disco.
  serverExternalPackages: ["pdfmake"],
  // La fuente Roboto del PDF se lee de node_modules al generar el archivo: se incluye en el paquete de la ruta.
  outputFileTracingIncludes: {
    "/[org]/contratos/[id]/reportes/[report]/pdf": ["./node_modules/pdfmake/fonts/Roboto/*.ttf"],
    "/[org]/bancos/[id]/pdf": ["./node_modules/pdfmake/fonts/Roboto/*.ttf"],
  },
  partialPrefetching: true,
  // Las listas de activos y proveedores son vistas de la bodega: estas direcciones solo llevan allí (conservan ?q y ?page).
  async redirects() {
    return [
      { source: "/:org/bodega/activos", destination: "/:org/bodega?vista=activos", permanent: false },
      // Proveedores ahora es su propio módulo.
      { source: "/:org/bodega/proveedores/:path*", destination: "/:org/proveedores/:path*", permanent: false },
      { source: "/:org/bodega", has: [{ type: "query", key: "vista", value: "proveedores" }], destination: "/:org/proveedores", permanent: false },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
