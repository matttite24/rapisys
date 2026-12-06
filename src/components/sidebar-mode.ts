"use client";

import { createContext, useContext } from "react";

// Lo que la barra lateral le dice a los controles que aloja (la cuenta): null fuera de ella; si no, si está desplegada o plegada.
export const SidebarModeContext = createContext<{ expanded: boolean } | null>(null);
export const useSidebarMode = () => useContext(SidebarModeContext);
