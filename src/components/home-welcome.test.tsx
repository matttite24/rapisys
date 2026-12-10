// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OpenSearchContext } from "@/components/command-palette";
import { HomeWelcome } from "@/components/home-welcome";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("HomeWelcome", () => {
  it("saluda según la hora y por el nombre", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 10, 9, 0) });
    render(<HomeWelcome name="Matt" />);
    expect(screen.getByRole("heading", { name: "Buenos días, Matt" })).toBeTruthy();
    cleanup();
    vi.setSystemTime(new Date(2026, 11, 10, 15, 0));
    render(<HomeWelcome name="Matt" />);
    expect(screen.getByRole("heading", { name: "Buenas tardes, Matt" })).toBeTruthy();
    cleanup();
    vi.setSystemTime(new Date(2026, 11, 10, 22, 0));
    render(<HomeWelcome name="" />);
    expect(screen.getByRole("heading", { name: "Buenas noches" })).toBeTruthy();
  });

  it("el campo grande abre la búsqueda global", async () => {
    const open = vi.fn();
    render(
      <OpenSearchContext.Provider value={open}>
        <HomeWelcome name="Matt" />
      </OpenSearchContext.Provider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Abrir la búsqueda global" }));
    expect(open).toHaveBeenCalledOnce();
  });
});
