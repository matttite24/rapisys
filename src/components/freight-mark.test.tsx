// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FreightMark } from "@/components/freight-mark";
import { freightKindOf } from "@/lib/freight";

afterEach(cleanup);

it("reconoce de dónde viene el transporte", () => {
  expect(freightKindOf(false, false)).toBeNull();
  expect(freightKindOf(true, false)).toBe("invoice");
  expect(freightKindOf(false, true)).toBe("apart");
  expect(freightKindOf(true, true)).toBe("both");
});

it("sin transporte no muestra nada; con transporte avisa cómo y cuánto afecta el costo final", () => {
  const { container, rerender } = render(<FreightMark kind={null} />);
  expect(container.textContent).toBe("");
  rerender(<FreightMark kind="apart" cents={11500} />);
  const mark = screen.getByText("Transporte").closest("[data-freight]")!;
  expect(mark.getAttribute("data-freight")).toBe("apart");
  expect(mark.getAttribute("aria-label")).toMatch(/aparte de la factura[\s\S]*115,00[\s\S]*costo final/);
});
