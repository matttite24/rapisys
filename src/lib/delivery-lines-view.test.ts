import { describe, expect, it, vi } from "vitest";
import { loadDeliveryLinesView } from "./delivery-lines-view";

const db = (result: { data?: unknown; error?: { code: string; message: string } | null }) => ({ rpc: vi.fn().mockResolvedValue({ data: null, error: null, ...result }) }) as never;

describe("loadDeliveryLinesView", () => {
  it("arma los productos con su costo final y los activos sin repetir", async () => {
    const view = await loadDeliveryLinesView(db({ data: [{
      line_id: "l1",
      products: [{ id: "p1", name: "Filtro", sku: "F1", part_numbers: ["A-1"], description: null, line: null, supplier: "Acme", quantity: 2, unit_cost_cents: 10000, unit_freight_cents: 0, vat_rate: 15 }],
      assets: ["Camión 1", "Camión 1"],
    }, { line_id: "l2", products: [], assets: [] }] }), "d1");
    expect(view?.products.get("l1")?.[0]).toMatchObject({ name: "Filtro", supplier: "Acme", quantity: 2, unitCostCents: 11500 });
    expect(view?.assets.get("l1")).toEqual(["Camión 1"]);
    expect(view?.assets.has("l2")).toBe(false);
  });

  it("devuelve null si la base falla, para usar el camino largo", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadDeliveryLinesView(db({ error: { code: "42883", message: "no existe" } }), "d1")).toBeNull();
    err.mockRestore();
  });
});
