"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { parseDecimal } from "@/lib/money";
import { assignPurchase, listContractInvoices, type ContractInvoice } from "@/lib/purchase-actions";
import {
  applyMatches,
  getInvoiceLines,
  getContractServices,
  proposeMatches,
  undoMatches,
  type InvoiceLine,
  type Proposal,
} from "@/lib/reconcile-actions";
import { removeLine } from "@/lib/contract-actions";
import { suggestStockForLine, type StockSuggestion } from "@/lib/ai-supply-actions";
import { addLineForProduct, getStockSummary, renameLine, reserveStock, searchStock, type StockResult } from "@/lib/supply-actions";
import { useDebouncedSearch } from "@/lib/use-debounced-search";

// Qué muestra el panel: lo ya asignado a la línea, las líneas de una factura o los productos con existencias en la bodega.
// Clave del borrador de nombre cuando todavía no existe la línea.
export const NEW_LINE = "__new__";
export type Source = "asignados" | "cotizaciones" | "facturas" | "servicios" | "bodega";
// Cómo se cubre: «bodega» asigna unidades que ya están en la bodega; «llegar» reserva lo que aún viene en una factura.
export type How = "bodega" | "llegar";

// Lo que está elegido en la lista de la derecha (línea de factura o producto de la bodega), listo para asignar.
export type Current = {
  label: string;
  productName: string; // Nombre del producto en la bodega
  tdrName?: string; // Nombre TDR del producto, si tiene
  codes: string[]; // números de parte para cruzar con las líneas del proceso
  lots: { id: string; remaining: number }[]; // unidades en la bodega, el lote más barato primero
  inStock: number;
  purchaseLineId?: string; // solo en líneas de factura
  available: number; // por llegar y sin reservar (solo en líneas de factura)
};

// Estado del panel «Abastecimiento»: qué se eligió en la lista de la derecha y a qué línea de la tabla de la
// izquierda se asigna. Lo comparten el panel y la tabla de líneas del proceso.
// Lo que la tabla muestra al instante al asignar, antes de que responda el servidor.
export type OptimisticAssign = { qty: number; how: How; name: string; code: string };
export type ReconcileHooks = { assigning?: (lineId: string, patch: OptimisticAssign) => () => void };

export function useReconcile(org: string, contractId: string, hooks?: ReconcileHooks) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [source, setSourceState] = useState<Source>("asignados");
  // La pestaña visible ahora mismo, para lo que termina después (una asignación pudo empezar en otra).
  const sourceRef = useRef<Source>("asignados");
  const [invoices, setInvoices] = useState<ContractInvoice[] | null>(null);
  const [invoiceId, setInvoiceId] = useState("");
  const [invoiceError, setInvoiceError] = useState("");
  const [invoiceLinesError, setInvoiceLinesError] = useState("");
  const invoicesRequest = useRef<Promise<void> | null>(null);
  const invoiceRequest = useRef(0);
  const selectedInvoice = useRef("");
  const [lines, setLines] = useState<InvoiceLine[] | null>(null);
  // Servicios de las facturas del proceso (pestaña «Servicios»), por páginas: se pide la primera al entrar y las demás con
  // «Cargar más». La búsqueda y «solo con disponibles» los aplica el servidor.
  const [services, setServices] = useState<InvoiceLine[] | null>(null);
  const [servicesNext, setServicesNext] = useState<number | null>(null);
  const [servicesMoreLoading, setServicesMoreLoading] = useState(false);
  const [servicesError, setServicesError] = useState("");
  const [servicesFilter, setServicesFilter] = useState({ q: "", onlyAvailable: true });
  const servicesRequest = useRef(0);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [stockQ, setStockQ] = useState("");
  const [stockPickedId, setStockPickedId] = useState<string | null>(null);
  const [qty, setQty] = useState("");
  // Nombre con el que queda la línea de la lista al asignar: el Nombre TDR del producto o el que ya tenía; se puede editar.
  const [nameDraft, setNameDraft] = useState<{ key: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Cuántos productos y unidades hay en la bodega (se pide al entrar a la pestaña y tras asignar).
  const [stockSummary, setStockSummary] = useState<{ products: number; units: number } | null>(null);
  // Sube cada vez que algo cambia, para que lo ya cubierto de la línea enfocada se vuelva a pedir.
  const [version, setVersion] = useState(0);
  const [stockSummaryError, setStockSummaryError] = useState("");
  const summaryRequest = useRef<Promise<void> | null>(null);
  const stock = useDebouncedSearch((text: string) => searchStock(org, text));
  // Productos que la IA sugiere para una línea (solo sugiere: se asignan con el mismo flujo de siempre).
  const [ai, setAi] = useState<{ lineId: string; loading: boolean; rows?: StockSuggestion[]; note?: string; error?: string } | null>(null);
  const aiRequest = useRef(0);
  // Revisión de «cubrir las que coinciden»: propuestas por número de parte; se pueden desmarcar antes de confirmar.
  const [review, setReview] = useState<{ proposals: Proposal[]; unmatched: number; skipped: Set<string> } | null>(null);
  const [proposing, setProposing] = useState(false);
  // Confirmación antes de asignar lo elegido (clic o Enter): evita asignar por un toque accidental.
  const [askAssign, setAskAssign] = useState<{ text: string; go: () => void } | null>(null);
  // Texto mientras se asigna una factura completa a la lista (varias líneas y asignaciones: tarda unos segundos).
  const [bulk, setBulk] = useState<{ text: string; done: number; total: number } | null>(null);

  useEffect(() => {
    sourceRef.current = source;
  });
  const picked = (source === "servicios" ? services : lines)?.find((l) => l.id === pickedId) ?? null;
  const stockRows = stock.loading || stock.error ? null : (stock.results?.rows ?? null);
  const stockPicked = stockRows?.find((r) => r.id === stockPickedId) ?? ai?.rows?.find((r) => r.id === stockPickedId) ?? null;

  const current: Current | null =
    source === "facturas" || source === "servicios"
      ? picked && {
          label: picked.code || picked.name,
          productName: picked.name,
          tdrName: picked.tdrName ?? undefined,
          codes: [picked.code, picked.sku ?? "", ...picked.partNumbers].filter(Boolean),
          lots: picked.lots,
          inStock: picked.inStock,
          purchaseLineId: picked.id,
          available: picked.available,
        }
      : source === "bodega" && stockPicked ? {
          label: stockPicked.sku || stockPicked.partNumbers[0] || stockPicked.name,
          productName: stockPicked.name,
          tdrName: stockPicked.tdrName ?? undefined,
          codes: [stockPicked.sku ?? "", ...stockPicked.partNumbers].filter(Boolean),
          lots: stockPicked.lots.map((l) => ({ id: l.id, remaining: l.remaining })),
          inStock: stockPicked.onHand,
          available: 0,
        } : null;

  // El borrador vale solo para este producto y esta línea; al cambiar de uno u otra vuelve a su valor inicial.
  const nameKey = (target: { id: string }) => `${current?.purchaseLineId ?? current?.label ?? ""}|${target.id}`;
  const listNameFor = (target: { id: string; description?: string }) =>
    nameDraft?.key === nameKey(target) ? nameDraft.text : (current?.tdrName ?? target.description ?? current?.productName ?? "");
  const setListName = (target: { id: string }, text: string) => setNameDraft({ key: nameKey(target), text });

  // Abre el panel para una línea de la tabla: lo primero que se ve es lo que ya tiene asignado.
  function show() {
    setOpen(true);
    setSourceState("asignados");
    setReview(null);
    // Cada línea que se abre empieza con el buscador vacío: lo buscado para la anterior no se arrastra.
    clearSearch();
  }

  function clearSearch() {
    setStockQ("");
    stock.clear();
    setAi(null);
  }

  function hide() {
    setOpen(false);
    unpick();
    // Lo buscado en el panel no se guarda: al cerrarlo (y volver a abrirlo) el buscador de la bodega empieza vacío.
    clearSearch();
  }

  function unpick() {
    setPickedId(null);
    setStockPickedId(null);
    setQty("");
  }

  function setSource(next: Source) {
    setSourceState(next);
    setReview(null);
    unpick();
    if (next === "facturas") {
      void loadInvoices();
      // La factura elegida se descartó al cambiar algo en otra pestaña: se vuelven a pedir sus líneas.
      if (selectedInvoice.current && lines === null) void loadInvoiceLines(selectedInvoice.current);
    }
    if (next === "bodega") void loadStockSummary();
    if (next === "servicios") void loadServices();
  }

  // Primera página con el filtro dado. `keep`: tras asignar, se vuelve a pedir lo que ya se veía (hasta 100) para no perder lo cargado.
  async function loadServices(force = false, filter = servicesFilter, keep = 0): Promise<void> {
    if (services !== null && !force) return;
    const request = ++servicesRequest.current;
    setServicesError("");
    if (!keep) setServices(null);
    try {
      const page = await getContractServices(org, contractId, { offset: 0, limit: Math.min(Math.max(keep, 30), 100), ...filter });
      if (request !== servicesRequest.current) return;
      setServices(page.rows);
      setServicesNext(page.next);
    } catch {
      if (request === servicesRequest.current) setServicesError("No se pudieron cargar los servicios.");
    }
  }

  function filterServices(next: { q: string; onlyAvailable: boolean }) {
    setServicesFilter(next);
    void loadServices(true, next);
  }

  async function moreServices() {
    if (servicesNext === null || servicesMoreLoading) return;
    const request = servicesRequest.current;
    setServicesMoreLoading(true);
    try {
      const page = await getContractServices(org, contractId, { offset: servicesNext, limit: 30, ...servicesFilter });
      if (request !== servicesRequest.current) return;
      setServices((rows) => [...(rows ?? []), ...page.rows.filter((r) => !rows?.some((x) => x.id === r.id))]);
      setServicesNext(page.next);
    } catch {
      if (request === servicesRequest.current) toast.error("No se pudieron cargar más servicios.");
    } finally {
      setServicesMoreLoading(false);
    }
  }

  function pick(line: InvoiceLine | null) {
    setPickedId(line?.id ?? null);
    setQty("");
  }

  function pickStock(row: StockResult | null) {
    setStockPickedId(row?.id ?? null);
    setQty("");
  }

  // Pide a la IA productos de la bodega que sirvan para la línea. Una respuesta atrasada no pisa a una más nueva.
  async function suggestWithAi(line: { id: string; description: string; reference: string; partNumber: string; internalCode: string; unit: string }) {
    const request = ++aiRequest.current;
    setStockPickedId(null);
    setAi({ lineId: line.id, loading: true });
    const res = await suggestStockForLine(org, line).catch(() => ({ error: "No se pudo sugerir productos. Inténtalo de nuevo." }) as { rows?: StockSuggestion[]; note?: string; error?: string });
    if (request === aiRequest.current) setAi({ lineId: line.id, loading: false, ...res });
  }

  function searchStockText(value: string) {
    setStockQ(value);
    setStockPickedId(null);
    if (value.trim()) stock.run(value);
    else stock.clear();
  }

  function loadInvoices(force = false): Promise<void> {
    if (invoicesRequest.current) return invoicesRequest.current;
    if (invoices !== null && !force) return Promise.resolve();
    setInvoiceError("");
    const request = listContractInvoices(contractId).then(setInvoices).catch(() => {
      setInvoiceError("No se pudieron cargar las facturas.");
    }).finally(() => { invoicesRequest.current = null; });
    invoicesRequest.current = request;
    return request;
  }

  function loadStockSummary(force = false): Promise<void> {
    if (summaryRequest.current) return summaryRequest.current;
    if (stockSummary !== null && !force) return Promise.resolve();
    setStockSummaryError("");
    const request = getStockSummary(org).then((summary) => {
      if (!summary) throw new Error("unavailable");
      setStockSummary(summary);
    }).catch(() => { setStockSummaryError("No se pudo cargar el resumen de bodega."); })
      .finally(() => { summaryRequest.current = null; });
    summaryRequest.current = request;
    return request;
  }

  async function loadInvoiceLines(id: string) {
    if (id !== selectedInvoice.current) return;
    const request = ++invoiceRequest.current;
    setInvoiceLinesError("");
    setLines(null);
    try {
      const rows = await getInvoiceLines(org, contractId, id);
      if (request === invoiceRequest.current) setLines(rows);
    } catch {
      if (request === invoiceRequest.current) setInvoiceLinesError("No se pudieron cargar los productos de la factura.");
    }
  }

  async function chooseInvoice(id: string) {
    selectedInvoice.current = id;
    invoiceRequest.current++;
    setInvoiceId(id);
    setInvoiceLinesError("");
    setReview(null);
    unpick();
    setLines(null);
    if (id) await loadInvoiceLines(id);
  }

  // Vuelve a pedir lo que cambió. Las acciones del servidor salen de una en una (Next las encola), así que solo se pide lo de la
  // pestaña visible; lo demás se descarta y se pide al entrar. Así no se hace esperar al siguiente clic.
  async function reload() {
    setVersion((v) => v + 1);
    // Las existencias de lo sugerido cambiaron: se vuelve a pedir si hace falta.
    aiRequest.current++;
    setAi(null);
    const shown = sourceRef.current;
    const work: Promise<unknown>[] = [];
    if (shown === "facturas") {
      if (selectedInvoice.current) work.push(loadInvoiceLines(selectedInvoice.current));
      if (invoices !== null) work.push(loadInvoices(true));
    } else {
      invoiceRequest.current++;
      setLines(null);
      setInvoices(null);
    }
    if (shown === "bodega") {
      if (stockQ.trim()) stock.run(stockQ, 0);
      if (stockSummary !== null) work.push(loadStockSummary(true));
    } else {
      setStockQ("");
      stock.clear();
      setStockSummary(null);
    }
    if (shown === "servicios") {
      if (services !== null) work.push(loadServices(true, servicesFilter, services.length));
    } else {
      servicesRequest.current++;
      setServices(null);
    }
    await Promise.all(work);
  }

  // Botón «Actualizar»: la tabla de la página y el panel. Tras asignar no hace falta redibujar la página: la propia acción del
  // servidor ya la trae al día (revalidatePath), así que ahí se usa `reload`.
  async function refresh() {
    router.refresh();
    await reload();
  }

  // Asigna lo elegido a una línea del proceso. Sin cantidad escrita toma lo que falte o lo que haya, el menor.
  // «bodega» usa unidades que ya están en la bodega (lote más barato primero); «llegar» reserva lo que viene en la
  // factura. Si algo falla a medias se deshace lo ya hecho.
  async function assignImpl(target: { id: string; open: number; description?: string }, how?: How, rename = true): Promise<boolean> {
    if (!current || busy) return false;
    const h: How = how ?? (current.inStock > 0 ? "bodega" : "llegar");
    const room = h === "bodega" ? current.inStock : current.available;
    const asked = qty.trim() ? parseDecimal(qty) : null;
    const n = asked ?? Math.min(room, target.open);
    if (!n || n <= 0) {
      toast.error(room <= 0 ? "No quedan unidades por cubrir de esta forma." : "Escribe una cantidad válida, con máximo 2 decimales.");
      return false;
    }
    if (n > room) {
      toast.error(`Solo quedan ${room} ${h === "bodega" ? "en la bodega" : "por llegar"}.`);
      return false;
    }
    setBusy(true);
    const ids: string[] = [];
    // La fila de la línea cambia ya; si algo falla, vuelve a como estaba.
    const revert = hooks?.assigning?.(target.id, { qty: n, how: h, name: current.productName, code: current.label });
    const fail = async (message: string) => {
      revert?.();
      if (ids.length) await undoMatches(org, contractId, ids);
      toast.error(message);
      setBusy(false);
      return false as const;
    };
    if (h === "bodega") {
      let left = n;
      for (const lot of current.lots) {
        if (left <= 0) break;
        const take = Math.min(left, lot.remaining);
        const r = await reserveStock(org, contractId, target.id, lot.id, String(take));
        if (r?.error || !r?.id) return fail(r?.error ?? "No se pudo asignar.");
        ids.push(r.id);
        left -= take;
      }
    } else {
      const r = await assignPurchase(org, contractId, current.purchaseLineId!, target.id, String(n));
      if (r?.error || !r?.id) return fail(r?.error ?? "No se pudo reservar.");
      ids.push(r.id);
    }
    // Si el nombre de la línea cambió (Nombre TDR o editado a mano), la línea de la lista se actualiza.
    const newName = listNameFor(target).trim();
    if (rename && newName && target.description !== undefined && newName !== target.description.trim()) {
      const renamed = await renameLine(org, contractId, target.id, newName);
      if (renamed?.error) toast.error(`Se asignó, pero no se pudo cambiar el nombre: ${renamed.error}`);
    }
    toast.success(`${h === "bodega" ? "Asignadas" : "Reservadas"} ${n} · ${current.label}`, {
      action: {
        label: "Deshacer",
        onClick: async () => {
          const undone = await undoMatches(org, contractId, ids);
          if (undone?.error) return void toast.error(undone.error);
          await reload();
        },
      },
    });
    setQty("");

    // La línea del proceso queda servida: se suelta lo elegido y el panel queda libre al instante; lo que muestra
    // (facturas, existencias, tabla) se vuelve a pedir por detrás. El servidor revalida las cantidades en cada asignación.
    unpick();
    setBusy(false);
    void reload().catch(() => toast.error("No se pudo actualizar la pantalla. Recárgala."));
    return true;
  }

  async function propose() {
    if (!invoiceId || proposing) return;
    const request = invoiceRequest.current;
    setProposing(true);
    unpick();
    try {
      const r = await proposeMatches(org, contractId, invoiceId);
      if (request !== invoiceRequest.current) return;
      if (!r.proposals.length) {
        toast.info("Ninguna línea de la factura coincide por número de parte con una línea pendiente del proceso.");
        return;
      }
      setReview({ proposals: r.proposals, unmatched: r.unmatched, skipped: new Set() });
    } catch {
      if (request === invoiceRequest.current) toast.error("No se pudieron buscar coincidencias. Inténtalo de nuevo.");
    } finally { setProposing(false); }
  }

  function toggleProposal(key: string) {
    setReview((r) => {
      if (!r) return r;
      const skipped = new Set(r.skipped);
      if (!skipped.delete(key)) skipped.add(key);
      return { ...r, skipped };
    });
  }

  // Cubre de una vez todo lo que quedó marcado; si algo falla no se cubre nada.
  async function applyReviewImpl() {
    if (!review || busy) return;
    const chosen = review.proposals.filter((p) => !review.skipped.has(p.key));
    if (!chosen.length) return;
    setBusy(true);
    const res = await applyMatches(
      org,
      contractId,
      chosen.map((p) => ({ purchaseLineId: p.purchaseLineId, targetId: p.targetId, qty: p.qty, lotId: p.lotId })),
    );
    if (res.error || !res.ids) {
      toast.error(res.error ?? "No se pudo asignar.");
      setBusy(false);
      return;
    }
    const ids = res.ids;
    toast.success(`Cubiertas ${chosen.length} ${chosen.length === 1 ? "línea" : "líneas"}`, {
      action: {
        label: "Deshacer",
        onClick: async () => {
          const undone = await undoMatches(org, contractId, ids);
          if (undone.error) return void toast.error(undone.error);
          await reload();
        },
      },
    });
    setReview(null);
    try {
      await reload();
    } finally {
      setBusy(false);
    }
  }

  // Sin línea abierta: crea la línea en la lista con el producto elegido (nombre TDR o el editado) y le asigna lo elegido.
  // Si la asignación falla, la línea recién creada se quita para no dejar filas vacías.
  const adding = useRef(false);
  async function addImpl(listId: string, how?: How) {
    if (!current || busy || adding.current) return;
    const h: How = how ?? (current.inStock > 0 ? "bodega" : "llegar");
    const room = h === "bodega" ? current.inStock : current.available;
    const asked = qty.trim() ? parseDecimal(qty) : null;
    const n = asked ?? room;
    if (!n || n <= 0) {
      toast.error(room <= 0 ? "No hay unidades disponibles de esta forma." : "Escribe una cantidad válida, con máximo 2 decimales.");
      return;
    }
    if (n > room) {
      toast.error(`Solo quedan ${room} ${h === "bodega" ? "en la bodega" : "por llegar"}.`);
      return;
    }
    const description = listNameFor({ id: NEW_LINE, description: current.productName }).trim();
    adding.current = true;
    try {
      const created = await addLineForProduct(org, contractId, listId, { partNumber: current.codes[0] ?? "", description, quantity: n });
      if (created.error || !created.id) {
        toast.error(created.error ?? "No se pudo crear la línea.");
        return;
      }
      const ok = await assignImpl({ id: created.id, open: n, description }, h, false);
      if (!ok) {
        await removeLine(org, contractId, created.id);
        await reload();
        return;
      }
      setNameDraft(null);
    } finally {
      adding.current = false;
      setBusy(false);
    }
  }

  // Toda la factura a una lista: crea una línea por cada producto con unidades libres (código, nombre TDR o de la factura, cantidad
  // completa) y las cubre juntas, primero con lo que ya llegó y luego con lo que viene. Si algo falla, se quitan las líneas creadas.
  async function addAllImpl(listId: string, fromInvoice?: string) {
    if (busy || adding.current) return;
    adding.current = true;
    setBusy(true);
    setBulk({ text: "Cargando la factura…", done: 0, total: 0 });
    let source = lines;
    if (fromInvoice) {
      try {
        source = await getInvoiceLines(org, contractId, fromInvoice);
      } catch {
        toast.error("No se pudieron cargar los productos de la factura.");
        adding.current = false;
        setBusy(false);
        setBulk(null);
        return;
      }
    }
    const todo = (source ?? []).filter((l) => l.free > 0);
    if (!todo.length) {
      toast.info("Toda la factura ya está cubierta.");
      adding.current = false;
      setBusy(false);
      setBulk(null);
      return;
    }
    setBulk({ text: "Creando las líneas", done: 0, total: todo.length });
    const created: { id: string; line: InvoiceLine }[] = [];
    const rollback = async () => {
      for (const c of created) await removeLine(org, contractId, c.id);
      await reload();
    };
    try {
      for (const l of todo) {
        const r = await addLineForProduct(org, contractId, listId, {
          partNumber: l.code || l.sku || l.partNumbers[0] || "",
          description: (l.tdrName || l.name).trim(),
          quantity: l.free,
        });
        if (r.error || !r.id) {
          await rollback();
          toast.error(`${l.code || l.name}: ${r.error ?? "no se pudo crear la línea."}`);
          return;
        }
        created.push({ id: r.id, line: l });
        setBulk({ text: "Creando las líneas", done: created.length, total: todo.length });
      }
      setBulk({ text: "Asignando las unidades", done: todo.length, total: todo.length });
      const items: { purchaseLineId: string; targetId: string; qty: number; lotId?: string }[] = [];
      for (const c of created) {
        let left = c.line.free;
        for (const lot of c.line.lots) {
          if (left <= 0) break;
          const take = Math.min(left, lot.remaining);
          if (take > 0) items.push({ purchaseLineId: c.line.id, targetId: c.id, qty: take, lotId: lot.id });
          left -= Math.max(0, take);
        }
        if (left > 0) items.push({ purchaseLineId: c.line.id, targetId: c.id, qty: left });
      }
      const res = await applyMatches(org, contractId, items);
      if (res.error || !res.ids) {
        await rollback();
        toast.error(res.error ?? "No se pudo asignar la factura.");
        return;
      }
      const ids = res.ids;
      const lineIds = created.map((c) => c.id);
      toast.success(`Factura asignada: ${created.length} ${created.length === 1 ? "línea" : "líneas"}`, {
        action: {
          label: "Deshacer",
          onClick: async () => {
            const undone = await undoMatches(org, contractId, ids);
            if (undone?.error) return void toast.error(undone.error);
            for (const id of lineIds) await removeLine(org, contractId, id);
            await reload();
          },
        },
      });
      unpick();
      await reload();
    } catch {
      await rollback().catch(() => {});
      toast.error("No se pudo asignar la factura. Inténtalo de nuevo.");
    } finally {
      adding.current = false;
      setBusy(false);
      setBulk(null);
    }
  }

  // Pide confirmar y, si se acepta, asigna: a una línea abierta o creando la línea en la lista.
  function requestAssign(target: { id: string; open: number; description?: string; addToListId?: string }, how?: How) {
    if (!current || busy) return;
    const h: How = how ?? (current.inStock > 0 ? "bodega" : "llegar");
    const room = h === "bodega" ? current.inStock : current.available;
    const asked = qty.trim() ? parseDecimal(qty) : null;
    const n = asked ?? (target.addToListId ? room : Math.min(room, target.open));
    const text = `${h === "bodega" ? "Asignar" : "Reservar"} ${n && n > 0 ? n : ""} ${n && n > 0 ? "de " : ""}«${current.label}»${target.addToListId ? " en una línea nueva de la lista" : " a esta línea"}.`.replace(/\s+/g, " ");
    setAskAssign({ text, go: () => void (target.addToListId ? addImpl(target.addToListId, how) : assign(target, how)) });
  }

  // Si una petición falla (red, servidor), el panel no queda bloqueado en "ocupado". No actúan si ya hay una en curso.
  async function assign(target: { id: string; open: number; description?: string }, how?: How) {
    if (busy) return;
    try {
      await assignImpl(target, how);
    } finally {
      setBusy(false);
    }
  }
  async function applyReview() {
    if (busy) return;
    try {
      await applyReviewImpl();
    } finally {
      setBusy(false);
    }
  }

  return {
    org,
    open,
    show,
    hide,
    source,
    setSource,
    invoices,
    invoiceError,
    invoiceLinesError,
    loadInvoices,
    invoiceId,
    chooseInvoice,
    lines,
    services,
    servicesError,
    loadServices,
    servicesFilter,
    filterServices,
    servicesMore: servicesNext !== null,
    servicesMoreLoading,
    moreServices,
    picked,
    pick,
    stockQ,
    searchStockText,
    stockRows,
    stockMore: stock.results?.more ?? false,
    stockLoading: stock.loading,
    stockError: stock.error,
    stockSummaryError,
    loadStockSummary,
    stockSummary,
    stockPicked,
    pickStock,
    ai,
    suggestWithAi,
    current,
    unpick,
    qty,
    setQty,
    busy,
    assign,
    addToList: addImpl,
    addAll: addAllImpl,
    requestAssign,
    askAssign,
    clearAskAssign: () => setAskAssign(null),
    bulk,
    listNameFor,
    setListName,
    review,
    proposing,
    propose,
    toggleProposal,
    applyReview,
    cancelReview: () => setReview(null),
    version,
    refresh,
  };
}

export type Reconcile = ReturnType<typeof useReconcile>;
