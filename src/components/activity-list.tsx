import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Add01Icon,
  ArrowDataTransferHorizontalIcon,
  ArrowRight01Icon,
  Car01Icon,
  Delete02Icon,
  Edit02Icon,
  FileAddIcon,
  LeftToRightListBulletIcon,
  PackageAddIcon,
  PackageRemoveIcon,
  RefreshIcon,
} from "@hugeicons/core-free-icons";
import type { ActivityEntry } from "@/lib/activity";
import { cn } from "@/lib/utils";

const WHEN = new Intl.DateTimeFormat("es-EC", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Guayaquil" });

type Kind = { icon: IconSvgElement; tone: "add" | "edit" | "remove" | "info" };
const KINDS: Record<string, Kind> = {
  create: { icon: Add01Icon, tone: "add" },
  update: { icon: Edit02Icon, tone: "edit" },
  delete: { icon: Delete02Icon, tone: "remove" },
  status: { icon: RefreshIcon, tone: "info" },
  list_create: { icon: LeftToRightListBulletIcon, tone: "add" },
  list_update: { icon: Edit02Icon, tone: "edit" },
  list_asset: { icon: Car01Icon, tone: "info" },
  list_delete: { icon: Delete02Icon, tone: "remove" },
  line_add: { icon: Add01Icon, tone: "add" },
  lines_add: { icon: FileAddIcon, tone: "add" },
  line_update: { icon: Edit02Icon, tone: "edit" },
  line_rename: { icon: Edit02Icon, tone: "edit" },
  line_remove: { icon: Delete02Icon, tone: "remove" },
  line_asset: { icon: Car01Icon, tone: "info" },
  supply_reserve: { icon: PackageAddIcon, tone: "add" },
  supply_release: { icon: PackageRemoveIcon, tone: "remove" },
};
const FALLBACK: Kind = { icon: ArrowDataTransferHorizontalIcon, tone: "info" };

const TONE = {
  add: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  edit: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  remove: "bg-destructive/10 text-destructive",
  info: "bg-foreground/[0.07] text-muted-foreground",
} as const;

// Línea de tiempo de cambios: un ícono por tipo de acción, quién y cuándo; si cambiaron campos, se muestran de «antes» a «después».
export function ActivityList({ rows, empty = "Todavía no hay cambios registrados." }: { rows: ActivityEntry[]; empty?: string }) {
  if (rows.length === 0) return <p className="px-4 py-8 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ol className="flex flex-col">
      {rows.map((r, i) => {
        const kind = KINDS[r.action] ?? FALLBACK;
        const last = i === rows.length - 1;
        return (
          <li key={r.id} className="relative flex gap-3 px-4 py-3">
            {/* Hilo que une los íconos. */}
            {!last && <span aria-hidden className="absolute top-11 bottom-0 left-8 w-px bg-border" />}
            <span aria-hidden className={cn("relative grid size-8 shrink-0 place-items-center rounded-full", TONE[kind.tone])}>
              <HugeiconsIcon icon={kind.icon} className="size-4" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                <p className="text-sm font-medium break-words">{r.summary}</p>
                <p className="text-xs text-muted-foreground">
                  {r.user} · <time dateTime={r.at}>{WHEN.format(new Date(r.at))}</time>
                </p>
              </div>
              {r.detail && (
                <ul className="flex flex-col gap-1 pt-0.5 text-xs">
                  {Object.entries(r.detail).map(([field, [before, after]]) => (
                    <li key={field} className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="font-medium text-foreground">{field}</span>
                      <span className="rounded-md bg-surface-strong px-1.5 py-0.5 text-muted-foreground line-through decoration-muted-foreground/40">{before}</span>
                      <HugeiconsIcon icon={ArrowRight01Icon} className="size-3 text-muted-foreground" aria-hidden />
                      <span className="sr-only">cambió a</span>
                      <span className="rounded-md bg-surface-strong px-1.5 py-0.5 text-foreground">{after}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
