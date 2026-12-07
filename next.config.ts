import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Reutiliza secciones recién visitadas; las acciones invalidan sus rutas al guardar.
  experimental: {
    staleTimes: { dynamic: 60 },
    // La carga masiva sube Excel de hasta 4 MB a una acción del servidor.
    serverActions: { bodySizeLimit: "5mb" },
  },
  cacheComponents: true,
  partialPrefetching: true,
  // Las listas de activos y proveedores son vistas de la bodega: estas direcciones solo llevan allí (conservan ?q y ?page).
  async redirects() {
    return [
      { source: "/:org/bodega/activos", destination: "/:org/bodega?vista=activos", permanent: false },
      { source: "/:org/bodega/proveedores", destination: "/:org/bodega?vista=proveedores", permanent: false },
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
