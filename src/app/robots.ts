import type { MetadataRoute } from "next";

// Aplicación privada: ningún buscador debe rastrearla.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
