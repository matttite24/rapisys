"use client";

import { useState } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { SearchInput } from "@/components/search-input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// Búsqueda que ocupa un botón mientras no se usa. Al tocarlo se abre el campo en la misma fila, con el cursor dentro; se
// vuelve a plegar al salir del campo vacío o con Esc. Con una búsqueda activa (`q`) el campo se queda visible.
export function InlineSearch({
  q,
  onSearch,
  label,
  placeholder,
}: {
  q: string;
  onSearch: (q: string) => void;
  label: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(q);
  const showing = open || q !== "";

  if (!showing) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={() => {
                setText("");
                setOpen(true);
              }}
              aria-label={label}
              className="grid size-8 shrink-0 place-items-center rounded-lg border bg-background text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            />
          }
        >
          <HugeiconsIcon icon={Search01Icon} className="size-4" />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div
      className="w-72 shrink-0 max-sm:w-52 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-left-2 motion-safe:duration-150"
      // Al salir del campo vacío se pliega de nuevo a su botón.
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !text.trim()) setOpen(false);
      }}
    >
      <SearchInput
        variant="field"
        label={label}
        placeholder={placeholder}
        defaultValue={q}
        autoFocus
        onChange={setText}
        onSearch={onSearch}
        className="flex-none"
        inputClassName="h-8 rounded-lg text-sm"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !text) {
            e.preventDefault();
            setOpen(false);
          }
        }}
      />
    </div>
  );
}
