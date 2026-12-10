import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const generateContent = vi.fn();
vi.mock("@google/genai", () => ({
  GoogleGenAI: class { models = { generateContent }; },
  ThinkingLevel: { MINIMAL: "MINIMAL", LOW: "LOW", MEDIUM: "MEDIUM", HIGH: "HIGH" },
}));

import { GeminiError, generateJson, generateText, toGeminiFile } from "./gemini";

beforeEach(() => {
  generateContent.mockReset();
  process.env.GEMINI_API_KEY = "test";
});

describe("gemini", () => {
  it("devuelve el texto y manda los archivos en base64 antes del prompt", async () => {
    generateContent.mockResolvedValue({ text: " hola " });
    const out = await generateText({ prompt: "di hola", files: [{ mimeType: "application/pdf", data: Buffer.from("abc") }] });
    expect(out).toBe("hola");
    const parts = generateContent.mock.calls[0][0].contents[0].parts;
    expect(parts[0]).toEqual({ inlineData: { mimeType: "application/pdf", data: "YWJj" } });
    expect(parts[1]).toEqual({ text: "di hola" });
  });

  it("limita el razonamiento y la salida por defecto", async () => {
    generateContent.mockResolvedValue({ text: "ok" });
    await generateText({ prompt: "x" });
    const cfg = generateContent.mock.calls[0][0].config;
    expect(cfg.thinkingConfig).toEqual({ thinkingLevel: "MINIMAL" });
    expect(cfg.maxOutputTokens).toBe(2048);
  });

  it("pide JSON con esquema y lo parsea", async () => {
    generateContent.mockResolvedValue({ text: '{"total":12}' });
    const schema = { type: "object", properties: { total: { type: "number" } } };
    expect(await generateJson<{ total: number }>({ prompt: "x", schema })).toEqual({ total: 12 });
    const cfg = generateContent.mock.calls[0][0].config;
    expect(cfg.responseMimeType).toBe("application/json");
    expect(cfg.responseJsonSchema).toBe(schema);
  });

  it("falla con mensaje claro si falta la clave, si el JSON es inválido o hay límite de uso", async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(generateText({ prompt: "x" })).rejects.toThrow(/GEMINI_API_KEY/);
    process.env.GEMINI_API_KEY = "test";
    generateContent.mockResolvedValueOnce({ text: "no es json" });
    await expect(generateJson({ prompt: "x", schema: {} })).rejects.toBeInstanceOf(GeminiError);
    generateContent.mockRejectedValueOnce(Object.assign(new Error("quota"), { status: 429 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(generateText({ prompt: "x" })).rejects.toThrow(/límite/);
  });

  it("rechaza tipos de archivo no soportados", async () => {
    await expect(toGeminiFile(new File(["x"], "a.xls", { type: "application/vnd.ms-excel" }))).rejects.toThrow(/PDF o imágenes/);
  });
});
