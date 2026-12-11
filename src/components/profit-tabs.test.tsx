// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/org/contratos/c1/revision",
}));
vi.mock("@/components/filter-pending", () => ({
  NavPending: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PendingSwap: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useNavRun: () => (fn: () => void) => fn(),
}));
vi.mock("@/components/page-shortcuts", () => ({ PageFigures: () => null }));
vi.mock("@/components/table-skeleton", () => ({ FiguresSkeleton: () => null, TableSkeleton: () => null }));

import { ProfitTabs } from "./profit-tabs";

const D1 = "11111111-1111-1111-1111-111111111111";
const D2 = "22222222-2222-2222-2222-222222222222";
const openable = [{ id: D1, label: "ENT-001" }, { id: D2, label: "ENT-002" }];
const tabs = [{ key: "consolidado", label: "Entregas" }];

function view(activeKey: string) {
  return (
    <ProfitTabs tabs={tabs} activeKey={activeKey} scope="c1" openable={openable} figures={[]}>
      <p>contenido</p>
    </ProfitTabs>
  );
}

describe("ProfitTabs", () => {
  beforeEach(() => {
    localStorage.clear();
    replace.mockClear();
  });
  afterEach(cleanup);

  it("la entrega abierta se suma como pestaña junto a la lista", () => {
    render(view(D1));
    expect(screen.getByRole("tab", { name: /Entregas/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /ENT-001/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /ENT-001/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("las entregas abiertas se recuerdan al volver a la lista", () => {
    const { rerender } = render(view(D1));
    rerender(view(D2));
    rerender(view("consolidado"));
    expect(screen.getByRole("tab", { name: /ENT-001/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /ENT-002/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Entregas/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("cerrar la pestaña activa vuelve a la lista y la quita", () => {
    render(view(D1));
    fireEvent.click(screen.getByRole("button", { name: /Quitar.*ENT-001/i }));
    expect(replace).toHaveBeenCalledWith("/org/contratos/c1/revision?pestana=consolidado", { scroll: false });
    expect(screen.queryByRole("tab", { name: /ENT-001/ })).toBeNull();
  });

  it("la lista no se puede cerrar", () => {
    render(view(D1));
    expect(screen.queryByRole("button", { name: /Quitar.*Entregas/i })).toBeNull();
  });

  it("ignora entregas guardadas que ya no existen", () => {
    localStorage.setItem("rapisys.open-tabs.c1", `${D1},33333333-3333-3333-3333-333333333333`);
    render(view("consolidado"));
    expect(screen.getByRole("tab", { name: /ENT-001/ })).toBeTruthy();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
  });
});
