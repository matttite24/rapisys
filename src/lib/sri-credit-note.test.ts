// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { parseSriCreditNote } from "@/lib/sri-credit-note";

const nota = (extra = "", codDoc = "04") => `<notaCredito id="comprobante" version="1.1.0">
<infoTributaria><ambiente>2</ambiente><razonSocial>PROVEEDOR DE PRUEBA SA</razonSocial><ruc>0999999999001</ruc>
<claveAcceso>1409202604099999999900120010020000010899173221411</claveAcceso><codDoc>${codDoc}</codDoc>
<estab>001</estab><ptoEmi>002</ptoEmi><secuencial>000001089</secuencial></infoTributaria>
<infoNotaCredito><fechaEmision>14/09/2026</fechaEmision><razonSocialComprador>COMPRADOR SA</razonSocialComprador>
<identificacionComprador>1790000000001</identificacionComprador><codDocModificado>01</codDocModificado>
<numDocModificado>001-001-000043529</numDocModificado><fechaEmisionDocSustento>31/08/2026</fechaEmisionDocSustento>
<totalSinImpuestos>205.22</totalSinImpuestos><valorModificacion>236.00</valorModificacion>${extra}
<motivo>POR DEVOLUCION DE REPUESTOS</motivo></infoNotaCredito>
<detalles><detalle><descripcion>X</descripcion><cantidad>1</cantidad><precioTotalSinImpuesto>205.22</precioTotalSinImpuesto></detalle></detalles></notaCredito>`;

const autorizada = (inner: string, estado = "AUTORIZADO") =>
  `<autorizacion><estado>${estado}</estado><numeroAutorizacion>1409202604</numeroAutorizacion><fechaAutorizacion>2026-09-14T17:20:00-05:00</fechaAutorizacion><comprobante><![CDATA[<?xml version="1.0" encoding="UTF-8"?>${inner}]]></comprobante></autorizacion>`;

describe("parseSriCreditNote", () => {
  it("lee una nota de crédito autorizada", () => {
    const r = parseSriCreditNote(autorizada(nota()));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.note).toMatchObject({
      number: "001-002-000001089", date: "2026-09-14", totalCents: 23600, subtotalCents: 20522, reason: "POR DEVOLUCION DE REPUESTOS",
      supplier: { ruc: "0999999999001" }, authorization: "1409202604", origin: { number: "001-001-000043529", date: "2026-08-31" },
    });
  });
  it("lee la nota sin el sobre de autorización", () => {
    expect(parseSriCreditNote(nota()).ok).toBe(true);
  });
  it("rechaza una nota no autorizada", () => {
    const r = parseSriCreditNote(autorizada(nota(), "NO AUTORIZADO"));
    expect(r).toMatchObject({ ok: false });
  });
  it("rechaza una factura con un mensaje claro", () => {
    const r = parseSriCreditNote(`<factura><infoTributaria><codDoc>01</codDoc></infoTributaria></factura>`);
    expect(r).toEqual({ ok: false, error: "Este archivo es una factura, no una nota de crédito." });
  });
  it("rechaza un archivo que no es XML", () => {
    expect(parseSriCreditNote("hola")).toMatchObject({ ok: false });
  });
  it("sin factura de origen (otro tipo de documento) no inventa una", () => {
    const r = parseSriCreditNote(nota().replace("<codDocModificado>01</codDocModificado>", "<codDocModificado>03</codDocModificado>"));
    expect(r.ok && r.note.origin).toBeNull();
  });
});
