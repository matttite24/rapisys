import { describe, expect, it } from "vitest";
import { codeForText, codePrefix, suggestCode, suggestItems, tokens } from "./item-suggest";

const cat = [
  { id: "1", sku: "FIL-0001", name: "Filtro de aceite motor Hino 500", part_numbers: ["15607-E0180"] },
  { id: "2", sku: null, name: "Filtro de aire Hino 500", part_numbers: [] },
  { id: "3", sku: null, name: "Pastillas de freno delanteras", part_numbers: [] },
  { id: "4", sku: null, name: "Filtro inactivo de aceite motor", part_numbers: [], is_active: false },
];

describe("sugerencias de items por descripción", () => {
  it("ignora acentos, mayúsculas y palabras comunes", () => {
    expect(tokens("FILTRO DE ACEITE para Motor, Pieza")).toEqual(["filtro", "aceite", "motor"]);
  });
  it("sugiere el item más parecido y no los que comparten una sola palabra", () => {
    const r = suggestItems("FILTRO ACEITE MOTOR HINO 500 ORIGINAL", cat);
    expect(r[0].id).toBe("1");
    expect(r.map((x) => x.id)).not.toContain("3");
    expect(r.map((x) => x.id)).not.toContain("4"); // inactivo
  });
  it("sin coincidencias suficientes no sugiere nada", () => {
    expect(suggestItems("Tornillo hexagonal 10mm", cat)).toEqual([]);
    expect(suggestItems("", cat)).toEqual([]);
  });
});

describe("código nuevo", () => {
  it("usa tres letras de la primera palabra significativa", () => {
    expect(codePrefix("Filtro de aceite")).toBe("FIL");
    expect(codePrefix("12 de la Ñandú")).toBe("NAN");
    expect(codePrefix("")).toBe("ITM");
  });
  it("sigue al mayor consecutivo usado con ese prefijo", () => {
    expect(suggestCode("Filtro de aire", ["FIL-0001", "fil-0007", "ABC-0100", "FIL-X"])).toBe("FIL-0008");
    expect(suggestCode("Bomba", [])).toBe("BOM-0001");
  });
});

describe("código a partir del texto de la línea", () => {
  it("usa el número de parte que aparece en el texto", () => {
    expect(codeForText("Filtro de aceite CR: FS31180-FCI1273", new Set())).toEqual({ code: "FS31180-FCI1273", from: "text" });
  });
  it("si ese número ya existe o no hay ninguno, genera uno nuevo", () => {
    expect(codeForText("Filtro de aceite CR: FS31180", new Set(["FS31180"]))).toEqual({ code: "FIL-0001", from: "generated" });
    expect(codeForText("Filtro de aceite", new Set(["FIL-0003"]))).toEqual({ code: "FIL-0004", from: "generated" });
  });
});
