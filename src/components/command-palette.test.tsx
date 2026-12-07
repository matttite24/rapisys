// @vitest-environment jsdom
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/global-search-actions", () => ({ globalSearch: vi.fn(async () => []) }));
import { globalSearch } from "@/lib/global-search-actions";
import { CommandPalette } from "./command-palette";

function Host() {
  const [open, setOpen] = useState(false);
  return <CommandPalette org="org" open={open} onOpenChange={setOpen} />;
}
afterEach(() => { cleanup(); push.mockClear(); });

it("Ctrl+K abre la búsqueda, filtra pantallas y Enter navega", async () => {
  render(<Host />);
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.keyDown(window, { code: "KeyK", ctrlKey: true });
  const input = await screen.findByRole("combobox", { name: "Buscar" });
  fireEvent.change(input, { target: { value: "ajustes" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(push).toHaveBeenCalledTimes(1);
  expect(String(push.mock.calls[0][0])).toMatch(/^\/org\/ajustes/);
});

it("Esc o Ctrl+K de nuevo la cierran", async () => {
  render(<Host />);
  fireEvent.keyDown(window, { code: "KeyK", metaKey: true });
  await screen.findByRole("combobox");
  fireEvent.keyDown(window, { code: "KeyK", metaKey: true });
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("una letra y espacio al empezar elige el filtro y la búsqueda pide solo ese tipo", async () => {
  render(<Host />);
  fireEvent.keyDown(window, { code: "KeyK", ctrlKey: true });
  const input = await screen.findByRole("combobox", { name: "Buscar" });
  fireEvent.change(input, { target: { value: "p laboratorio" } });
  expect(screen.getByRole("tab", { name: "Procesos" }).getAttribute("aria-selected")).toBe("true");
  expect((input as HTMLInputElement).value).toBe("laboratorio");
  await vi.waitFor(() => expect(globalSearch).toHaveBeenCalledWith("org", "laboratorio", "process"), { timeout: 3000 });
});

it("Tab recorre los filtros y Retroceso en vacío vuelve a Todo", async () => {
  render(<Host />);
  fireEvent.keyDown(window, { code: "KeyK", ctrlKey: true });
  const input = await screen.findByRole("combobox", { name: "Buscar" });
  fireEvent.keyDown(input, { key: "Tab" });
  expect(screen.getByRole("tab", { name: "Procesos" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(input, { key: "Backspace" });
  expect(screen.getByRole("tab", { name: "Todo" }).getAttribute("aria-selected")).toBe("true");
});
