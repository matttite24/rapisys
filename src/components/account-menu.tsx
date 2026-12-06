"use client";

import { useTheme } from "next-themes";
import { HugeiconsIcon } from "@hugeicons/react";
import { ComputerIcon, Logout01Icon, Moon02Icon, Sun03Icon, Tick02Icon, UnfoldMoreIcon, UserIcon } from "@hugeicons/core-free-icons";
import { logout } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSidebarMode } from "@/components/sidebar-mode";
import { cn } from "@/lib/utils";

const THEMES = [
  { key: "light", label: "Claro", icon: Sun03Icon },
  { key: "dark", label: "Oscuro", icon: Moon02Icon },
  { key: "system", label: "Sistema", icon: ComputerIcon },
] as const;

// Cuenta de la persona. En la barra lateral es una sola fila (avatar y correo; solo el avatar si está plegada) cuyo menú
// reúne el tema y «Cerrar sesión». En el menú móvil sigue siendo un botón de ícono.
export function AccountMenu({ email }: { email?: string }) {
  const sidebar = useSidebarMode();
  const { theme, setTheme } = useTheme();

  // En la barra lateral la fila mide siempre lo mismo: plegada, la barra recorta el correo y queda el avatar.
  const trigger = sidebar ? (
    <button
      type="button"
      aria-label="Cuenta y tema"
      className={cn("flex w-full items-center gap-3 rounded-lg px-1 text-left text-sm transition-colors outline-none hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-foreground/[0.07]", sidebar.touch ? "h-14 text-base" : "h-10")}
    />
  ) : (
    <Button variant="ghost" size="icon" className="size-10" aria-label="Cuenta" />
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger}>
        {sidebar ? (
          <>
            <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full bg-foreground font-semibold text-background uppercase", sidebar.touch ? "size-10 text-base" : "size-7 text-xs")}>
              {email?.[0] ?? <HugeiconsIcon icon={UserIcon} className="size-4" />}
            </span>
            {/* El plegado se lee del atributo de la barra lateral (CSS), no del estado: esta parte llega por streaming y puede hidratarse
                después de que la barra ya cambió; con una clase calculada en JS el HTML del servidor no coincidiría. */}
            <span className="flex min-w-0 flex-1 items-center gap-3 transition-opacity duration-150 group-data-[collapsed=true]/sidebar:opacity-0">
              <span className="min-w-0 flex-1 truncate font-medium">{email ?? "Cuenta"}</span>
              <HugeiconsIcon icon={UnfoldMoreIcon} className="size-4 shrink-0 text-muted-foreground" />
            </span>
          </>
        ) : (
          <HugeiconsIcon icon={UserIcon} className="size-5" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" className="min-w-56">
        {email && <div className="truncate px-2 py-1.5 text-xs text-muted-foreground">{email}</div>}
        {sidebar && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Tema</DropdownMenuLabel>
              {THEMES.map((t) => (
                <DropdownMenuItem key={t.key} onClick={() => setTheme(t.key)}>
                  <HugeiconsIcon icon={t.icon} /> {t.label}
                  {theme === t.key && <HugeiconsIcon icon={Tick02Icon} className="ml-auto size-4" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onClick={() => logout()}>
          <HugeiconsIcon icon={Logout01Icon} /> Cerrar sesión
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
