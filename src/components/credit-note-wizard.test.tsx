// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }), usePathname: () => "/" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const createCreditNote = vi.fn();
const matchCreditNoteXml = vi.fn();
vi.mock("@/lib/credit-note-actions", () => ({
  createCreditNote: (...a: unknown[]) => createCreditNote(...a),
  matchCreditNoteXml: (...a: unknown[]) => matchCreditNoteXml(...a),
  listSupplierInvoices: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/quotation-actions", () => ({ searchQuoteSuppliers: vi.fn().mockResolvedValue([]) }));
import { CreditNoteWizard } from "./credit-note-wizard";

const XML = `<notaCredito id="comprobante"><infoTributaria><razonSocial>MEGAPARTS SA</razonSocial><ruc>0992219637001</ruc><claveAcceso>K</claveAcceso><codDoc>04</codDoc>
<estab>001</estab><ptoEmi>002</ptoEmi><secuencial>000001089</secuencial></infoTributaria>
<infoNotaCredito><fechaEmision>14/09/2026</fechaEmision><identificacionComprador>1600412769001</identificacionComprador><codDocModificado>01</codDocModificado>
<numDocModificado>001-001-000043529</numDocModificado><totalSinImpuestos>205.22</totalSinImpuestos><valorModificacion>236.00</valorModificacion>
<motivo>POR DEVOLUCION DE REPUESTOS</motivo></infoNotaCredito></notaCredito>`;
const file = () => new File([XML], "nc.xml", { type: "text/xml" });
// jsdom no trae File.text() en todas las versiones.
Object.defineProperty(File.prototype, "text", { configurable: true, value: function (this: File) { return new Promise<string>((r) => { const f = new FileReader(); f.onload = () => r(String(f.result)); f.readAsText(this); }); } });

beforeEach(() => { createCreditNote.mockReset().mockResolvedValue({ ok: true }); matchCreditNoteXml.mockReset(); });
afterEach(cleanup);

it("ofrece manual o importar XML al abrir", () => {
  render(<CreditNoteWizard org="o" open onOpenChange={() => {}} />);
  expect(screen.getByRole("button", { name: /Manual/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Importar XML/ })).toBeTruthy();
});

it("con el XML llena la nota y llega a la revisión con la factura de origen", async () => {
  matchCreditNoteXml.mockResolvedValue({
    supplier: { id: "s1", name: "MEGAPARTS SA", ruc: "0992219637001" },
    origin: { id: "p1", number: "001-001-000043529", purchased_on: "2026-08-31", contract_code: "C-1", total_cents: 50000 },
    duplicate: false,
  });
  const { container } = render(<CreditNoteWizard org="o" open onOpenChange={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Importar XML/ }));
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file()] } });
  await waitFor(() => expect(screen.getByRole("button", { name: "Guardar nota de crédito" })).toBeTruthy());
  expect(matchCreditNoteXml).toHaveBeenCalledWith("o", { supplierRuc: "0992219637001", supplierNames: ["MEGAPARTS SA"], number: "001-002-000001089", originNumber: "001-001-000043529" });
  expect(screen.getByText("001-002-000001089")).toBeTruthy();
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("p1");
  expect(container.ownerDocument.body.textContent).toContain("236");
  fireEvent.click(screen.getByRole("button", { name: "Guardar nota de crédito" }));
  await waitFor(() => expect(createCreditNote).toHaveBeenCalled());
  const fd = createCreditNote.mock.calls[0][1] as FormData;
  expect(fd.get("supplier_id")).toBe("s1");
  expect(fd.get("number")).toBe("001-002-000001089");
  expect(fd.get("amount")).toBe("236.00");
  expect(fd.get("issued_on")).toBe("2026-09-14");
  expect(fd.get("purchase_id")).toBe("p1");
  expect(fd.get("notes")).toBe("POR DEVOLUCION DE REPUESTOS");
  expect(JSON.parse(String(fd.get("xml_info")))).toMatchObject({ accessKey: "K", originNumber: "001-001-000043529" });
});

it("si el proveedor no está en el sistema, lo crea al guardar con el nombre y el RUC del XML", async () => {
  matchCreditNoteXml.mockResolvedValue({ supplier: null, origin: null, duplicate: false });
  render(<CreditNoteWizard org="o" open onOpenChange={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Importar XML/ }));
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file()] } });
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("se creará al guardar"));
  expect(screen.getByRole("status").textContent).toContain("0992219637001");
  fireEvent.click(screen.getByRole("button", { name: "Guardar nota de crédito" }));
  await waitFor(() => expect(createCreditNote).toHaveBeenCalled());
  const fd = createCreditNote.mock.calls[0][1] as FormData;
  expect(fd.get("supplier_id")).toBe("");
  expect(fd.get("new_supplier_name")).toBe("MEGAPARTS SA");
  expect(fd.get("new_supplier_ruc")).toBe("0992219637001");
});

it("avisa cuando detecta al proveedor por nombre", async () => {
  matchCreditNoteXml.mockResolvedValue({ supplier: { id: "s1", name: "MEGAPARTS SA", ruc: null }, how: "name", origin: null, duplicate: false });
  render(<CreditNoteWizard org="o" open onOpenChange={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Importar XML/ }));
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file()] } });
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("por su nombre"));
});

it("desde la ficha de otro proveedor rechaza la nota", async () => {
  matchCreditNoteXml.mockResolvedValue({ supplier: { id: "s1", name: "MEGAPARTS SA" }, origin: null, duplicate: false });
  render(<CreditNoteWizard org="o" open supplier={{ id: "s2", name: "OTRO SA" }} onOpenChange={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Importar XML/ }));
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file()] } });
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("no de OTRO SA"));
});
