// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { claimRightPanel, useOnRightPanelClaimed } from "./use-side-panel";

it("al abrir una columna lateral avisa a la otra y no a sí misma", () => {
  const reconcile = vi.fn();
  const asset = vi.fn();
  renderHook(() => useOnRightPanelClaimed("reconcile", reconcile));
  renderHook(() => useOnRightPanelClaimed("asset", asset));
  claimRightPanel("asset");
  expect(reconcile).toHaveBeenCalledTimes(1);
  expect(asset).not.toHaveBeenCalled();
  claimRightPanel("reconcile");
  expect(asset).toHaveBeenCalledTimes(1);
});
