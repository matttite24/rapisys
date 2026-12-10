"use client";

import { useContext, useSyncExternalStore } from "react";
import { SearchList01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { OpenSearchContext } from "@/components/command-palette";
import { Kbd } from "@/components/ui/kbd";
import { useModKey } from "@/components/page-shortcuts";

// El saludo depende de la hora del navegador (el servidor no sabe la zona horaria de la persona). En el servidor y al hidratar
// es neutro; ya montado, pasa al de la hora.
const noop = () => () => {};
const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
};

// Pantalla de bienvenida: el saludo arriba y, debajo, la búsqueda global (abre la misma de Ctrl/⌘ + K).
export function HomeWelcome({ name }: { name: string }) {
  const open = useContext(OpenSearchContext);
  const mod = useModKey();
  const hello = useSyncExternalStore(noop, greeting, () => "Hola");
  return (
    <div className="flex flex-col items-center gap-6 px-4 pb-10 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">
        {hello}
        {name ? `, ${name}` : ""}
      </h1>
      <button
        type="button"
        onClick={open}
        aria-label="Abrir la búsqueda global"
        className="flex h-14 w-full max-w-xl items-center gap-3 rounded-2xl border bg-surface-strong px-5 text-left text-muted-foreground shadow-sm transition-colors outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <HugeiconsIcon icon={SearchList01Icon} aria-hidden className="size-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-base">Buscar procesos, items, activos, clientes…</span>
        <Kbd soft className="max-sm:hidden">{mod} K</Kbd>
      </button>
    </div>
  );
}
