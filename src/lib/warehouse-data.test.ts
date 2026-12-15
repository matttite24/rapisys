import { beforeEach, expect, it, vi } from "vitest";
import { loadWarehouse } from "./warehouse-data";
import { getOrgId } from "./orgs";
const state = vi.hoisted(() => ({ results: {} as Record<string, { data: unknown; count?: number; error: unknown }>, calls: [] as { table: string; eq: unknown[][]; range: unknown[][]; or: string[] }[] }));
vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/orgs", () => ({ getOrgId: vi.fn() }));
vi.mock("@/lib/db-error", () => ({ logDbError: vi.fn(), isSchemaError: (e: { code?: string }) => e?.code === "42703", SCHEMA_MESSAGE: "schema" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (table: string) => {
  const calls = { table, eq: [] as unknown[][], range: [] as unknown[][], or: [] as string[] }; state.calls.push(calls);
  const query = { select: () => query, order: () => query, in: () => query, or: (f: string) => { calls.or.push(f); return query; },
    eq: (...args: unknown[]) => { calls.eq.push(args); return query; }, range: (...args: unknown[]) => { calls.range.push(args); return query; },
    then: (resolve: (v: unknown) => void) => Promise.resolve(state.results[table] ?? { data: [], error: null }).then(resolve),
  }; return query;
} }) }));
beforeEach(() => { vi.clearAllMocks(); vi.mocked(getOrgId).mockResolvedValue("org-id"); state.calls = []; state.results = {}; });
it("mantiene costos, existencias y categoría de los items, acotados a organización y página", async () => {
  state.results = {
    items: { data: [{ id: "i", name: "Correa", sku: "SKU", line: "CAT", category_id: "c", part_numbers: [], margin_percent: "40", is_active: true }], count: 60, error: null },
    item_categories: { data: [{ id: "c", name: "Motor" }], error: null },
    item_supplier_prices: { data: [{ item_id: "i", unit_cost_cents: 100, vat_rate: 15 }, { item_id: "i", unit_cost_cents: 50, vat_rate: 15 }], error: null },
    item_stock: { data: [{ item_id: "i", on_hand: "3" }], error: null },
  };
  const result = await loadWarehouse("org", "items", "", 2);
  expect(result.view).toMatchObject({ kind: "items", total: 60, rows: [{ category: "Motor", costCents: 58, stock: 3, margin_percent: 40 }] });
  expect(state.calls.find((c) => c.table === "items")?.eq).toContainEqual(["organization_id", "org-id"]);
  expect(state.calls.find((c) => c.table === "items")?.range).toContainEqual([50, 99]);
});
it("lee Activos como catálogo independiente y no consulta costos de productos", async () => {
  state.results.assets = { data: [{ id: "a", name: "CAT", serial: "SERIE" }], count: 1, error: null };
  expect((await loadWarehouse("org", "activos", "SERIE")).view?.kind).toBe("activos");
  expect(state.calls.map((c) => c.table)).toEqual(["assets"]);
  expect(state.calls[0].eq).toContainEqual(["organization_id", "org-id"]);
});
it("distingue errores de listado vacío y rechaza organizaciones no disponibles", async () => {
  state.results.items = { data: null, count: 0, error: { code: "500", message: "failure" } };
  expect((await loadWarehouse("org", "items", "")).error).toBeTruthy();
  vi.mocked(getOrgId).mockResolvedValue(null);
  expect((await loadWarehouse("other", "items", "")).error).toBeTruthy();
});
it("busca un pedazo de un código en todo el texto del producto (nombre, SKU, códigos y números de parte)", async () => {
  state.results = { items: { data: [], count: 0, error: null }, item_categories: { data: [], error: null } };
  await loadWarehouse("org", "items", "1r 0716");
  expect(state.calls.find((c) => c.table === "items")?.or).toEqual(["search_text.ilike.%1r%", "search_text.ilike.%0716%"]);
});
it("si falta la migración de search_text, busca como antes en vez de fallar", async () => {
  state.results = { items: { data: null, count: 0, error: { code: "42703", message: "column does not exist" } }, item_categories: { data: [], error: null } };
  await loadWarehouse("org", "items", "1r");
  const tries = state.calls.filter((c) => c.table === "items");
  expect(tries).toHaveLength(2);
  expect(tries[0].or).toEqual(["search_text.ilike.%1r%"]);
  expect(tries[1].or[0]).toContain("part_numbers.cs.{1r}");
});
it("cada palabra de la búsqueda también encuentra los items de las categorías que la contienen", async () => {
  state.results = { items: { data: [], count: 0, error: null }, item_categories: { data: [{ id: "c1", name: "Motor diésel" }, { id: "c2", name: "Frenos" }], error: null } };
  await loadWarehouse("org", "items", "motor");
  expect(state.calls.find((c) => c.table === "items")?.or).toEqual(["search_text.ilike.%m_t_r%,category_id.in.(c1)"]);
});
