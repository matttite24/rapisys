"use client";

import { createContext, useContext, useEffect } from "react";

// Setter de la celda superior de la columna de opciones; lo provee el shell.
export const PanelTopContext = createContext<(node: React.ReactNode) => void>(() => {});

// Reemplaza el selector de organización de esa celda mientras la página está montada.
export function PanelTop({ children }: { children: React.ReactNode }) {
  const setTop = useContext(PanelTopContext);
  useEffect(() => {
    setTop(children);
    return () => setTop(null);
  }, [children, setTop]);
  return null;
}

// El proceso abierto en la columna de opciones: `head` va en la fila del encabezado y `body` (la tarjeta) debajo de ella.
// `tail` va a la derecha de las pestañas del proceso (estado y plazo).
// `icon` es el ícono del tipo de proceso: ocupa las dos filas del encabezado, a la izquierda.
export type PanelCardParts = { head: React.ReactNode; body: React.ReactNode; tail?: React.ReactNode; icon?: React.ReactNode };

// Setter de esas dos partes; lo provee el shell.
export const PanelCardContext = createContext<(parts: PanelCardParts | null) => void>(() => {});

// Muestra el proceso en la columna de opciones mientras la página está montada.
export function PanelCard({ head, body, tail, icon }: PanelCardParts) {
  const setCard = useContext(PanelCardContext);
  useEffect(() => {
    setCard({ head, body, tail, icon });
    return () => setCard(null);
  }, [head, body, tail, icon, setCard]);
  return null;
}
