import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { REPORT_BUILDERS, type BuildContext } from "@/lib/report-builders";

// Cliente falso: cada tabla devuelve sus filas (sin aplicar filtros) y cada función RPC su resultado.
function fake(tables: Record<string, unknown[]>, rpcs: Record<string, unknown> = {}) {
  const chain = (data: unknown): unknown => {
    const p: unknown = new Proxy(() => undefined, {
      get: (_t, key) => (key === "then" ? (resolve: (v: unknown) => void) => resolve({ data, error: null }) : () => p),
    });
    return p;
  };
  return { from: (t: string) => chain(tables[t] ?? []), rpc: (n: string) => chain(rpcs[n] ?? null) } as unknown as SupabaseClient;
}
const ctx = (supabase: SupabaseClient): BuildContext => ({ supabase, orgId: "o", contractId: "c", from: "", to: "" });
const cells = (sheet: { rows: unknown[][] }) => sheet.rows.map((r) => r.map(String).join("|")).join("\n");

describe("reportes de tablas del proceso", () => {
  it("compras por producto calcula el costo final con IVA, transporte y descuento", async () => {
    const supabase = fake({
      purchase_lines: [
        { purchase_id: "p1", item_id: "i1", quantity: 2, unit_cost_cents: 10000, vat_rate: 15, net_unit_cost_cents: null, unit_freight_cents: 500, line_total_cents: null, is_freight: false, purchases: { number: "001", seq: 1, purchased_on: "2026-11-05", charged_on: "2026-11-05", supplier_id: "s1" } },
        // Con descuento: la base ya viene reducida (9000) y no lleva transporte.
        { purchase_id: "p2", item_id: "i1", quantity: 1, unit_cost_cents: 10000, vat_rate: 15, net_unit_cost_cents: 9000, unit_freight_cents: 0, line_total_cents: null, is_freight: false, purchases: { number: "002", seq: 2, purchased_on: "2026-11-06", charged_on: "2026-11-06", supplier_id: "s2" } },
      ],
      items: [{ id: "i1", name: "Filtro de aire", sku: "F-1", part_numbers: ["A1", "B2"] }],
      suppliers: [{ id: "s1", name: "Proveedor A", ruc: "1" }, { id: "s2", name: "Proveedor B", ruc: "2" }],
    });
    const built = (await REPORT_BUILDERS["compras-productos"](ctx(supabase)))!;
    const [byItem, detail] = built.sheets;
    // 10000×1,15 + 500 = 12000 (×2 = 24000); 9000×1,15 = 10350 (×1).
    expect(cells(detail)).toContain("12000|24000");
    expect(cells(detail)).toContain("10350|10350");
    // Promedio ponderado: (24000 + 10350) / 3 = 11450; dos proveedores.
    expect(cells(byItem)).toBe("Filtro de aire|F-1|A1, B2|3|2|11450|10350|12000|34350");
  });

  it("costo por activo reparte el costo entre los activos de la línea y separa lo que no tiene activo", async () => {
    const supabase = fake({}, {
      contract_billing_items: {
        total: 3,
        items: [
          { number: 1, delivered_on: "2026-11-05", description: "Filtro", cost_cents: 10000, sources: 1, assets: ["Camión A", "Camión B"] },
          { number: 1, delivered_on: "2026-11-05", description: "Aceite", cost_cents: 3000, sources: 1, assets: ["Camión A"] },
          { number: 2, delivered_on: "2026-11-06", description: "Perno", cost_cents: 0, sources: 0, assets: [] },
        ],
      },
    });
    const built = (await REPORT_BUILDERS["costo-activo"](ctx(supabase)))!;
    expect(cells(built.sheets[0])).toBe("Camión A|2|8000|0\nCamión B|1|5000|0\nSin activo|1|0|1");
  });

  it("cuentas por pagar agrupa por proveedor solo lo que tiene saldo y marca lo vencido", async () => {
    const supabase = fake({
      purchases: [
        { id: "p1", seq: 1, number: "001", supplier_id: "s1", purchased_on: "2026-01-10", charged_on: "2026-01-10" },
        { id: "p2", seq: 2, number: "002", supplier_id: "s1", purchased_on: "2026-01-12", charged_on: "2026-01-12" },
        { id: "p3", seq: 3, number: "003", supplier_id: "s2", purchased_on: "2026-01-15", charged_on: "2026-01-15" },
      ],
      purchase_totals: [{ purchase_id: "p1", payable_cents: 10000 }, { purchase_id: "p2", payable_cents: 5000 }, { purchase_id: "p3", payable_cents: 2000 }],
      purchase_payments: [
        { id: "m1", purchase_id: "p1", kind: "credit", amount_cents: 10000, moved_on: "2026-01-10", due_on: "2026-02-01", method: null, bank_account_id: null, advance_id: null, credit_note_id: null, reference: "", notes: "" },
        { id: "m2", purchase_id: "p2", kind: "payment", amount_cents: 2000, moved_on: "2026-01-12", due_on: null, method: "transfer", bank_account_id: null, advance_id: null, credit_note_id: null, reference: "", notes: "" },
        { id: "m3", purchase_id: "p3", kind: "payment", amount_cents: 2000, moved_on: "2026-01-15", due_on: null, method: "cash", bank_account_id: null, advance_id: null, credit_note_id: null, reference: "", notes: "" },
      ],
      suppliers: [{ id: "s1", name: "Proveedor A", ruc: "1" }, { id: "s2", name: "Proveedor B", ruc: "2" }],
    });
    const built = (await REPORT_BUILDERS["por-pagar"](ctx(supabase)))!;
    // Proveedor B ya pagó todo: no aparece. Proveedor A debe 10000 (vencido) + 3000 (sin fecha).
    expect(cells(built.sheets[0])).toBe("Proveedor A|1|2|15000|2000|13000|10000|3000|01 feb 2026");
    expect(built.sheets[1].rows).toHaveLength(2);
  });

  it("utilidad resume el costo, los gastos y el margen", async () => {
    const supabase = fake({}, {
      contract_profit_summary: {
        contract_cents: 500000, expenses_cents: 10000,
        lists: [{ id: "l1", name: "Lista 1", lines: 4, reference_cents: 100000, cost_cents: 60000, no_price: 1, pending: 0, partial: 0 }],
      },
    });
    const built = (await REPORT_BUILDERS.utilidad(ctx(supabase)))!;
    expect(cells(built.sheets[0])).toContain("Utilidad del proceso|$300,00");
    expect(cells(built.sheets[0])).toContain("Margen sobre el precio referencial|30,0 %");
    expect(cells(built.sheets[1])).toBe("Lista 1|4|100000|60000|40000|40|1|0|0");
  });

  it("abastecimiento cuenta lo que falta cubrir", async () => {
    const supabase = fake({
      contract_item_supply: [
        { list_id: "l1", n: 1, part_number: "X1", description: "Filtro", unit: "unit", quantity: 5, reserved: 2, purchased: 1, delivered: 0, state: "partial" },
        { list_id: "l1", n: 2, part_number: null, description: "Aceite", unit: "unit", quantity: 1, reserved: 1, purchased: 0, delivered: 1, state: "delivered" },
      ],
      contract_lists: [{ id: "l1", name: "Lista 1", created_at: "" }],
    });
    const built = (await REPORT_BUILDERS.abastecimiento(ctx(supabase)))!;
    expect(cells(built.sheets[1])).toContain("Lista 1|1|X1|Filtro|unit|5|2|1|2|0|Parcial");
    expect(cells(built.sheets[0])).toBe("Lista 1|2|0|0|1|0|0|1");
  });

  it("remanentes de Revisión lista lo comprado sin asignar", async () => {
    const supabase = fake({}, {
      contract_remnants: { total: 1, rows: [{ seq: 4, number: "001-002", purchased_on: "2026-11-05", supplier: "Proveedor A", item_name: "Filtro", sku: "F-1", quantity: 10, assigned: 6, remaining: 4, value_cents: 4600 }] },
    });
    const built = (await REPORT_BUILDERS["revision-remanentes"](ctx(supabase)))!;
    expect(cells(built.sheets[0])).toBe("05 nov 2026|FC-0004|001-002|Proveedor A|Filtro|Producto|F-1|10|6|4|4600");
  });

  it("gastos de Revisión junta el resumen de utilidad y la lista de gastos", async () => {
    const supabase = fake(
      { contract_expenses: [{ spent_on: "2026-11-05", concept: "Combustible", category: "fuel", amount_cents: 2500, payee: "Gasolinera", payment_method: "cash", document_ref: "F-1", notes: "", bank_account_id: null }] },
      { contract_profit_summary: { contract_cents: 100000, expenses_cents: 2500, lists: [] } },
    );
    const built = (await REPORT_BUILDERS["revision-gastos"](ctx(supabase)))!;
    expect(built.sheets.map((x) => x.name)).toEqual(["Resumen", "Gastos"]);
    expect(cells(built.sheets[1])).toBe("05 nov 2026|Combustible|Combustible|Gasolinera|Efectivo||F-1|2500|");
  });

  it("devuelve null si la consulta falla", async () => {
    const bad = (): unknown => new Proxy(() => undefined, { get: (_t, k) => (k === "then" ? (r: (v: unknown) => void) => r({ data: null, error: { message: "x" } }) : bad) });
    const failing = { from: bad, rpc: bad } as unknown as SupabaseClient;
    expect(await REPORT_BUILDERS.abastecimiento(ctx(failing))).toBeNull();
    expect(await REPORT_BUILDERS.utilidad(ctx(failing))).toBeNull();
  });
});
