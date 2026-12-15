// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ItemImport } from "./item-import";
import { importItems, matchItems } from "@/lib/item-import-actions";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/item-import-actions", () => ({ matchItems: vi.fn(), importItems: vi.fn() }));
vi.mock("@/lib/sheet-actions", () => ({ readSheet: vi.fn() }));
vi.mock("@/components/header-action", () => ({
  HeaderAction: ({ label, onClick }: { label: string; onClick: () => void }) => <button type="button" onClick={onClick}>{label}</button>,
}));
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

const CSV = [
  "INVENTARIO 2026;;;",
  "Nombre;SKU;Código interno;Saldo",
  "Filtro de aceite;F-1;A1;3",
  "Bujía;B-1;;2",
  "Filtro repetido;f-1;;1",
  ";X-9;;0",
].join("\n");

async function upload() {
  render(<ItemImport org="org" />);
  fireEvent.click(screen.getByRole("button", { name: "Importar" }));
  const file = new File([CSV], "items.csv", { type: "text/csv" });
  fireEvent.change(screen.getByLabelText("Archivo a importar"), { target: { files: [file] } });
  await screen.findByRole("radio", { name: "Encabezados en la fila 2" });
}

describe("importar items", () => {
  it("halla los encabezados, concilia columnas, omite lo que existe y lo repetido, e importa el resto", async () => {
    vi.mocked(matchItems).mockResolvedValue({ matches: { 1: { id: "item-b", name: "BUJÍA", sku: "B-1", by: "sku" } } });
    vi.mocked(importItems).mockResolvedValue({ outcomes: [{ i: 0, status: "created", id: "n1" }] });
    await upload();
    expect((screen.getByRole("radio", { name: "Encabezados en la fila 2" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));

    // Columnas: Saldo no se reconoce y queda en «Omitir».
    expect((screen.getByRole("combobox", { name: "Campo para la columna Nombre" }) as HTMLSelectElement).value).toBe("name");
    expect((screen.getByRole("combobox", { name: "Campo para la columna Saldo" }) as HTMLSelectElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Revisar filas" }));

    expect(await screen.findByText("Ya existe")).toBeTruthy();
    expect(matchItems).toHaveBeenCalled();
    expect(screen.getByText("Repetida de la fila 3")).toBeTruthy();
    expect(screen.getByText("Falta el nombre.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Importar 1 item" }));
    await waitFor(() => expect(importItems).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(importItems).mock.calls[0][1];
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ i: 0, mode: "create", name: "FILTRO DE ACEITE", sku: "F-1", internal_code: "A1" });
    expect(await screen.findByText("Creados")).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("las que ya existen se pueden actualizar en bloque y una fila se puede omitir a mano", async () => {
    vi.mocked(matchItems).mockResolvedValue({ matches: { 1: { id: "item-b", name: "BUJÍA", sku: "B-1", by: "sku" } } });
    vi.mocked(importItems).mockResolvedValue({ outcomes: [] });
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.click(screen.getByRole("button", { name: "Revisar filas" }));
    await screen.findByText("Ya existe");
    fireEvent.change(screen.getByRole("combobox", { name: "Qué hacer con los items que ya existen" }), { target: { value: "replace" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Incluir la fila 3" }));
    fireEvent.click(screen.getByRole("button", { name: "Importar 1 item" }));
    await waitFor(() => expect(importItems).toHaveBeenCalled());
    expect(vi.mocked(importItems).mock.calls[0][1]).toEqual([expect.objectContaining({ i: 1, mode: "replace", id: "item-b" })]);
  });

  it("no deja seguir sin la columna del nombre", async () => {
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Campo para la columna Nombre" }), { target: { value: "" } });
    expect((screen.getByRole("button", { name: "Revisar filas" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(document.body).getByText("Falta elegir la columna del nombre.")).toBeTruthy();
  });

  it("si falla la revisión de qué items existen, no deja importar hasta reintentar", async () => {
    vi.mocked(matchItems).mockResolvedValueOnce({ error: "No se pudo revisar." });
    vi.mocked(matchItems).mockResolvedValueOnce({ matches: {} });
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.click(screen.getByRole("button", { name: "Revisar filas" }));
    expect(await screen.findByText(/No se pudo revisar/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /^Importar \d/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect((screen.getByRole("button", { name: /^Importar \d/ }) as HTMLButtonElement).disabled).toBe(false));
  });
});
