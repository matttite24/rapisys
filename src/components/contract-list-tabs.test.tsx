// @vitest-environment jsdom
import React, { Activity, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ListTabs } from "@/components/contract-list-tabs";
import type { ListView } from "@/components/contract-lists-model";

const list = (id: string, name: string) => ({ id, name, unitNumber: "", brand: "", model: "", serial: "", identifier: "" }) as unknown as ListView;
const LISTS = [list("a", "Alfa"), list("b", "Beta"), list("c", "Gamma")];

function show(onSelect = vi.fn(), activeId: string | null = "a", section = "abastecimiento") {
  render(<ListTabs scope="p1" section={section} lists={LISTS} counts={{}} activeId={activeId} onSelect={onSelect} />);
  return onSelect;
}
const names = () => screen.getAllByRole("tab").map((t) => t.textContent?.replace(/\d+$/, "").trim());

describe("pestañas de listas: orden y última lista", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/");
  });
  afterEach(cleanup);

  it("Alt + flecha mueve la pestaña activa y el orden se recuerda", () => {
    show();
    expect(names()).toEqual(["Alfa", "Beta", "Gamma"]);
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight", altKey: true });
    expect(names()).toEqual(["Beta", "Alfa", "Gamma"]);
    expect(localStorage.getItem("rapisys.list-order.p1")).toBe("b,a,c");
    cleanup();
    // Al volver a abrir la pantalla conserva el orden.
    show();
    expect(names()).toEqual(["Beta", "Alfa", "Gamma"]);
  });

  it("al entrar sin lista en la dirección abre la última que se tuvo en esa sección", () => {
    localStorage.setItem("rapisys.last-list.p1.abastecimiento", "c");
    const onSelect = show(vi.fn(), "a");
    expect(onSelect).toHaveBeenCalledWith("c");
  });

  it("una lista pedida en la dirección manda sobre la guardada", () => {
    window.history.replaceState(null, "", "/?lista=a");
    localStorage.setItem("rapisys.last-list.p1.abastecimiento", "c");
    const onSelect = show(vi.fn(), "a");
    expect(onSelect).not.toHaveBeenCalled();
    expect(localStorage.getItem("rapisys.last-list.p1.abastecimiento")).toBe("a");
  });

  it("cada sección recuerda la suya y una lista que ya no existe se ignora", () => {
    localStorage.setItem("rapisys.last-list.p1.listas", "b");
    localStorage.setItem("rapisys.last-list.p1.abastecimiento", "zzz");
    const onSelect = show(vi.fn(), "a", "abastecimiento");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("una lista quitada de la barra no vuelve sola al entrar ni al recargar", () => {
    // Se quitó «Alfa», que es la que el servidor abre por defecto, y la última guardada en la sección también es ella.
    localStorage.setItem("rapisys.hidden-lists.p1", "a");
    localStorage.setItem("rapisys.list-order.p1", "c,b,a");
    localStorage.setItem("rapisys.last-list.p1.abastecimiento", "a");
    const onSelect = show(vi.fn(), "a");
    expect(onSelect).toHaveBeenCalledWith("c");
    cleanup();
    // Ya en «Gamma»: la barra conserva el orden guardado y no trae «Alfa».
    show(vi.fn(), "c");
    expect(names()).toEqual(["Gamma", "Beta"]);
  });

  it("cerrar una pestaña la mantiene cerrada al volver, y abrirla la mantiene abierta", () => {
    show(vi.fn(), "a");
    fireEvent.click(screen.getByRole("button", { name: "Quitar «Beta» de la barra" }));
    expect(names()).toEqual(["Alfa", "Gamma"]);
    cleanup();
    show(vi.fn(), "a");
    expect(names()).toEqual(["Alfa", "Gamma"]);
    // Elegirla en «Todas las listas» la devuelve a la barra, y ahí se queda.
    fireEvent.click(screen.getByRole("button", { name: /Ver todas las listas/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Beta/ }));
    cleanup();
    show(vi.fn(), "a");
    expect(names()).toEqual(["Alfa", "Beta", "Gamma"]);
  });

  it("la lista abierta por defecto no muestra una pestaña quitada; un enlace a ella sí la devuelve", () => {
    localStorage.setItem("rapisys.hidden-lists.p1", "a");
    const onSelect = show(vi.fn(), "a");
    expect(names()).toEqual(["Beta", "Gamma"]);
    expect(onSelect).toHaveBeenCalledWith("b");
    cleanup();
    window.history.replaceState(null, "", "/?lista=a");
    show(vi.fn(), "a");
    expect(names()).toEqual(["Alfa", "Beta", "Gamma"]);
    expect(localStorage.getItem("rapisys.hidden-lists.p1")).toBeNull();
  });

  it("una favorita va siempre primero y se recuerda", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Marcar «Gamma» como favorita" }));
    expect(names()).toEqual(["Gamma", "Alfa", "Beta"]);
    cleanup();
    show(vi.fn(), "c");
    expect(names()).toEqual(["Gamma", "Alfa", "Beta"]);
    fireEvent.click(screen.getByRole("button", { name: "Quitar «Gamma» de favoritas" }));
    expect(names()).toEqual(["Alfa", "Beta", "Gamma"]);
  });

  it("al volver a una pantalla que Next dejó oculta (Activity) restaura la última lista otra vez", async () => {
    localStorage.setItem("rapisys.last-list.p1.abastecimiento", "c");
    const onSelect = vi.fn();
    const ui = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <ListTabs scope="p1" section="abastecimiento" lists={LISTS} counts={{}} activeId="a" onSelect={onSelect} />
      </Activity>
    );
    const view = render(ui("visible"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    await act(async () => { view.rerender(ui("hidden")); });
    await act(async () => { view.rerender(ui("visible")); });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenLastCalledWith("c");
  });

  it("restaurar no pisa lo guardado, ni en modo estricto ni al volver a dibujar mientras carga", () => {
    localStorage.setItem("rapisys.last-list.p1.abastecimiento", "c");
    const onSelect = vi.fn();
    const ui = (
      <StrictMode>
        <ListTabs scope="p1" section="abastecimiento" lists={LISTS} counts={{}} activeId="a" onSelect={onSelect} />
      </StrictMode>
    );
    const { rerender } = render(ui);
    // La pantalla sigue mostrando la lista del servidor (a) mientras llega la guardada (c), y se dibuja varias veces.
    rerender(ui);
    rerender(ui);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("c");
    expect(localStorage.getItem("rapisys.last-list.p1.abastecimiento")).toBe("c");
  });

  it("elegir una pestaña la guarda para la próxima vez", () => {
    const onSelect = show(vi.fn(), "a");
    fireEvent.click(screen.getByRole("tab", { name: /Gamma/ }));
    expect(onSelect).toHaveBeenCalledWith("c");
    expect(localStorage.getItem("rapisys.last-list.p1.abastecimiento")).toBe("c");
  });

  it("arrastrar una pestaña la sigue al cursor, abre el hueco al pasar el centro de otra y al soltar queda ahí", () => {
    // Cada pestaña mide 100 de ancho, en el orden en que está dibujada (más lo que se haya desplazado con transform).
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const idx = [...(this.parentElement?.children ?? [])].indexOf(this);
      const shift = Number(/translateX\((-?[\d.]+)px\)/.exec(this.style.transform)?.[1] ?? 0);
      const left = idx * 100 + shift;
      return { left, right: left + 100, width: 100, top: 0, bottom: 40, height: 40, x: left, y: 0, toJSON() {} } as DOMRect;
    });
    const onSelect = show(vi.fn(), "a");
    const alfa = screen.getByRole("tab", { name: /Alfa/ });
    const wrapper = alfa.parentElement!;
    fireEvent.pointerDown(alfa, { clientX: 50, button: 0, pointerType: "mouse" });
    fireEvent(window, new MouseEvent("pointermove", { clientX: 130 }));
    // Sigue al cursor (se agarró en x=50 y el cursor va en 130) y aún no pasó el centro de Beta.
    expect(wrapper.style.transform).toBe("translateX(80px)");
    expect(names()).toEqual(["Alfa", "Beta", "Gamma"]);
    fireEvent(window, new MouseEvent("pointermove", { clientX: 160 }));
    // Su centro (160) pasó el de Beta (150): Beta se aparta y Alfa ocupa el segundo lugar, aún bajo el cursor.
    expect(names()).toEqual(["Beta", "Alfa", "Gamma"]);
    expect(wrapper.style.transform).toBe("translateX(10px)");
    expect(localStorage.getItem("rapisys.list-order.p1")).toBeNull();
    fireEvent(window, new MouseEvent("pointerup", { clientX: 160 }));
    expect(wrapper.style.transform).toBe("");
    expect(localStorage.getItem("rapisys.list-order.p1")).toBe("b,a,c");
    expect(names()).toEqual(["Beta", "Alfa", "Gamma"]);
    // El clic que sigue a soltar no cambia de lista.
    fireEvent.click(screen.getAllByRole("tab")[1]);
    expect(onSelect).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("Esc cancela el arrastre y deja el orden como estaba", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const idx = [...(this.parentElement?.children ?? [])].indexOf(this);
      const shift = Number(/translateX\((-?[\d.]+)px\)/.exec(this.style.transform)?.[1] ?? 0);
      const left = idx * 100 + shift;
      return { left, right: left + 100, width: 100, top: 0, bottom: 40, height: 40, x: left, y: 0, toJSON() {} } as DOMRect;
    });
    show();
    fireEvent.pointerDown(screen.getByRole("tab", { name: /Alfa/ }), { clientX: 50, button: 0, pointerType: "mouse" });
    fireEvent(window, new MouseEvent("pointermove", { clientX: 260 }));
    expect(names()).toEqual(["Beta", "Gamma", "Alfa"]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(names()).toEqual(["Alfa", "Beta", "Gamma"]);
    expect(localStorage.getItem("rapisys.list-order.p1")).toBeNull();
    vi.restoreAllMocks();
  });
});
