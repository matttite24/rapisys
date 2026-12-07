"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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

type Row = { key: string; group: string; title: string; subtitle: string; href: string; icon: IconSvgElement };

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Búsqueda global, Ctrl/⌘ + K: pantallas del menú y registros (procesos, items, activos, proveedores, clientes y responsables).
// Flechas para moverse, Enter para abrir, Esc para cerrar.
export function CommandPalette({ org, open, onOpenChange }: { org: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const { results, loading, error, run, clear } = useDebouncedSearch((text: string) => globalSearch(org, text));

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
  const rows = useMemo<Row[]>(() => {
    const matchPages = searching ? pages.filter((p) => fold(p.title).includes(fold(term))) : pages;
    const hits: Row[] = [];
    if (searching && results) {
      for (const kind of ORDER) {
        for (const h of results.filter((r: SearchHit) => r.kind === kind)) {
          hits.push({ key: `${kind}:${h.id}`, group: KIND[kind].label, title: h.title, subtitle: h.subtitle, href: h.href, icon: KIND[kind].icon });
        }
      }
    }
    return [...hits, ...matchPages];
  }, [pages, results, searching, term]);

  function reset() {
    setQ("");
    setActive(0);
    clear();
  }

  function go(row: Row) {
    onOpenChange(false);
    reset();
    router.push(row.href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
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
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="command-results"
            aria-label="Buscar"
            value={q}
            placeholder="Buscar procesos, items, activos, clientes…"
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
              if (e.target.value.trim().length < 2) clear();
              else run(e.target.value);
            }}
            onKeyDown={onKeyDown}
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul id="command-results" ref={listRef} role="listbox" aria-label="Resultados" className="max-h-[22rem] overflow-y-auto p-1.5">
          {searching && error && <li role="alert" className="px-3 py-3 text-sm text-destructive">{error}</li>}
          {searching && loading && !error && <li className="px-3 py-2 text-xs text-muted-foreground">Buscando…</li>}
          {searching && !loading && !error && rows.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nada coincide con «{term}».</li>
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
