// Lector de notas de crédito electrónicas del SRI (Ecuador, codDoc 04). Función pura, como `parseSriXml`: recibe el texto del XML y
// devuelve los datos que usa el asistente de notas de crédito, o un motivo de rechazo. El archivo es externo: todo se trata como datos.
import { MAX_XML_BYTES, clip, first, parseXml, toCents } from "@/lib/sri-xml";

export type SriCreditNote = {
  accessKey: string;
  authorization: string; // vacío si el comprobante no vino autorizado
  authorizedAt: string;
  supplier: { ruc: string; name: string };
  buyer: { ruc: string; name: string };
  number: string; // 001-002-000001089
  date: string; // aaaa-mm-dd
  subtotalCents: number; // totalSinImpuestos
  // valorModificacion: el total con IVA de la nota. Manda sobre la suma de las líneas (el SRI redondea el IVA sobre la base).
  totalCents: number;
  reason: string; // motivo
  // Factura que corrige (solo si es una factura, codDocModificado 01).
  origin: { number: string; date: string } | null;
};

export type SriCreditNoteResult = { ok: true; note: SriCreditNote } | { ok: false; error: string };

const isoOf = (s: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
};

export function parseSriCreditNote(text: string): SriCreditNoteResult {
  if (text.length > MAX_XML_BYTES) return { ok: false, error: "El archivo es demasiado grande (máximo 2 MB)." };
  const not = { ok: false as const, error: "El archivo no es un XML de nota de crédito válido." };

  let doc = parseXml(text.replace(/^﻿/, ""));
  if (!doc) return not;

  // Autorizado: la nota viene como texto dentro de <comprobante>; hay que leerla otra vez.
  let authorization = "";
  let authorizedAt = "";
  if (doc.documentElement.localName === "autorizacion") {
    const estado = first(doc, "estado");
    if (estado && estado !== "AUTORIZADO") return { ok: false, error: `La nota de crédito no está autorizada (estado: ${clip(estado, 40)}).` };
    authorization = first(doc, "numeroAutorizacion");
    authorizedAt = first(doc, "fechaAutorizacion");
    const inner = first(doc, "comprobante");
    const innerDoc = inner && parseXml(inner);
    if (!innerDoc) return not;
    doc = innerDoc;
  }

  const root = doc.documentElement;
  if (root.localName !== "notaCredito") {
    return { ok: false, error: root.localName === "factura" ? "Este archivo es una factura, no una nota de crédito." : not.error };
  }
  if (first(root, "codDoc") && first(root, "codDoc") !== "04") return { ok: false, error: "Este archivo no es una nota de crédito (codDoc ≠ 04)." };

  const info = root.getElementsByTagName("infoTributaria")[0];
  const nc = root.getElementsByTagName("infoNotaCredito")[0];
  if (!info || !nc) return not;

  const date = isoOf(first(nc, "fechaEmision"));
  const number = [first(info, "estab"), first(info, "ptoEmi"), first(info, "secuencial")].join("-");
  if (!date || !/^\d{3}-\d{3}-\d{9}$/.test(number)) return { ok: false, error: "La nota de crédito no trae fecha o número válidos." };

  const total = Number(first(nc, "valorModificacion"));
  if (!Number.isFinite(total) || total <= 0) return { ok: false, error: "La nota de crédito no trae un valor válido." };

  const originNumber = first(nc, "numDocModificado");
  const isInvoice = first(nc, "codDocModificado") === "01";
  return {
    ok: true,
    note: {
      accessKey: first(info, "claveAcceso"),
      authorization,
      authorizedAt,
      supplier: { ruc: first(info, "ruc"), name: clip(first(info, "razonSocial")) },
      buyer: { ruc: first(nc, "identificacionComprador"), name: clip(first(nc, "razonSocialComprador")) },
      number,
      date,
      subtotalCents: toCents(first(nc, "totalSinImpuestos")),
      totalCents: toCents(String(total)),
      reason: clip(first(nc, "motivo"), 200),
      origin: isInvoice && originNumber ? { number: clip(originNumber, 60), date: isoOf(first(nc, "fechaEmisionDocSustento")) } : null,
    },
  };
}
