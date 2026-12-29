"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { usePathname, useRouter } from "next/navigation";
import { Add01Icon, File01Icon, Loading03Icon, MagicWand01Icon, Tick02Icon, FloppyDiskIcon, Wrench01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { PeriodField } from "@/components/purchase-period";
import { DatePicker, toIsoDate } from "@/components/date-picker";
import { HeaderAction, HeaderSlot, HeaderTitle } from "@/components/header-action";
import { FormField } from "@/components/form-field";
import { PageSection } from "@/components/page-section";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { centsToInput, formatCents, parseCents, vatOf } from "@/lib/money";
import { completePurchase, savePurchaseDraft, generateLineCode, generateLineCodes, suggestForLines, type ItemOption, type PurchaseInput, type XmlInfo } from "@/lib/purchase-actions";
import { DeletePurchase } from "@/components/purchase-actions-ui";
import { PageShortcuts, useModKey } from "@/components/page-shortcuts";
import { FormError } from "@/components/form-page";
import { XmlInfoList } from "@/components/xml-info";
import { PartyDrawer } from "@/components/party-drawer";
import { XmlLoadDialog, type XmlLoaded } from "@/components/purchase-xml-dialog";
import { cn } from "@/lib/utils";
import { DraftData, ROW_GRID, Row, XmlReview, blank, looksLikeFreight, rowSubtotal } from "@/components/purchase-form-model";
import { FreightRow } from "@/components/purchase-freight";
import { PurchaseRow } from "@/components/purchase-row";
import { XmlReviewBar } from "@/components/xml-review-bar";
import { SupplierPicker } from "@/components/purchase-pickers";
import { XmlLabel } from "@/components/xml-label";

// Factura de compra de un proceso: proveedor, número, fecha y líneas. Primero se guarda como borrador (se puede
// dejar incompleta y retomar); al completarla cuenta como compra. Asignarla a las líneas del proceso se hace
// después, desde Abastecimiento.
export function PurchaseForm({
  org,
  contractId,
  suppliers,
  draft,
}: {
  org: string;
  contractId: string;
  suppliers: { id: string; name: string }[];
  draft?: DraftData;
}) {
  const router = useRouter();
  const [supplierId, setSupplierId] = useState(draft?.supplierId ?? "");
  const [number, setNumber] = useState(draft?.number ?? "");
  const [date, setDate] = useState(() => draft?.date ?? toIsoDate(new Date()));
  const [period, setPeriod] = useState(draft?.period ?? "");
  const [notes, setNotes] = useState(draft?.notes ?? "");
  // Transporte que no vino en la factura (sin IVA) y su IVA %: se reparte entre los productos.
  const [freightCost, setFreightCost] = useState(draft?.freightCost ?? "");
  const [freightVat, setFreightVat] = useState(draft?.freightVat ?? "0");
  const [rows, setRows] = useState<Row[]>(() =>
    draft?.rows.length ? draft.rows.map((r) => ({ ...r, key: crypto.randomUUID() })) : [blank()],
  );
  const [draftId, setDraftId] = useState(draft?.id ?? null);
  const [xmlInfo, setXmlInfo] = useState<XmlInfo | null>(draft?.xmlInfo ?? null);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState<XmlReview>();
  const [reviewHidden, setReviewHidden] = useState(false);
  // Qué le falta a cada línea (por clave de fila); se marca la fila y se limpia al corregirla.
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  // Los avisos salen arriba y se traen a la vista: en una factura larga el final de la página no lo ve nadie.
  const errorBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorBox.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [error]);
  // Lo que falta para poder completar; mientras algo falte, Completar está desactivado y se dice qué.
  const filled = rows.filter((r) => r.item || r.cost || r.xml || r.name.trim() || r.code.trim());
  const products = filled.filter((r) => !r.freight);
  // Un producto sin emparejar debe elegirse o marcarse «Crear»; un servicio solo necesita su nombre (se registra solo).
  const noProduct = products.filter((r) => !r.item && !(r.service ? r.name.trim() : r.create && r.name.trim())).length;
  const blockers = [
    !supplierId && "elige el proveedor",
    !number.trim() && "escribe el número de factura",
    products.length === 0 && "agrega líneas de productos",
    noProduct > 0 && `${noProduct} ${noProduct === 1 ? "línea sin producto" : "líneas sin producto"} (elige el producto, marca «Crear» o escribe el nombre del servicio)`,
  ].filter(Boolean) as string[];
  const [leaving, setLeaving] = useState(false);
  const listUrl = `/${org}/contratos/${contractId}/compras`;
  // Cambios sin guardar: lo que hay en pantalla contra lo último guardado (o cargado).
  const snapshot = JSON.stringify([supplierId, number, date, period, notes, freightCost, freightVat, xmlInfo, rows.map((r) => ({ ...r, key: undefined }))]);
  const [saved, setSaved] = useState(snapshot);
  const dirty = snapshot !== saved;
  const [supplierList, setSupplierList] = useState(suppliers);
  const [supplierDrawer, setSupplierDrawer] = useState(false);
  const [drawerFromXml, setDrawerFromXml] = useState(false);
  // Campos que se llenaron con el XML cargado (muestran un check verde hasta que la persona los cambia).
  const [fromXml, setFromXml] = useState({ supplier: false, number: false, date: false });
  const clearFromXml = (field: "supplier" | "number" | "date") => setFromXml((f) => ({ ...f, [field]: false }));
  const [xmlOpen, setXmlOpen] = useState(false);

  // Llena el formulario con el XML ya revisado en el modal; no guarda nada.
  function applyXml({ invoice: inv, fileName, supplier, matches }: XmlLoaded) {
    setError(undefined);
    if (supplier) setSupplierId(supplier.id);
    setFromXml({ supplier: !!supplier, number: true, date: true });
    setNumber(inv.number);
    setDate(inv.date);
    if (inv.notes) setNotes(inv.notes);
    setXmlInfo({
      fileName,
      accessKey: inv.accessKey,
      authorization: inv.authorization,
      authorizedAt: inv.authorizedAt,
      buyerRuc: inv.buyer.ruc,
      buyerName: inv.buyer.name,
      subtotalCents: inv.subtotalCents,
      totalCents: inv.totalCents,
    });
    const built: Row[] = inv.lines.map((l, i) => {
        // Una línea que parece transporte se propone como tal (sin producto); la persona la confirma o la cambia.
        const freight = looksLikeFreight(l.description);
        return {
        key: crypto.randomUUID(),
        freight,
        service: false,
        item: freight ? null : matches[i].item,
        quantity: String(l.quantity),
        cost: centsToInput(l.unitCents),
        vat: String(l.vat),
        total: l.totalCents,
        xml: { code: l.code, description: l.description, how: matches[i].how },
        code: l.code,
        name: l.description,
        create: false,
        verified: false,
      };
    });
    setRows(built);
    loadHints(built);
    setReview({ invoice: inv, fileName, supplierFound: !!supplier });
    setReviewHidden(false);
    setRowErrors({});
  }

  // Para las líneas sin producto, pide items parecidos de la bodega por su descripción. Llega después y solo se aplica a las líneas
  // que siguen sin producto.
  function loadHints(list: Row[]) {
    const need = list.filter((r) => !r.item && !r.freight && r.name.trim());
    if (need.length === 0) return;
    suggestForLines(org, need.map((r) => ({ key: r.key, description: r.name })))
      .then((hints) => {
        const byKey = new Map(hints.map((h) => [h.key, h]));
        setRows((rs) => rs.map((r) => {
          const h = byKey.get(r.key);
          return h && !r.item && !r.freight && h.items.length > 0 ? { ...r, hint: { items: h.items } } : r;
        }));
      })
      .catch(() => {}); // las sugerencias son una ayuda: si fallan, la factura se llena igual
  }

  // Genera el código de todas las líneas que no lo tienen (sin producto y con texto), de una vez.
  const [generatingAll, setGeneratingAll] = useState(false);
  const textOf = (r: Row) => [r.name, r.xml?.description].filter((t, i, all) => t && all.indexOf(t) === i).join(" ");
  const needCode = rows.filter((r) => !r.freight && !r.item && !r.code.trim() && textOf(r).trim());
  async function generateAllCodes() {
    if (generatingAll || needCode.length === 0) return;
    setGeneratingAll(true);
    try {
      const res = await generateLineCodes(
        org,
        needCode.map((r) => ({ key: r.key, text: textOf(r), style: r.gen?.styles ?? 0, avoid: r.gen?.codes ?? [] })),
        rows.map((r) => r.code.trim()).filter(Boolean),
      );
      const byKey = new Map(res.map((x) => [x.key, x]));
      // Solo se llenan las líneas que siguen sin código (la persona pudo escribir uno mientras tanto).
      setRows((rs) => rs.map((r) => {
        const g = byKey.get(r.key);
        return g && !r.code.trim() && !r.item ? { ...r, code: g.code, gen: nextGen(r, g) } : r;
      }));
      toast.success(`${res.length} ${res.length === 1 ? "código generado" : "códigos generados"}.`);
    } catch {
      toast.error("No se pudieron generar los códigos. Inténtalo de nuevo.");
    } finally {
      setGeneratingAll(false);
    }
  }

  // Qué recuerda la línea de lo generado: los códigos (para no repetirlos) y cuántos estilos usó (para dar una versión nueva).
  const nextGen = (r: Row, g: { code: string; from: "text" | "generated"; style: number }) => ({
    styles: g.from === "generated" ? g.style + 1 : (r.gen?.styles ?? 0),
    codes: [...(r.gen?.codes ?? []), g.code],
  });

  // Genera el código de UNA línea con todo su texto (nombre y descripción del XML), a pedido de la persona.
  async function generateCode(key: string) {
    const r = rows.find((x) => x.key === key);
    if (!r) return;
    const text = [r.name, r.xml?.description].filter((t, i, all) => t && all.indexOf(t) === i).join(" ");
    try {
      const res = await generateLineCode(org, text, [...rows.filter((x) => x.key !== key).map((x) => x.code.trim()), ...(r.gen?.codes ?? [])].filter(Boolean), r.gen?.styles ?? 0);
      if (!res) {
        toast.error("Escribe primero el nombre o la descripción del producto.");
        return;
      }
      patch(key, { code: res.code, gen: nextGen(r, res) });
    } catch {
      toast.error("No se pudo generar el código. Inténtalo de nuevo.");
    }
  }

  const patch = (key: string, change: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...change } : r)));
    setRowErrors((e) => (key in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)) : e));
  };

  // Acciones en lote sobre las líneas: crear todas las que no tienen producto y verificar todas las emparejadas.
  const pendingCreate = rows.filter((r) => !r.freight && !r.service && !r.item && !r.create && r.name.trim()).length;
  const pendingVerify = rows.filter((r) => !r.freight && r.item && !r.verified).length;
  const createAll = () => setRows((rs) => rs.map((r) => (!r.freight && !r.service && !r.item && !r.create && r.name.trim() ? { ...r, create: true } : r)));
  const verifyAll = () => setRows((rs) => rs.map((r) => (!r.freight && r.item && !r.verified ? { ...r, verified: true } : r)));
  // Factura entera de servicios: marca (o desmarca) todas las líneas que no son transporte. Un servicio no usa el producto emparejado.
  const goods = rows.filter((r) => !r.freight && (r.item || r.name.trim() || r.xml || r.cost));
  const allService = goods.length > 0 && goods.every((r) => r.service);
  const setAllService = (on: boolean) =>
    setRows((rs) => rs.map((r) => (r.freight || r.service === on ? r : { ...r, service: on, item: null, create: false, verified: false, name: r.item?.name ?? r.name })));

  // Al elegir el producto, se propone el costo que ese proveedor tiene registrado.
  function pickItem(key: string, item: ItemOption) {
    const price = item.prices.find((p) => p.supplierId === supplierId);
    const fromXml = rows.find((r) => r.key === key)?.total !== undefined; // el costo del XML no se pisa
    patch(key, {
      item,
      create: false,
      verified: true, // lo eligió la persona
      ...(price && !fromXml ? { cost: String(price.costCents / 100), vat: String(price.vat) } : {}),
    });
  }

  const totals = rows.reduce(
    (t, r) => {
      const sub = rowSubtotal(r);
      if (sub === null) return t;
      const vat = vatOf(sub, Number(r.vat) || 0);
      return { subtotal: t.subtotal + sub, vat: t.vat + vat, total: t.total + sub + vat };
    },
    { subtotal: 0, vat: 0, total: 0 },
  );

  // Transporte que se reparte en el costo de los productos, ya con IVA: las líneas de transporte de la factura más el transporte aparte.
  const extra = freightCost.trim() ? parseCents(freightCost) : null;
  const extraNet = extra?.ok ? extra.cents : 0;
  const extraGross = extraNet + vatOf(extraNet, Number(freightVat) || 0);
  const lineFreight = rows.reduce((t, r) => {
    const sub = r.freight ? rowSubtotal(r) : null;
    return sub === null ? t : t + sub + vatOf(sub, Number(r.vat) || 0);
  }, 0);
  const freightTotal = lineFreight + extraGross;

  // ---- Teclado ----
  // Ctrl/⌘+S guarda, Ctrl/⌘+Enter completa, Alt+N agrega una línea, Alt+X abre el XML y Alt+Enter confirma la
  // línea donde está el cursor (verifica el producto emparejado o marca/desmarca «Crear»). Dentro de las
  // líneas, ↑/↓ (o Enter / Shift+Enter) pasan a la misma columna de la fila de abajo/arriba. Se leen `code`
  // y no `key` en las letras: en Mac Alt+letra produce otros caracteres.
  const modKey = useModKey();
  const listRef = useRef<HTMLUListElement>(null);
  const pendingFocus = useRef<string | null>(null);

  function focusCell(li: Element | null | undefined, col: string) {
    const el = li?.querySelector<HTMLInputElement>(`[data-col="${col}"]`) ?? li?.querySelector<HTMLInputElement>('[data-col="qty"]');
    el?.focus();
    el?.select?.();
  }

  function addRow(col: string) {
    pendingFocus.current = col;
    setRows((rs) => [...rs, blank()]);
  }
  // Tras agregar una línea, el cursor va a su primera casilla.
  useEffect(() => {
    const col = pendingFocus.current;
    if (!col) return;
    pendingFocus.current = null;
    focusCell(listRef.current?.lastElementChild, col);
  }, [rows.length]);

  function onGridKey(e: React.KeyboardEvent<HTMLUListElement>) {
    const t = e.target as HTMLElement;
    const col = t.dataset.col;
    if (!col || e.altKey || e.ctrlKey || e.metaKey) return;
    if (t instanceof HTMLInputElement && t.type === "search") return; // los buscadores usan sus propias teclas
    const dir = e.key === "ArrowDown" || (e.key === "Enter" && !e.shiftKey) ? 1 : e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const li = t.closest("li");
    const next = dir > 0 ? li?.nextElementSibling : li?.previousElementSibling;
    if (next) focusCell(next, col);
    else if (dir > 0 && e.key === "Enter") addRow(col); // Enter en la última línea agrega otra, como en una hoja de cálculo
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (xmlOpen || supplierDrawer) return; // con un modal abierto, el teclado es del modal
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && e.code === "KeyS") {
        e.preventDefault();
        if (!saving) save(false);
      } else if (mod && !e.altKey && e.key === "Enter") {
        e.preventDefault();
        if (!saving && draftId && blockers.length === 0) save(true);
      } else if (e.altKey && !mod && e.code === "KeyN") {
        e.preventDefault();
        addRow("code");
      } else if (e.altKey && !mod && e.code === "KeyV") {
        e.preventDefault();
        verifyAll();
      } else if (e.altKey && !mod && e.code === "KeyX") {
        e.preventDefault();
        if (!saving && !xmlInfo) setXmlOpen(true);
      } else if (e.altKey && !mod && e.key === "Enter") {
        const key = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("li[data-row-key]")?.dataset.rowKey;
        if (!key) return;
        e.preventDefault();
        setRows((rs) =>
          rs.map((r) => (r.key !== key || r.freight || r.service ? r : r.item ? { ...r, verified: true } : r.name.trim() ? { ...r, create: !r.create } : r)),
        );
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // Guarda el borrador (aunque esté incompleto) y, con `complete`, lo pasa a factura completa.
  function save(complete: boolean) {
    if (saving) return;
    setError(undefined);
    const lines: PurchaseInput["lines"] = [];
    const found: Record<string, string> = {}; // lo que le falta a cada línea (solo importa al completar)
    const order: string[] = [];
    for (const [i, r] of rows.entries()) {
      if (!r.item && !r.cost && !r.xml && !r.name.trim() && !r.code.trim()) continue; // fila en blanco
      const cost = parseCents(r.cost);
      // Un borrador admite costos sin llenar (quedan en 0); para completar deben estar.
      if (complete && !cost.ok) {
        found[r.key] = `Línea ${i + 1}: ${cost.error}`;
        order.push(r.key);
      } else if (complete && !r.freight && !r.item && !(r.service ? r.name.trim() : r.create && r.name.trim())) {
        found[r.key] = r.service ? `Línea ${i + 1}: escribe el nombre del servicio.` : `Línea ${i + 1}: elige el producto o marca «Crear» (con nombre).`;
        order.push(r.key);
      }
      lines.push({
        itemId: r.item?.id,
        quantity: r.quantity,
        unitCostCents: cost.ok ? cost.cents : 0,
        lineTotalCents: r.total,
        vatRate: r.vat,
        xmlCode: r.xml?.code,
        xmlDescription: r.xml?.description,
        createItem: r.create || (r.service && !r.item),
        newPartNumber: r.code,
        newName: r.name,
        verified: r.verified,
        isFreight: r.freight,
        isService: r.service && !r.freight,
      });
    }
    const extra = freightCost.trim() ? parseCents(freightCost) : { ok: true as const, cents: 0 };
    if (!extra.ok) return setError(`Transporte aparte: ${extra.error}`);
    setRowErrors(found);
    if (order.length) {
      setError(order.length === 1 ? "Hay 1 línea por corregir; está marcada en la lista." : `Hay ${order.length} líneas por corregir; están marcadas en la lista.`);
      // Se lleva la primera línea con problema a la vista.
      requestAnimationFrame(() => listRef.current?.querySelector(`li[data-row-key="${order[0]}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
      return;
    }
    setSaving(true);
    startTransition(async () => {
      const res = await savePurchaseDraft(org, contractId, draftId, {
        supplierId, number, date, period, notes, lines, xml: xmlInfo, freightCents: extra.cents, freightVat,
      });
      if (!res?.id) {
        setError(res?.error);
        return setSaving(false);
      }
      setDraftId(res.id);
      if (res.error) {
        setError(res.error);
        return setSaving(false);
      }
      setSaved(snapshot);
      if (!complete) {
        // Los siguientes guardados actualizan este borrador; la URL queda en su pantalla de edición.
        window.history.replaceState(null, "", `/${org}/contratos/${contractId}/compras/${res.id}/editar`);
        toast.success("Borrador guardado.");
        return setSaving(false);
      }
      const done = await completePurchase(org, contractId, res.id);
      if (done?.id) {
        toast.success("Factura completada.");
        router.push(`/${org}/contratos/${contractId}/compras/${res.id}`);
      } else {
        setError(`${done?.error ?? ""} El borrador quedó guardado.`.trim());
        setSaving(false);
      }
    });
  }

  return (
    <>
      <HeaderSlot>
        <div className="flex items-center gap-2">
          {draftId ? (
            <>
              <Button variant="ghost" className="gap-2 px-4" disabled={saving} title={`Guardar (${modKey} S)`} onClick={() => save(false)}>
                <HugeiconsIcon icon={FloppyDiskIcon} className="size-4" />
                <span className="max-sm:hidden">Guardar</span>
              </Button>
              <Button className="gap-2 px-4" disabled={saving || blockers.length > 0} title={`Completar (${modKey} Enter)`} onClick={() => save(true)}>
                <HugeiconsIcon icon={Tick02Icon} className="size-4" />
                <span className="max-sm:hidden">{saving ? "Guardando…" : "Completar"}</span>
              </Button>
            </>
          ) : (
            <>
              {dirty && !leaving ? (
                <Button variant="ghost" className="px-4" onClick={() => setLeaving(true)}>
                  Cancelar
                </Button>
              ) : dirty ? (
                <Button
                  variant="ghost"
                  autoFocus
                  className="px-4 text-destructive"
                  onClick={() => router.push(listUrl)}
                  onBlur={() => setLeaving(false)}
                >
                  ¿Salir sin guardar?
                </Button>
              ) : (
                <Link href={listUrl} className={cn(buttonVariants({ variant: "ghost" }), "px-4")}>
                  Cancelar
                </Link>
              )}
              <Button className="gap-2 px-4" disabled={saving} title={`Guardar (${modKey} S)`} onClick={() => save(false)}>
                <HugeiconsIcon icon={FloppyDiskIcon} className="size-4" />
                <span className="max-sm:hidden">{saving ? "Guardando…" : "Guardar"}</span>
              </Button>
            </>
          )}
        </div>
      </HeaderSlot>
      {draftId && blockers.length > 0 && !error && (
        <div className="border-b bg-accent/40 px-4 py-3 text-sm text-muted-foreground">Para completar: {blockers.join("; ")}.</div>
      )}
      <div ref={errorBox}>
        <FormError error={error} />
      </div>
      <PageShortcuts
        shortcuts={[
          { keys: [modKey, "S"], label: "Guardar" },
          { keys: [modKey, "↵"], label: "Completar" },
          { keys: ["Alt", "N"], label: "Línea nueva" },
          { keys: ["Alt", "X"], label: "Cargar XML" },
          { keys: ["Alt", "↵"], label: "Verificar / crear" },
          { keys: ["Alt", "V"], label: "Verificar todas" },
          { keys: ["↑", "↓"], label: "Cambiar de fila" },
        ]}
      />
      <XmlLoadDialog
          org={org}
          open={xmlOpen}
          onOpenChange={setXmlOpen}
          replacing={rows.filter((r) => r.item || r.xml || r.cost).length}
          onApply={applyXml}
      />
      {review && !reviewHidden && <XmlReviewBar review={review} rows={rows} onHide={() => setReviewHidden(true)} onCreateSupplier={() => {
          setDrawerFromXml(true);
          setSupplierDrawer(true);
        }}
      />}
      <PartyDrawer
          open={supplierDrawer}
          kind="suppliers"
          org={org}
          initial={review ? {
            name: review.invoice.supplier.name,
            ruc: review.invoice.supplier.ruc,
            tradeName: review.invoice.supplier.tradeName,
            address: review.invoice.supplier.address,
          } : undefined}
          onClose={() => setSupplierDrawer(false)}
          onCreated={(sup) => {
            setSupplierList((l) => [...l, sup].sort((a, b) => a.name.localeCompare(b.name, "es")));
            setSupplierId(sup.id);
            setFromXml((f) => ({ ...f, supplier: drawerFromXml }));
            setReview((r) => r && { ...r, supplierFound: true });
            toast.success(`Proveedor «${sup.name}» creado.`);
          }}
      />
      <HeaderTitle>{draftId ? "Editar factura" : "Subir factura"}</HeaderTitle>
      <HeaderAction
        icon={File01Icon}
        label="Cargar XML"
        secondary
        disabled={saving || !!xmlInfo}
        title={xmlInfo ? "Ya se cargó un XML en esta factura" : "Llena la factura con el XML del SRI"}
        onClick={() => setXmlOpen(true)}
      />
      <PageSection className="p-0">
        <div className="m-4 grid gap-x-4 gap-y-5 rounded-xl bg-muted/40 p-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] [&_input]:bg-background">
          <FormField name="supplier" className="min-w-0 sm:col-span-2 xl:col-span-1" label={<XmlLabel text="Proveedor" fromXml={fromXml.supplier} />}>
            {(a11y) => (
              <div className="flex items-stretch gap-2">
                <SupplierPicker
                  id={a11y.id as string}
                  org={org}
                  selected={supplierList.find((x) => x.id === supplierId) ?? null}
                  onPick={(sup) => {
                    setSupplierList((l) => (l.some((x) => x.id === sup.id) ? l : [...l, sup]));
                    setSupplierId(sup.id);
                    clearFromXml("supplier");
                  }}
                  onClear={() => {
                    setSupplierId("");
                    clearFromXml("supplier");
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-10 shrink-0 self-stretch font-semibold text-foreground"
                  aria-label="Crear proveedor"
                  title="Crear proveedor"
                  onClick={() => {
                    setDrawerFromXml(false);
                    setSupplierDrawer(true);
                  }}
                >
                  <HugeiconsIcon icon={Add01Icon} className="size-5" strokeWidth={2.5} />
                </Button>
              </div>
            )}
          </FormField>
          <FormField name="number" label={<XmlLabel text="N.º de factura" fromXml={fromXml.number} />}>
            {(a11y) => (
              <Input {...a11y} autoComplete="off" maxLength={60} className="font-mono" value={number} onChange={(e) => {
                setNumber(e.target.value);
                clearFromXml("number");
              }} />
            )}
          </FormField>
          <FormField name="date" label={<XmlLabel text="Fecha" fromXml={fromXml.date} />}>
            {(a11y) => <DatePicker {...a11y} className="rounded-md border border-input bg-background text-base font-normal shadow-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 md:text-sm" name="date" value={date} onChange={(d) => {
              setDate(d);
              clearFromXml("date");
            }} />}
          </FormField>
          <PeriodField date={date} value={period} onChange={setPeriod} />
        </div>
        <FreightRow value={freightCost} rate={freightVat} onValue={setFreightCost} onRate={setFreightVat} readOnly={saving} />
      </PageSection>

      <PageSection className="p-0">
        {(pendingCreate > 0 || pendingVerify > 0 || goods.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2 text-sm text-muted-foreground">
            <span className="mr-auto">
              {[
                pendingCreate > 0 && `${pendingCreate} ${pendingCreate === 1 ? "línea sin producto" : "líneas sin producto"}`,
                pendingVerify > 0 && `${pendingVerify} por verificar`,
              ].filter(Boolean).join(" · ")}
            </span>
            {goods.length > 0 && (
              <Button
                type="button"
                variant={allService ? "secondary" : "outline"}
                size="sm"
                disabled={saving}
                aria-pressed={allService}
                onClick={() => setAllService(!allService)}
                title="Los servicios (torno, reparaciones, tapizado…) no entran al inventario: quedan en Bodega · Servicios"
              >
                <HugeiconsIcon icon={Wrench01Icon} className="size-4" />
                {allService ? "Todo es servicio" : "Marcar todo como servicios"}
              </Button>
            )}
            {pendingCreate > 0 && (
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={createAll}>
                Crear todas las nuevas
              </Button>
            )}
            {pendingVerify > 0 && (
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={verifyAll} title="Alt V">
                Verificar todas ({pendingVerify})
              </Button>
            )}
          </div>
        )}
        <div className={`${ROW_GRID} border-b bg-surface-strong px-4 py-2 caps font-medium text-muted-foreground max-lg:hidden`}>
          <span>N.º</span>
          <span className="flex items-center gap-1">
            Código
            <button
              type="button"
              disabled={generatingAll || needCode.length === 0}
              onClick={() => void generateAllCodes()}
              aria-label={`Generar el código de las ${needCode.length} líneas sin código`}
              title={needCode.length === 0 ? "No hay líneas sin código" : `Generar el código de ${needCode.length} ${needCode.length === 1 ? "línea sin código" : "líneas sin código"}`}
              className="grid size-6 place-items-center rounded normal-case text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
            >
              <HugeiconsIcon icon={generatingAll ? Loading03Icon : MagicWand01Icon} className={cn("size-3.5", generatingAll && "animate-spin")} />
            </button>
          </span>
          <span>Descripción / producto</span>
          <span className="text-right">Cantidad</span>
          <span className="text-right">P. unitario</span>
          <span className="text-right">IVA %</span>
          <span className="text-right">Subtotal</span>
          <span className="text-right">Total c/IVA</span>
          <span>Producto</span>
          <span />
        </div>
        <ul ref={listRef} className="divide-y" onKeyDown={onGridKey}>
          {rows.map((r, i) => (
            <PurchaseRow
              key={r.key}
              n={i + 1}
              row={r}
              org={org}
              canRemove={rows.length > 1}
              onPatch={(change) => patch(r.key, change)}
              onPick={(item) => pickItem(r.key, item)}
              onGenerateCode={() => generateCode(r.key)}
              onRemove={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
              error={rowErrors[r.key]}
            />
          ))}
        </ul>
        <button
          type="button"
          onClick={() => addRow("code")}
          className="flex h-10 w-full items-center justify-center gap-2 border-t caps-md font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-none"
        >
          <HugeiconsIcon icon={Add01Icon} className="size-4" />
          Agregar línea
        </button>
      </PageSection>

      <PageSection className="p-0">
        <div className="grid items-start gap-4 p-4 lg:grid-cols-[1fr_auto]">
          <div className="flex min-w-0 flex-col gap-4">
            {xmlInfo && <XmlInfoList info={xmlInfo} subtotalCents={totals.subtotal} totalCents={totals.total} />}
            {draftId && (
              <div>
                <DeletePurchase org={org} contractId={contractId} purchaseId={draftId} invoice={number.trim() || "sin número"} draft />
              </div>
            )}
          </div>
          <dl className="grid w-full min-w-72 grid-cols-[1fr_auto] gap-x-8 gap-y-1.5 rounded-xl bg-muted/40 p-4 font-mono text-sm lg:w-auto">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="num text-right">{formatCents(totals.subtotal)}</dd>
            <dt className="text-muted-foreground">IVA</dt>
            <dd className="num text-right">{formatCents(totals.vat)}</dd>
            <dt className="border-t pt-1.5 font-medium">Total</dt>
            <dd className="num border-t pt-1.5 text-right font-medium">{formatCents(totals.total)}</dd>
            {extraGross > 0 && (
              <>
                <dt className="text-muted-foreground">Transporte aparte (con IVA)</dt>
                <dd className="num text-right">{formatCents(extraGross)}</dd>
                <dt className="font-medium">Total a pagar</dt>
                <dd className="num text-right font-medium">{formatCents(totals.total + extraGross)}</dd>
              </>
            )}
            {/* Solo si la factura trae líneas de transporte: si todo es transporte aparte, ya se vio arriba. */}
            {lineFreight > 0 && (
              <>
                <dt className="text-muted-foreground">Transporte en el costo (con IVA)</dt>
                <dd className="num text-right">{formatCents(freightTotal)}</dd>
              </>
            )}
          </dl>
        </div>
      </PageSection>

      <PageSection label="Notas (opcional)" className="p-0">
        <div className="p-4">
          <Textarea aria-label="Notas de la factura" rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </PageSection>
    </>
  );
}



// Factura nueva. Al guardar el primer borrador la URL pasa a «…/editar» sin cambiar de pantalla, así que el formulario sigue
// montado; al volver a «Subir factura» la ruta es la misma y React reutilizaría el formulario con la factura anterior.
// Cada vez que se entra a «…/nueva» desde otra ruta se monta un formulario limpio.
export function NewPurchaseForm(props: Omit<React.ComponentProps<typeof PurchaseForm>, "draft">) {
  const pathname = usePathname();
  const [seen, setSeen] = useState(pathname);
  const [epoch, setEpoch] = useState(0);
  if (pathname !== seen) {
    setSeen(pathname);
    if (pathname.endsWith("/compras/nueva")) setEpoch((e) => e + 1);
  }
  return <PurchaseForm key={epoch} {...props} />;
}
