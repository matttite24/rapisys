"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PencilEdit01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { FormField } from "@/components/form-field";
import { PanelLoading } from "@/components/panel-loading";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PART_LABELS } from "@/lib/items";
import { getQuickItem, updateQuickItem, type QuickItem } from "@/lib/item-quick-actions";

// Cajón compartido para corregir los datos de un item de la bodega (nombre, códigos, números de parte…) desde cualquier pantalla,
// sin salir del proceso. Los costos, las especificaciones y los activos se editan en la ficha completa (hay un enlace).
export function ItemEditDrawer({
  org,
  itemId,
  open,
  onOpenChange,
  onSaved,
}: {
  org: string;
  itemId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Para quien necesite reaccionar al guardar (la pantalla ya se refresca sola).
  onSaved?: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 bg-background data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Editar item</SheetTitle>
          <SheetDescription className="sr-only">Corrige el nombre, los códigos y los números de parte del item de la bodega.</SheetDescription>
        </SheetHeader>
        {open && <Body org={org} itemId={itemId} onClose={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

// Botón de lápiz que abre el cajón; sirve en cualquier fila o ficha que tenga el id del item.
export function ItemEditButton({ org, itemId, label = "Editar item", className }: { org: string; itemId: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={className ?? "size-7 shrink-0 text-muted-foreground"}
              aria-label={label}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(true);
              }}
            />
          }
        >
          <HugeiconsIcon icon={PencilEdit01Icon} className="size-3.5" />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <ItemEditDrawer org={org} itemId={itemId} open={open} onOpenChange={setOpen} />
    </>
  );
}

function Body({ org, itemId, onClose, onSaved }: { org: string; itemId: string; onClose: () => void; onSaved?: () => void }) {
  const router = useRouter();
  const [item, setItem] = useState<QuickItem | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [v, setV] = useState({ name: "", tdrName: "", sku: "", internalCode: "", barcode: "", unit: "", description: "", partNumbers: ["", "", ""] as string[], isActive: true });

  useEffect(() => {
    let alive = true;
    void getQuickItem(org, itemId).then((res) => {
      if (!alive) return;
      if (!res.item) return setLoadError(res.error ?? "No se pudo cargar el item.");
      const r = res.item;
      setItem(r);
      setV({ name: r.name, tdrName: r.tdrName, sku: r.sku, internalCode: r.internalCode, barcode: r.barcode, unit: r.unit, description: r.description, partNumbers: [...r.partNumbers], isActive: r.isActive });
    });
    return () => {
      alive = false;
    };
  }, [org, itemId]);

  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }));
  const setPart = (i: number, value: string) => setV((x) => ({ ...x, partNumbers: x.partNumbers.map((p, k) => (k === i ? value : p)) }));

  function save() {
    setError(undefined);
    setFields({});
    startTransition(async () => {
      const res = await updateQuickItem(org, itemId, { ...v, partNumbers: [v.partNumbers[0], v.partNumbers[1], v.partNumbers[2]] });
      if (res.error || res.fields) {
        setError(res.error);
        setFields(res.fields ?? {});
        return;
      }
      toast.success("Item actualizado.");
      onSaved?.();
      router.refresh();
      onClose();
    });
  }

  if (loadError) return <p role="alert" className="p-6 text-sm text-destructive">{loadError}</p>;
  if (!item) return <PanelLoading label="Cargando el item" />;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <FormField name="item-name" label="Nombre" error={fields.name}>
          {(a) => <Input {...a} value={v.name} maxLength={300} autoFocus onChange={(e) => set({ name: e.target.value })} />}
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField name="item-sku" label="SKU" error={fields.sku}>
            {(a) => <Input {...a} className="font-mono" value={v.sku} maxLength={60} onChange={(e) => set({ sku: e.target.value })} />}
          </FormField>
          <FormField name="item-internal" label="Código interno" error={fields.internalCode}>
            {(a) => <Input {...a} className="font-mono" value={v.internalCode} maxLength={60} onChange={(e) => set({ internalCode: e.target.value })} />}
          </FormField>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Números de parte</legend>
          {v.partNumbers.map((p, i) => (
            <Input key={i} aria-label={PART_LABELS[i] ?? `Número de parte ${i + 1}`} className="font-mono" placeholder={PART_LABELS[i]} value={p} maxLength={60} onChange={(e) => setPart(i, e.target.value)} />
          ))}
          {fields.partNumbers && <FieldError>{fields.partNumbers}</FieldError>}
        </fieldset>
        <FormField name="item-tdr" label="Nombre en TDR" error={fields.tdrName} hint="Cómo se llama en los documentos del proceso.">
          {(a) => <Input {...a} value={v.tdrName} maxLength={300} onChange={(e) => set({ tdrName: e.target.value })} />}
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField name="item-barcode" label="Código de barras" error={fields.barcode}>
            {(a) => <Input {...a} className="font-mono" value={v.barcode} maxLength={60} onChange={(e) => set({ barcode: e.target.value })} />}
          </FormField>
          <FormField name="item-unit" label="Unidad" error={fields.unit}>
            {(a) => <Input {...a} value={v.unit} maxLength={30} placeholder="u, kg, m…" onChange={(e) => set({ unit: e.target.value })} />}
          </FormField>
        </div>
        <FormField name="item-description" label="Descripción" error={fields.description}>
          {(a) => <Textarea {...a} value={v.description} maxLength={2000} onChange={(e) => set({ description: e.target.value })} />}
        </FormField>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-foreground" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} />
          Activo
          <span className="text-xs text-muted-foreground">{item.isService ? "(servicio)" : `· ${item.onHand} en bodega`}</span>
        </label>
        <Link href={`/${org}/bodega/${item.id}`} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          Ficha completa: costos por proveedor, especificaciones y activos
        </Link>
        {error && <FieldError>{error}</FieldError>}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2 border-t px-6 py-4">
        <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" variant="brand" disabled={pending || !v.name.trim()}>
          {pending ? "Guardando…" : "Guardar cambios"}
        </Button>
      </div>
    </form>
  );
}
