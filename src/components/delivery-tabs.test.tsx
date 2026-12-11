// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DeliveryTabs } from "./delivery-tabs";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/org/contratos/c/entregas" }));

afterEach(() => { cleanup(); router.replace.mockClear(); });

describe("DeliveryTabs", () => {
  it("marca la vista activa y muestra su contenido", () => {
    render(<DeliveryTabs active="lista"><p>contenido</p></DeliveryTabs>);
    expect(screen.getByRole("tab", { name: "Resumen" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: /Lista detallada/ }).getAttribute("aria-selected")).toBe("false");
    expect(screen.getByText("contenido")).toBeTruthy();
  });

  it("al cambiar a la lista completa pide ?vista=completa y al volver quita los filtros", () => {
    const { rerender } = render(<DeliveryTabs active="lista"><p>a</p></DeliveryTabs>);
    fireEvent.click(screen.getByRole("tab", { name: /Lista detallada/ }));
    expect(router.replace).toHaveBeenCalledWith("/org/contratos/c/entregas?vista=completa", { scroll: false });
    rerender(<DeliveryTabs active="completa"><p>b</p></DeliveryTabs>);
    fireEvent.click(screen.getByRole("tab", { name: "Resumen" }));
    expect(router.replace).toHaveBeenLastCalledWith("/org/contratos/c/entregas", { scroll: false });
  });
});
