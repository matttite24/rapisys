import { ThemeToggle } from "@/components/theme-toggle";

// Pantalla de entrada: un solo formulario al centro. Sus cuatro bordes se alargan hasta los límites de la pantalla y el
// formulario es la celda que forman al cruzarse (el mismo lenguaje de líneas finas del marco de la app). Alrededor, un
// plano discreto: puntos que se desvanecen hacia los bordes y rótulos en las esquinas.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative grid min-h-svh place-items-center overflow-hidden bg-background px-4 py-24">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 [background-image:radial-gradient(color-mix(in_oklch,var(--foreground)_24%,transparent)_1px,transparent_1.5px)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_70%_60%_at_center,black,transparent)]"
      />

      <p className="caps absolute top-5 left-6 text-muted-foreground">Rapisys</p>
      <div className="absolute top-3 right-3">
        <ThemeToggle variant="ghost" />
      </div>

      {children}

      <p className="caps absolute bottom-5 left-6 text-muted-foreground max-sm:hidden">Gestión de procesos de proceso</p>
    </main>
  );
}
