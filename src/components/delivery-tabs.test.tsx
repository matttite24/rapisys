// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DeliveryTabs } from "./delivery-tabs";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
const url = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/org/contratos/c/entregas",
  useSearchParams: () => new URLSearchParams(url.search),
}));

afterEach(() => { cleanup(); router.replace.mockClear(); url.search = ""; });

describe("DeliveryTabs", () => {
  it("marca la vista activa (de la dirección) y muestra su contenido", () => {
    render(<DeliveryTabs><p>contenido</p></DeliveryTabs>);
    expect(screen.getByRole("tab", { name: "Resumen" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: /Lista detallada/ }).getAttribute("aria-selected")).toBe("false");
    expect(screen.getByText("contenido")).toBeTruthy();
  });

  it("al cambiar a la lista completa pide ?vista=completa y al volver quita los filtros", () => {
    const { rerender } = render(<DeliveryTabs><p>a</p></DeliveryTabs>);
    fireEvent.click(screen.getByRole("tab", { name: /Lista detallada/ }));
    expect(router.replace).toHaveBeenCalledWith("/org/contratos/c/entregas?vista=completa", { scroll: false });
    url.search = "vista=completa";
    rerender(<DeliveryTabs><p>b</p></DeliveryTabs>);
    expect(screen.getByRole("tab", { name: /Lista detallada/ }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "Resumen" }));
    expect(router.replace).toHaveBeenLastCalledWith("/org/contratos/c/entregas", { scroll: false });
  });

  it("una vista desconocida en la dirección deja la primera", () => {
    url.search = "vista=otra";
    render(<DeliveryTabs><p>x</p></DeliveryTabs>);
    expect(screen.getByRole("tab", { name: "Resumen" }).getAttribute("aria-selected")).toBe("true");
  });
});
