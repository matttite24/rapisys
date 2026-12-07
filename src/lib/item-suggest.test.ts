import { describe, expect, it } from "vitest";
import { codeForText, measuresIn, suggestCode, suggestItems, tokens } from "./item-suggest";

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

describe("medidas en la descripción", () => {
  it("reconoce medidas, tamaños y roscas", () => {
    expect(measuresIn("Tornillo hexagonal 10 mm x 50 mm")).toEqual(["10X50MM"]);
    expect(measuresIn("Tornillo M10x1,5 acero")).toEqual(["M10X15"]);
    expect(measuresIn("Neumático 205/55 R16 91V")).toEqual(["205-55R16", "91V"]);
    expect(measuresIn('Manguera 1/2" 5 mts')).toEqual(["1-2IN", "5M"]);
    expect(measuresIn("Aceite 5 lts 12 V TALLA 40")).toEqual(["5LT", "12V", "T40"]);
    expect(measuresIn("Cable 2 metros 1.5 mm")).toEqual(["2M", "15MM"]);
    expect(measuresIn("Rodamiento 198 mm a 210 mm")).toEqual(["198-210MM"]);
    expect(measuresIn("Rodamiento 198..210 mm")).toEqual(["198-210MM"]);
    expect(measuresIn("Aceite 20 litros")).toEqual(["20LT"]);
    expect(measuresIn("Filtro de aceite")).toEqual([]);
    expect(measuresIn("PERNO DIESEL M16X1.50X35X45 2-H")).toEqual(["M16X150X35X45", "2-H"]);
  });
});

describe("código nuevo", () => {
  it("usa las dos primeras palabras y las medidas", () => {
    expect(suggestCode("Filtro de aceite 10 mm", [])).toBe("FA10MM");
    expect(suggestCode("Tornillo hexagonal 10 mm x 50 mm", [])).toBe("TH10X50MM");
    expect(suggestCode("PERNO DIESEL M16X1.50X35X45 2-H", [])).toBe("PDM16X150X35X45-2-H");
    expect(suggestCode("Filtro de aceite", [])).toBe("FIL-ACE");
    expect(suggestCode("Bomba 12 V", [])).toBe("BOM12V");
    expect(suggestCode("Bomba", [])).toBe("BOM");
    expect(suggestCode("", [])).toBe("ITM");
  });
  it("si ya existe agrega -2, -3…", () => {
    expect(suggestCode("Filtro de aire", ["FIL-AIR", "fil-air-2"])).toBe("FIL-AIR-3");
  });
});

describe("código a partir del texto de la línea", () => {
  it("usa el número de parte que aparece en el texto", () => {
    expect(codeForText("Filtro de aceite CR: FS31180-FCI1273", new Set())).toEqual({ code: "FS31180-FCI1273", from: "text" });
  });
  it("una medida no cuenta como número de parte", () => {
    expect(codeForText("Tornillo hexagonal 10X50MM", new Set())).toEqual({ code: "TH10X50MM", from: "generated" });
  });
  it("no deja puntos en el código", () => {
    expect(codeForText("Filtro C3-198..210", new Set())).toEqual({ code: "C3-198-210", from: "text" });
    expect(codeForText("Cable flexible 1.5 mm", new Set())).toEqual({ code: "CF15MM", from: "generated" });
  });
  it("si ese número ya existe, arma uno con las palabras y medidas", () => {
    expect(codeForText("Filtro de aceite CR: FS31180", new Set(["FS31180"]))).toEqual({ code: "FAFS31180", from: "generated" });
  });
});
