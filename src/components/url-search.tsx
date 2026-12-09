"use client";

import { useContext } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { HeaderSearchSlotContext } from "@/components/header-action";
import { useNavRun } from "@/components/filter-pending";
import { HeaderSearchContext, SearchInput } from "@/components/search-input";
import { cn } from "@/lib/utils";

// Búsqueda de una pantalla de listado: va en el centro del encabezado, entre el título y las acciones. Sin encabezado donde
// colgarla (fuera del shell) queda en su fila fija de siempre.
export function SearchBar({ children, className, inline }: { children: React.ReactNode; className?: string; inline?: boolean }) {
  const slot = useContext(HeaderSearchSlotContext);
  // `inline`: la pantalla pide su fila de siempre, a todo el ancho, aunque haya encabezado.
  if (inline || slot === undefined) {
    return <div className={cn("sticky top-0 z-20 flex h-12 shrink-0 items-stretch border-b bg-popover", className)}>{children}</div>;
  }
  return slot ? createPortal(<HeaderSearchContext.Provider value>{children}</HeaderSearchContext.Provider>, slot) : null;
}

// Búsqueda de un listado: escribe en la dirección de la página (`?q=`, con pausa corta al escribir) y vuelve a la página 1,
// conservando los demás filtros. La página lee `q` y filtra en el servidor.
export function UrlSearch({ q, label, placeholder }: { q: string; label: string; placeholder: string }) {
  const router = useRouter();
  const path = usePathname();
  const run = useNavRun();
  return (
    <SearchInput
      label={label}
      placeholder={placeholder}
      defaultValue={q}
      onSearch={(t) => {
        const next = new URLSearchParams(window.location.search);
        if (t) next.set("q", t);
        else next.delete("q");
        next.delete("page");
        run(() => router.replace(`${path}?${next}`, { scroll: false }));
      }}
    />
  );
}
