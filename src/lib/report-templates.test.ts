import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { applyView, gridOf } from "@/lib/grid-view";
import { REPORT_BUILDERS, type BuildContext } from "@/lib/report-builders";
import { REPORT_DOCS } from "@/lib/report-docs";
import { REPORT_TEMPLATES } from "@/lib/report-templates";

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
const supabase = fake(
  {
    purchases: [{ id: "p1", seq: 1, number: "001", supplier_id: "s1", purchased_on: "2026-11-05", charged_on: "2026-11-05" }],
    purchase_totals: [{ purchase_id: "p1", payable_cents: 10000 }],
    purchase_payments: [
      { id: "m1", purchase_id: "p1", kind: "payment", amount_cents: 3000, moved_on: "2026-11-06", due_on: null, method: "transfer", bank_account_id: null, advance_id: null, credit_note_id: null, reference: "", notes: "" },
      { id: "m2", purchase_id: "p1", kind: "advance", amount_cents: 2000, moved_on: "2026-11-07", due_on: null, method: null, bank_account_id: null, advance_id: "a1", credit_note_id: null, reference: "", notes: "" },
    ],
    suppliers: [{ id: "s1", name: "Proveedor A", ruc: "1" }],
    contract_expenses: [{ spent_on: "2026-11-08", concept: "Peaje", category: "fuel", amount_cents: 500, payee: "Peajes", payment_method: "cash", document_ref: "", notes: "", bank_account_id: null }],
    supplier_advances: [{ id: "a1", supplier_id: "s1", paid_on: "2026-11-01", amount_cents: 5000, method: "transfer", bank_account_id: null, reference: "", notes: "" }],
    contract_item_supply: [{ list_id: "l1", n: 1, part_number: "X1", description: "Filtro", unit: "unit", quantity: 5, reserved: 2, purchased: 1, delivered: 0, state: "partial" }],
    contract_lists: [{ id: "l1", name: "Lista 1", created_at: "" }],
  },
  { contract_billing_items: { total: 1, items: [{ number: 1, delivered_on: "2026-11-05", description: "Filtro", cost_cents: 10000, sources: 1, assets: ["Camión A"] }] } },
);
const ctx = (from = "", to = ""): BuildContext => ({ supabase, orgId: "o", contractId: "c", from, to });
const sheetOf = async (id: string, c = ctx()) => (await REPORT_BUILDERS[id](c))!.sheets[0];

describe("plantillas de la tabla de trabajo", () => {
  it("cada una tiene su documento (de ahí salen la pantalla, el Excel y el PDF)", () => {
    for (const t of REPORT_TEMPLATES) expect(Object.hasOwn(REPORT_DOCS, t.id)).toBe(true);
  });

  // Ítems tiene su propia prueba (item-base-report) y sus columnas son fijas.
  it("las vistas listas nombran columnas que existen", async () => {
    for (const t of REPORT_TEMPLATES) {
      const ids = gridOf(await sheetOf(t.id)).cols.map((c) => c.id);
      for (const { name, view } of t.presets) {
        for (const col of [...view.filters.map((f) => f.col), ...(view.group ? [view.group] : [])]) expect(ids, `${t.id} · ${name}`).toContain(col);
      }
    }
  });

  it("las salidas de dinero no cuentan dos veces el anticipo aplicado", async () => {
    const { cols, rows } = gridOf(await sheetOf("tabla-pagos"));
    const result = applyView(cols, rows, REPORT_TEMPLATES.find((t) => t.id === "tabla-pagos")!.presets[0].view);
    expect(result.rows).toHaveLength(1); // Gastos
    // Pago 3000 + gasto 500 + anticipo entregado 5000; los 2000 aplicados del anticipo no salen otra vez.
    expect(applyView(cols, rows, { hidden: [], order: [], filters: [], sort: null, group: "", search: "" }).totals.get("Salida de dinero")).toBe(8500);
  });

  it("las fechas cortan por movimiento y por entrega", async () => {
    expect((await sheetOf("tabla-pagos", ctx("2026-11-07", "2026-11-07"))).rows.filter((r) => r[1] === "Factura")).toHaveLength(1);
    expect((await sheetOf("tabla-entregas")).rows).toEqual([["2026-11-05", "ENT-001", "Filtro", "Camión A", 10000, ""]]);
    expect((await sheetOf("tabla-entregas", ctx("2026-11-06"))).rows).toHaveLength(0);
  });
});
