import { beforeEach, describe, expect, it, vi } from "vitest";

const generateJson = vi.fn();
vi.mock("@/lib/gemini", () => ({
  GEMINI_MODEL_PRO: "pro",
  GeminiError: class GeminiError extends Error {},
  generateJson: (...a: unknown[]) => generateJson(...a),
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => {} }));
vi.mock("@/lib/orgs", () => ({ getOrgId: async () => "org-1" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
const findItems = vi.fn();
vi.mock("@/lib/item-search", () => ({ findItems: (...a: unknown[]) => findItems(...a) }));
const loadStockRows = vi.fn();
vi.mock("@/lib/stock-rows", () => ({ loadStockRows: (...a: unknown[]) => loadStockRows(...a) }));

import { suggestStockForLine } from "./ai-supply-actions";

const item = (id: string, name: string, extra = {}) => ({ id, name, sku: null, part_numbers: [], ...extra });
const stockRow = (id: string, name: string, onHand: number) => ({ id, name, tdrName: null, sku: null, partNumbers: [], onHand, lots: [] });
const line = { description: "RULIMAN 6206", partNumber: "6206" };

beforeEach(() => {
  generateJson.mockReset();
  findItems.mockReset();
  loadStockRows.mockReset();
});

describe("suggestStockForLine", () => {
  it("busca con los términos de la IA, deja solo lo que tiene existencias y devuelve lo que la IA elige en su orden", async () => {
    generateJson.mockResolvedValueOnce({ keywords: ["rodamiento", "rulimán"] }).mockResolvedValueOnce({ matches: [{ n: 2, reason: "Mismo código" }, { n: 1, reason: "Misma medida" }] });
    findItems.mockResolvedValue([item("a", "RODAMIENTO 6206"), item("b", "RODAMIENTO 6205"), item("c", "RODAMIENTO 6300")]);
    loadStockRows.mockResolvedValue([stockRow("a", "RODAMIENTO 6206", 4), stockRow("b", "RODAMIENTO 6205", 2), stockRow("c", "RODAMIENTO 6300", 0)]);
    const res = await suggestStockForLine("rapisys", line);
    // Códigos de la línea + términos de la IA, sin repetir.
    expect(findItems.mock.calls.map((c) => c[2])).toEqual(["6206", "rodamiento", "rulimán"]);
    // «c» no tiene existencias: ni siquiera se le ofrece a la IA.
    expect(generateJson.mock.calls[1][0].prompt).not.toContain("6300");
    expect(res.rows?.map((r) => [r.id, r.reason])).toEqual([["b", "Mismo código"], ["a", "Misma medida"]]);
  });

  it("ignora números inventados y repetidos, y no pasa de 5", async () => {
    generateJson.mockResolvedValueOnce({ keywords: ["x"] });
    findItems.mockResolvedValue(Array.from({ length: 8 }, (_, i) => item(`i${i}`, `P${i}`)));
    loadStockRows.mockResolvedValue(Array.from({ length: 8 }, (_, i) => stockRow(`i${i}`, `P${i}`, 1)));
    generateJson.mockResolvedValueOnce({ matches: [{ n: 99, reason: "x" }, { n: 0, reason: "x" }, { n: 1, reason: "a" }, { n: 1, reason: "dup" }, ...[2, 3, 4, 5, 6, 7].map((n) => ({ n, reason: "r" }))] });
    const res = await suggestStockForLine("rapisys", line);
    expect(res.rows?.map((r) => r.id)).toEqual(["i0", "i1", "i2", "i3", "i4"]);
  });

  it("explica por qué no hay sugerencias", async () => {
    generateJson.mockResolvedValue({ keywords: ["x"] });
    findItems.mockResolvedValue([]);
    expect((await suggestStockForLine("rapisys", line)).note).toMatch(/catálogo/);
    findItems.mockResolvedValue([item("a", "A")]);
    loadStockRows.mockResolvedValue([stockRow("a", "A", 0)]);
    expect((await suggestStockForLine("rapisys", line)).note).toMatch(/existencias/);
    loadStockRows.mockResolvedValue([stockRow("a", "A", 3)]);
    generateJson.mockResolvedValueOnce({ keywords: ["x"] }).mockResolvedValueOnce({ matches: [] });
    expect((await suggestStockForLine("rapisys", line)).note).toMatch(/a mano/);
  });

  it("no llama a la IA si la línea está vacía y devuelve el error de la IA", async () => {
    expect((await suggestStockForLine("rapisys", { description: "", partNumber: "" })).error).toMatch(/descripción/);
    expect(generateJson).not.toHaveBeenCalled();
    const { GeminiError } = await import("@/lib/gemini");
    generateJson.mockRejectedValue(new GeminiError("Límite"));
    expect(await suggestStockForLine("rapisys", line)).toEqual({ error: "Límite" });
  });
});
