"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect } from "react";
import { createPortal } from "react-dom";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Button, buttonVariants } from "@/components/ui/button";
import { PageNewActionContext } from "@/components/page-shortcuts";
import { useMobileAction } from "@/components/mobile-bar";
import { cn } from "@/lib/utils";

// Espacio central del encabezado, entre el título y las acciones, donde las pantallas de listado colocan su buscador. Sin
// `undefined` (fuera del shell) el buscador se queda en su fila de siempre; `null` es «el encabezado aún no se montó».
export const HeaderSearchSlotContext = createContext<HTMLElement | null | undefined>(undefined);

// Elemento del encabezado donde las páginas colocan su acción principal.
export const HeaderSlotContext = createContext<HTMLElement | null>(null);

type Props = {
  icon: IconSvgElement;
  label: string;
  href?: string;
  onClick?: () => void;
  // Botón presente pero aún sin función: se ve inactivo y explica por qué.
  disabled?: boolean;
  title?: string;
  // Acción secundaria junto a la principal: sin atajo Alt + N y con estilo neutro.
  secondary?: boolean;
  // El enlace descarga un archivo (no navega dentro de la app).
  download?: boolean;
  // Una acción principal responde por defecto a Alt + N. Con `false` no (la pantalla tiene su propio atajo, como Ctrl + P al imprimir).
  newShortcut?: boolean;
};

// Uso desde cualquier página: <HeaderAction icon={Add01Icon} label="Nuevo" href="…" />
// Se muestra en el encabezado de la sección como una celda al borde derecho: alto
// completo, pegada a la línea (anula el padding del encabezado). En móvil queda
// como un cuadrado con solo el ícono; el texto sigue disponible para lectores de pantalla.
export function HeaderAction({ icon, label, href, onClick, disabled, title, secondary, download, newShortcut = true }: Props) {
  const slot = useContext(HeaderSlotContext);
  const router = useRouter();
  const registerNew = useContext(PageNewActionContext);
  const usable = !disabled && !secondary && newShortcut && (Boolean(href) || Boolean(onClick));
  // En móvil la acción va en la barra de contexto de abajo: la principal con texto y las demás en «⋯».
  useMobileAction({ label, icon, href, onClick, disabled, title, download, inline: !secondary, primary: !secondary });

  // Atajo general para crear: Alt + N (y Ctrl/⌘ + N donde el navegador lo deje pasar; Chrome, Safari y Firefox lo
  // reservan para "nueva ventana", así que Alt + N es el que siempre funciona).
  useEffect(() => {
    if (!usable) return;
    registerNew(label);
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyN" || e.shiftKey) return;
      const combo = e.altKey ? !e.ctrlKey && !e.metaKey : e.ctrlKey || e.metaKey;
      if (!combo) return;
      e.preventDefault();
      if (href) router.push(href);
      else onClick?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      registerNew(null);
    };
  }, [usable, label, href, onClick, router, registerNew]);

  if (!slot) return null;

  const className = cn(
    buttonVariants({ variant: secondary ? "ghost" : "brand" }),
    "h-8 min-h-8 shrink-0 gap-2 px-4 max-md:hidden",
    // Las secundarias van a la izquierda y la principal al borde derecho, sin importar en qué orden se monten.
    secondary ? "order-first" : "order-last",
  );
  const content = (
    <>
      <HugeiconsIcon icon={icon} className="size-5" />
      <span>{label}</span>
    </>
  );

  return createPortal(
    href && !disabled && download ? (
      <a href={href} download data-slot="button" className={className} title={title}>
        {content}
      </a>
    ) : href && !disabled ? (
      <Link href={href} data-slot="button" className={className}>
        {content}
      </Link>
    ) : (
      <Button variant={secondary ? "ghost" : "brand"} className={className} onClick={onClick} disabled={disabled} title={title}>
        {content}
      </Button>
    ),
    slot,
  );
}

// Contenido libre en el encabezado de la sección (p. ej. cliente y estado del proceso).
export function HeaderSlot({ children }: { children: React.ReactNode }) {
  const slot = useContext(HeaderSlotContext);
  return slot ? createPortal(children, slot) : null;
}

// Setter del título del encabezado; lo provee el shell.
export const HeaderTitleContext = createContext<React.Dispatch<React.SetStateAction<React.ReactNode>>>(() => {});

// Reemplaza el título del módulo en el encabezado mientras la página está montada.
export function HeaderTitle({ children }: { children: React.ReactNode }) {
  const setTitle = useContext(HeaderTitleContext);
  useEffect(() => {
    setTitle(children);
    // Solo borra el título si sigue siendo el suyo: si otra pantalla ya puso el suyo, no lo pisa con «nada» (dejaba el skeleton).
    return () => setTitle((cur) => (cur === children ? null : cur));
  }, [children, setTitle]);
  return null;
}

// Última miga del encabezado cuando la pantalla sabe cómo se llama lo que muestra (p. ej. el código de una entrega, ENT-001).
// Sin ella, las migas usan el nombre genérico de la pantalla ("Entrega").
export const HeaderCrumbContext = createContext<React.Dispatch<React.SetStateAction<React.ReactNode>>>(() => {});

export function HeaderCrumb({ children }: { children: React.ReactNode }) {
  const setCrumb = useContext(HeaderCrumbContext);
  useEffect(() => {
    setCrumb(children);
    return () => setCrumb((cur) => (cur === children ? null : cur));
  }, [children, setCrumb]);
  return null;
}
