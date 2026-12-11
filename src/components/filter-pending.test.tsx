// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Table, TableHead, TableHeader, TableRow, TableCell } from "@/components/ui/table";
import { PendingBody } from "@/components/filter-pending";

function List({ empty, rows }: { empty?: React.ReactNode; rows: string[] }) {
  return (
    <Table>
      <TableHeader><TableRow><TableHead>Nombre</TableHead></TableRow></TableHeader>
      <PendingBody cols={1} empty={empty}>
        {rows.map((r) => <TableRow key={r}><TableCell>{r}</TableCell></TableRow>)}
      </PendingBody>
    </Table>
  );
}

describe("PendingBody", () => {
  afterEach(cleanup);
  it("deja la cabecera y muestra el aviso cuando no hay resultados", () => {
    render(<List rows={[]} empty={<p>Nada coincide</p>} />);
    expect(screen.getByText("Nombre")).toBeTruthy();
    expect(screen.getByText("Nada coincide")).toBeTruthy();
  });
  it("muestra las filas con la cabecera", () => {
    render(<List rows={["Ana"]} />);
    expect(screen.getByText("Nombre")).toBeTruthy();
    expect(screen.getByText("Ana")).toBeTruthy();
  });
});

describe("useSlow", () => {
  it("solo se enciende si la espera pasa del umbral y se apaga al terminar", async () => {
    const { renderHook, act } = await import("@testing-library/react");
    const { useSlow } = await import("./filter-pending");
    vi.useFakeTimers();
    try {
      const { result, rerender } = renderHook(({ p }) => useSlow(p, 300), { initialProps: { p: false } });
      expect(result.current).toBe(false);
      rerender({ p: true });
      act(() => void vi.advanceTimersByTime(200));
      expect(result.current).toBe(false);
      act(() => void vi.advanceTimersByTime(150));
      expect(result.current).toBe(true);
      rerender({ p: false });
      expect(result.current).toBe(false);
      // Una respuesta rápida nunca lo enciende.
      rerender({ p: true });
      act(() => void vi.advanceTimersByTime(100));
      rerender({ p: false });
      act(() => void vi.advanceTimersByTime(500));
      expect(result.current).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
