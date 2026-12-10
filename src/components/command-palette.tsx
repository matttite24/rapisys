"use client";

import { createContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  BriefcaseBusinessIcon,
  Car01Icon,
  ContractsIcon,
  Package01Icon,
  Search01Icon,
  UserCheck01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { modules } from "@/components/nav-config";
import { globalSearch, type SearchHit, type SearchKind } from "@/lib/global-search-actions";
import { useDebouncedSearch } from "@/lib/use-debounced-search";
import { cn } from "@/lib/utils";

const KIND: Record<SearchKind, { label: string; icon: IconSvgElement }> = {
  process: { label: "Procesos", icon: ContractsIcon },
  item: { label: "Items", icon: Package01Icon },
  asset: { label: "Activos", icon: Car01Icon },
  supplier: { label: "Proveedores", icon: BriefcaseBusinessIcon },
  client: { label: "Clientes", icon: UserGroupIcon },
  manager: { label: "Responsables", icon: UserCheck01Icon },
};
const ORDER: SearchKind[] = ["process", "item", "asset", "supplier", "client", "manager"];

// Filtro de la búsqueda: todo, un tipo de registro o solo las pantallas del menú.
type Scope = "all" | "pages" | SearchKind;
const SCOPES: { key: Scope; label: string }[] = [
  { key: "all", label: "Todo" },
  { key: "process", label: "Procesos" },
  { key: "item", label: "Items" },
  { key: "asset", label: "Activos" },
  { key: "supplier", label: "Proveedores" },
  { key: "client", label: "Clientes" },
  { key: "manager", label: "Responsables" },
  { key: "pages", label: "Pantallas" },
];
// Escribir una letra y un espacio al empezar (`p laboratorio`) elige el filtro sin tocar el ratón.
const PREFIX: Record<string, Scope> = { p: "process", i: "item", a: "asset", v: "supplier", c: "client", r: "manager" };

// Abre la búsqueda global desde cualquier pantalla (la de bienvenida tiene su propio campo grande).
export const OpenSearchContext = createContext<() => void>(() => {});

type Row = { key: string; group: string; title: string; subtitle: string; href: string; icon: IconSvgElement };

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Búsqueda global, Ctrl/⌘ + K: pantallas del menú y registros (procesos, items, activos, proveedores, clientes y responsables).
// Flechas para moverse, Enter para abrir, Esc para cerrar.
export function CommandPalette({ org, open, onOpenChange }: { org: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const [scope, setScope] = useState<Scope>("all");
  // La consulta lee el filtro de aquí: así un cambio de filtro y la búsqueda que lo sigue usan el mismo valor.
  const scopeRef = useRef<Scope>("all");
  const { results, loading, error, run, clear } = useDebouncedSearch((text: string) =>
    globalSearch(org, text, scopeRef.current === "all" || scopeRef.current === "pages" ? undefined : scopeRef.current),
  );

  // Atajo global: Ctrl/⌘ + K abre y cierra.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyK" || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      onOpenChange(!open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const pages = useMemo<Row[]>(
    () =>
      modules.flatMap((m) =>
        m.groups.flatMap((g) =>
          g.items.map((i) => ({
            key: `page:${m.href}:${i.href}`,
            group: "Ir a",
            title: i.title === m.title ? m.title : `${m.title} · ${i.title}`,
            subtitle: "",
            href: `/${org}${i.href}`,
            icon: i.icon ?? m.icon,
          })),
        ),
      ),
    [org],
  );

  const term = q.trim();
  const searching = term.length >= 2;
  const records = scope !== "pages";
  const rows = useMemo<Row[]>(() => {
    const matchPages = scope === "all" || scope === "pages" ? (searching ? pages.filter((p) => fold(p.title).includes(fold(term))) : pages) : [];
    const hits: Row[] = [];
    if (searching && records && results) {
      for (const kind of ORDER) {
        for (const h of results.filter((r: SearchHit) => r.kind === kind)) {
          hits.push({ key: `${kind}:${h.id}`, group: KIND[kind].label, title: h.title, subtitle: h.subtitle, href: h.href, icon: KIND[kind].icon });
        }
      }
    }
    return [...hits, ...matchPages];
  }, [pages, results, searching, term, scope, records]);

  function reset() {
    setQ("");
    setActive(0);
    setScope("all");
    scopeRef.current = "all";
    clear();
  }

  function search(text: string, next: Scope) {
    setQ(text);
    setActive(0);
    if (text.trim().length < 2 || next === "pages") clear();
    else run(text);
  }

  function changeScope(next: Scope) {
    scopeRef.current = next;
    setScope(next);
    search(q, next);
  }

  function go(row: Row) {
    onOpenChange(false);
    reset();
    router.push(row.href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Tab") {
      // Tab y Mayús + Tab recorren los filtros sin salir del campo.
      e.preventDefault();
      const i = SCOPES.findIndex((x) => x.key === scope);
      changeScope(SCOPES[(i + (e.shiftKey ? -1 : 1) + SCOPES.length) % SCOPES.length].key);
    } else if (e.key === "Backspace" && q === "" && scope !== "all") {
      changeScope("all");
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!rows.length) return;
      const next = (active + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      setActive(next);
      listRef.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && rows[active]) {
      e.preventDefault();
      go(rows[active]);
    }
  }

  // Agrupa respetando el orden de las filas.
  const groups: { name: string; start: number; rows: Row[] }[] = [];
  rows.forEach((r, i) => {
    const last = groups[groups.length - 1];
    if (last && last.name === r.group) last.rows.push(r);
    else groups.push({ name: r.group, start: i, rows: [r] });
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent showCloseButton={false} className="top-[16%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">Búsqueda global</DialogTitle>
        <DialogDescription className="sr-only">Busca procesos, items, activos, proveedores, clientes y pantallas.</DialogDescription>
        <div className="flex h-12 items-center gap-3 border-b px-4">
          <HugeiconsIcon icon={Search01Icon} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <input
            id="command-input"
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="command-results"
            aria-label="Buscar"
            value={q}
            placeholder="Buscar procesos, items, activos, clientes…"
            onChange={(e) => {
              let text = e.target.value;
              let next = scope;
              const prefix = scope === "all" ? /^([piavcr])\s+(.*)$/i.exec(text) : null;
              if (prefix) {
                next = PREFIX[prefix[1].toLowerCase()];
                text = prefix[2];
                scopeRef.current = next;
                setScope(next);
              }
              search(text, next);
            }}
            onKeyDown={onKeyDown}
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <Kbd className="max-sm:hidden">Tab</Kbd>
          <Kbd>Esc</Kbd>
        </div>
        <div role="tablist" aria-label="Filtrar la búsqueda" className="flex items-center gap-1 overflow-x-auto border-b px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {SCOPES.map((x) => (
            <button
              key={x.key}
              type="button"
              role="tab"
              tabIndex={-1}
              aria-selected={scope === x.key}
              onClick={() => {
                changeScope(x.key);
                (document.getElementById("command-input") as HTMLInputElement | null)?.focus();
              }}
              className={cn(
                "h-6 shrink-0 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors",
                scope === x.key ? "bg-foreground/[0.1] text-foreground" : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
              )}
            >
              {x.label}
            </button>
          ))}
        </div>
        <ul id="command-results" ref={listRef} role="listbox" aria-label="Resultados" className="max-h-[22rem] overflow-y-auto p-1.5">
          {searching && error && <li role="alert" className="px-3 py-3 text-sm text-destructive">{error}</li>}
          {searching && loading && !error && <li className="px-3 py-2 text-xs text-muted-foreground">Buscando…</li>}
          {(searching || scope === "pages") && !loading && !error && rows.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nada coincide con «{term}».</li>
          )}
          {!searching && scope !== "all" && scope !== "pages" && (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">Escribe al menos 2 letras para buscar en {SCOPES.find((x) => x.key === scope)?.label.toLowerCase()}.</li>
          )}
          {groups.map((g) => (
            <li key={g.name} role="presentation">
              <p className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">{g.name}</p>
              <ul role="presentation">
                {g.rows.map((r, j) => {
                  const index = g.start + j;
                  return (
                    <li key={r.key} role="option" aria-selected={index === active} data-index={index}>
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseMove={() => setActive(index)}
                        onClick={() => go(r)}
                        className={cn(
                          "flex min-h-9 w-full items-center gap-3 rounded-md px-3 py-1.5 text-left text-sm transition-colors",
                          index === active ? "bg-accent text-accent-foreground" : "text-foreground",
                        )}
                      >
                        <HugeiconsIcon icon={r.icon} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{r.title}</span>
                        {r.subtitle && <span className="num max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">{r.subtitle}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
