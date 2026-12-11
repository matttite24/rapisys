// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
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
