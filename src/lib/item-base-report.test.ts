import { describe, expect, it } from "vitest";
import { itemBaseSheet, type BaseLine, type BaseSource, type ItemBase } from "@/lib/item-base-report";

const line = (id: string, contract: string, extra: Partial<BaseLine> = {}): BaseLine => ({
  id, item_id: "i1", quantity: 10, received_qty: 8, vat_rate: 15, unit_cost_cents: 1000, net_unit_cost_cents: null, unit_freight_cents: 50, is_service: false,
  purchases: { contract_id: contract, seq: 1, number: "001", purchased_on: "2026-11-05", charged_on: "2026-10-31", supplier_id: "s1" }, ...extra,
});
const source = (id: string, target: string, quantity: number, lineId: string | null, lotLine: string | null = null): BaseSource => ({
  id, contract_item_id: target, item_id: "i1", quantity, unit_cost_cents: 1000, unit_freight_cents: 50, purchase_line_id: lineId, stock_lots: lineId ? null : { purchase_line_id: lotLine, supplier_id: "s1" },
});
const target = (contract_id: string, description: string) => ({ contract_id, description, list: "Lista A", assets: ["Camión"] });
const base: ItemBase = {
  contractId: "c1", range: {},
  lines: [line("l1", "c1"), line("l2", "c2")],
  lots: [
    { id: "k1", item_id: "i1", purchase_line_id: "l1", supplier_id: "s1", remaining_qty: 2, unit_cost_cents: 1000, unit_freight_cents: 50 },
    { id: "k0", item_id: "i1", purchase_line_id: null, supplier_id: null, remaining_qty: 5, unit_cost_cents: 100, unit_freight_cents: 0 },
  ],
  sources: [
    source("a", "t1", 3, null, "l1"), // entregado aquí, desde la bodega
    source("b", "t2", 1, "l1"), // asignado aquí, sin entregar
    source("c", "tx", 2, null, "l1"), // usado en otro proceso
    source("d", "t1", 4, null, "l2"), // de una factura de otro proceso
    source("e", "t1", 1, null, null), // sin factura
  ],
  targets: new Map([["t1", target("c1", "Línea 1")], ["t2", target("c1", "Línea 2")], ["tx", target("c2", "Ajena")]]),
  deliveries: new Map([["t1", [{ number: 2, date: "2026-11-20" }]], ["tx", [{ number: 9, date: "2026-11-21" }]]]),
  items: new Map([["i1", { name: "Filtro", sku: "F-1", part_numbers: ["A1"], is_service: false }]]),
  suppliers: new Map([["s1", "Sur"]]),
  payState: new Map([["FC-0001", "Pagada"]]),
};
const read = (d: ItemBase) => {
  const s = itemBaseSheet(d);
  for (const r of s.rows) expect(r).toHaveLength(s.cols.length);
  return s.rows.map((r) => Object.fromEntries(s.cols.map((c, i) => [c.title, r[i]])));
};

describe("base por ítem", () => {
  it("una fila por ítem de factura con lo comprado, entregado, por entregar, de otros procesos y en bodega", () => {
    const [own] = read(base);
    // Costo final: 10,00 + 15 % + 0,50 = 12,00.
    expect(own).toMatchObject({
      Origen: "Factura del proceso", Factura: "FC-0001", Período: "2026-10", Proveedor: "Sur", "Estado de pago": "Pagada", "Costo final unit.": 1200, "Cant. comprada": 10, Comprado: 12000,
      "Cant. entregada": 3, Entregado: 3600, "Cant. por entregar": 1, "Por entregar": 1200, "Cant. en otros procesos": 2, "En otros procesos": 2400,
      "Cant. en bodega": 2, "En bodega": 2400, "Cant. sin asignar": 4, "Cant. por recibir": 2, "Usado en": "Línea 1; Línea 2", Entregas: "ENT-002", "Última entrega": "2026-11-20",
    });
  });
  it("de una factura de otro proceso cuenta solo lo usado aquí, y lo que no tiene factura va por proveedor", () => {
    const [, other, ...loose] = read(base);
    expect(other).toMatchObject({ Origen: "Factura de otro proceso", Comprado: null, "En bodega": null, "Cant. entregada": 4, Entregado: 4800 });
    expect(loose.map((r) => [r.Origen, r.Proveedor, r["Cant. entregada"], r.Entregado, r["Cant. en bodega"], r["En bodega"]])).toEqual([["Carga inicial", "—", 0, 0, 5, 575], ["Carga inicial", "Sur", 1, 1200, 0, 0]]);
  });
  it("con un período, lo que no tiene factura cuenta solo si se entregó en él", () => {
    const rows = read({ ...base, range: { from: "2026-12-01" } }).filter((r) => r.Origen === "Carga inicial");
    expect(rows.map((r) => r["Cant. entregada"])).toEqual([0]);
  });
});
