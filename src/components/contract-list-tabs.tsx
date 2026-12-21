"use client";

import { CELL_ROW } from "@/components/cell-header";
import { matchesSearch } from "@/lib/search";
import { TabCount } from "@/components/count-tabs";
import { FolderTabs } from "@/components/folder-tabs";
import { useState, useSyncExternalStore } from "react";
import { ArrowDown01Icon, ArrowUp01Icon, Cancel01Icon, Layers01Icon, StarIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { SearchInput } from "@/components/search-input";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { ListView } from "@/components/contract-lists-model";
import { useFavoriteLists, useHiddenLists } from "@/components/use-hidden-lists";
import { useLastList, useListOrder } from "@/components/use-list-prefs";

// Botón inicial de la fila: abre un cajón con todas las listas y un buscador (sirve con muchas).
export function AllLists({
  lists,
  counts,
  activeId,
  onSelect,
  hidden,
  onShowAll,
  onMove,
  favorites,
  onFavorite,
}: {
  lists: ListView[];
  counts: Record<string, number>;
  activeId: string | null;
  onSelect: (id: string) => void;
  // Las que se quitaron de la barra: siguen aquí, con una marca, y al elegirlas vuelven a la barra.
  hidden?: ReadonlySet<string>;
  onShowAll?: () => void;
  // Si se da, el cajón deja ordenar las listas (las flechas de cada una); el orden se aplica también a la barra.
  onMove?: (id: string, target: string) => void;
  favorites?: ReadonlySet<string>;
  onFavorite?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sorting, setSorting] = useState(false);
  const shown = lists.filter((l) => matchesSearch([l.name, l.unitNumber, l.brand, l.model, l.serial, l.identifier], q));

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setQ("");
          setSorting(false);
        }
      }}
    >
      <button
        type="button"
        aria-label={`Ver todas las listas (${lists.length})`}
        title="Todas las listas"
        onClick={() => setOpen(true)}
        className="mr-2 mb-px flex h-full shrink-0 items-center px-2 text-muted-foreground transition-colors hover:text-foreground"
      >
        <HugeiconsIcon icon={Layers01Icon} className="size-5" />
      </button>
      <SheetContent side="left" showCloseButton={false} className="gap-0 bg-background data-[side=left]:w-full data-[side=left]:sm:max-w-md">
        <SheetHeader className={cn(CELL_ROW, "flex-row justify-between gap-3 px-4 pr-4 shadow-bar")}>
          <SheetTitle className="caps-md min-w-0 truncate font-medium">Listas del proceso</SheetTitle>
          <SheetDescription className="sr-only">
            {lists.length} {lists.length === 1 ? "lista" : "listas"}. Elige una para abrirla.
          </SheetDescription>
          {onMove && lists.length > 1 && (
            <Button type="button" variant={sorting ? "secondary" : "ghost"} size="sm" aria-pressed={sorting} onClick={() => setSorting((v) => !v)} className="ml-auto">
              {sorting ? "Listo" : "Ordenar"}
            </Button>
          )}
          <SheetClose render={<Button variant="ghost" size="icon" aria-label="Cerrar listas" />}>
            <HugeiconsIcon icon={Cancel01Icon} className="size-5" />
          </SheetClose>
        </SheetHeader>
        <div className="flex h-12 border-b">
          <SearchInput
            label="Buscar lista"
            placeholder="Buscar por nombre, marca, modelo o serie"
            value={q}
            onChange={setQ}
            autoFocus
          />
        </div>
        <ul aria-label="Listas" className="min-h-0 flex-1 divide-y overflow-y-auto">
          {shown.length === 0 && <li className="p-4 text-sm text-muted-foreground">Ninguna lista coincide.</li>}
          {shown.map((l) => {
            const pos = lists.findIndex((x) => x.id === l.id);
            const active = l.id === activeId;
            const off = !active && hidden?.has(l.id);
            const detail = [l.brand, l.model, l.serial].filter(Boolean).join(" · ");
            return (
              <li key={l.id} className="flex items-stretch">
                <button
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => {
                    onSelect(l.id);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex min-h-14 w-full min-w-0 items-start gap-3 border-l-2 px-4 py-3 text-left transition-colors hover:bg-accent",
                    active ? "border-l-brand bg-foreground/[0.06]" : "border-l-transparent",
                  )}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={cn("break-words", active && "font-semibold", off && "text-muted-foreground")}>{l.name}</span>
                    {detail && <span className="truncate font-mono text-xs text-muted-foreground">{detail}</span>}
                    {off && <span className="text-xs text-muted-foreground">Fuera de la barra · al abrirla vuelve</span>}
                  </span>
                  <TabCount n={counts[l.id] ?? 0} active={active} />
                </button>
                {onFavorite && !(sorting && onMove && !q.trim()) && (
                  <button
                    type="button"
                    aria-pressed={!!favorites?.has(l.id)}
                    aria-label={favorites?.has(l.id) ? `Quitar «${l.name}» de favoritas` : `Marcar «${l.name}» como favorita`}
                    title={favorites?.has(l.id) ? "Quitar de favoritas" : "Favorita: siempre en primer lugar"}
                    onClick={() => onFavorite(l.id)}
                    className={cn("flex w-11 shrink-0 items-center justify-center hover:bg-accent", favorites?.has(l.id) ? "text-amber-500" : "text-muted-foreground")}
                  >
                    <HugeiconsIcon icon={StarIcon} className={cn("size-4", favorites?.has(l.id) && "[&_path]:fill-current")} aria-hidden />
                  </button>
                )}
                {sorting && onMove && !q.trim() && (
                  <span className="flex shrink-0 items-center gap-0.5 border-l px-1">
                    <Button type="button" variant="ghost" size="icon" aria-label={`Subir «${l.name}»`} disabled={pos <= 0} onClick={() => onMove(l.id, lists[pos - 1].id)}>
                      <HugeiconsIcon icon={ArrowUp01Icon} className="size-4" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" aria-label={`Bajar «${l.name}»`} disabled={pos >= lists.length - 1} onClick={() => onMove(l.id, lists[pos + 1].id)}>
                      <HugeiconsIcon icon={ArrowDown01Icon} className="size-4" />
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {onShowAll && hidden && hidden.size > 0 && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-t px-4 py-2 text-sm text-muted-foreground">
            <span>{hidden.size} fuera de la barra</span>
            <Button type="button" variant="ghost" size="sm" onClick={onShowAll}>
              Mostrar todas en la barra
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

const noop = () => () => {};

// Pestañas: una por lista, con su cantidad de líneas. Cada una se puede quitar de la barra (la x): con muchas listas las últimas
// quedarían siempre fuera de la vista. Todas siguen en «Todas las listas»; elegir una de ahí la devuelve a la barra.
export function ListTabs({
  scope,
  lists,
  counts,
  activeId,
  onSelect,
  trailing,
  section,
}: {
  // Identifica el proceso para recordar qué listas se quitaron de la barra y en qué orden van.
  scope: string;
  // Sección donde está la barra («listas», «abastecimiento»): cada una recuerda su última lista abierta.
  section?: string;
  lists: ListView[];
  counts: Record<string, number>;
  activeId: string | null;
  onSelect: (id: string) => void;
  trailing?: React.ReactNode;
}) {
  const { hidden, hide, show, showAll } = useHiddenLists(scope);
  const { favorites, toggleFavorite } = useFavoriteLists(scope);
  // El orden que la persona les dio (se recuerda en este navegador); las favoritas primero y las nuevas al final.
  const { ordered, move } = useListOrder(scope, lists, favorites);
  // Lo quitado y el orden viven en el navegador: el servidor no los conoce. Hasta hidratar solo se pinta la pestaña abierta, para
  // no mostrar un instante las listas quitadas y el orden de siempre.
  const ready = useSyncExternalStore(noop, () => true, () => false);
  const visible = ordered.filter((l) => !hidden.has(l.id));
  const current = lists.some((l) => l.id === activeId) ? activeId : ((visible[0] ?? ordered[0])?.id ?? null);
  // Al entrar a la sección se abre la última lista que se tuvo abierta aquí (o la primera de la barra, si la que llega se quitó).
  // Una lista pedida en la dirección (un enlace) se abre aunque estuviera quitada, y vuelve a la barra.
  const remember = useLastList(scope, section, current, visible.map((l) => l.id), onSelect, ready, show);
  const choose = (id: string) => {
    remember(id);
    onSelect(id);
  };
  // Una lista quitada no se pinta nunca: solo vuelve cuando la persona la abre (desde «Todas las listas» o con un enlace).
  // (Si todas quedaron quitadas, por ejemplo al borrarse la única visible, se pinta la abierta para que la fila no quede vacía.)
  const bar = ready && visible.length > 0 ? visible : ordered.filter((l) => l.id === current);

  function pick(id: string) {
    show(id);
    choose(id);
  }

  function close(id: string) {
    if (bar.length <= 1) return;
    if (id === current) {
      const i = bar.findIndex((l) => l.id === id);
      const next = bar[i + 1] ?? bar[i - 1];
      if (next) choose(next.id);
    }
    hide(id);
  }

  return (
    <FolderTabs
      label="Listas del proceso"
      tabs={bar.map((l) => ({ key: l.id, label: l.name, count: counts[l.id] ?? 0 }))}
      activeKey={current}
      onSelect={pick}
      onClose={bar.length > 1 ? close : undefined}
      onReorder={bar.length > 1 ? move : undefined}
      favorites={favorites}
      onFavorite={toggleFavorite}
      leading={<AllLists lists={ordered} counts={counts} activeId={current} onSelect={pick} hidden={hidden} onShowAll={showAll} onMove={move} favorites={favorites} onFavorite={toggleFavorite} />}
      trailing={trailing}
    />
  );
}
