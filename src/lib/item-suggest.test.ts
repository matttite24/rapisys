import { describe, expect, it } from "vitest";
import { codeForText, measuresIn, standaloneCodes, suggestCode, suggestItems, tokens } from "./item-suggest";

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
    expect(suggestCode("Filtro de aceite 10 mm", [])).toBe("FA-10MM");
    expect(suggestCode("Tornillo hexagonal 10 mm x 50 mm", [])).toBe("TH-10X50MM");
    expect(suggestCode("PERNO DIESEL M16X1.50X35X45 2-H", [])).toBe("PDM16X150X35X45-2-H");
    expect(suggestCode("Filtro de aceite", [])).toBe("FIL-ACE");
    expect(suggestCode("Bomba 12 V", [])).toBe("BOM-12V");
    expect(suggestCode("Bomba", [])).toBe("BOM");
    expect(suggestCode("", [])).toBe("ITM");
  });
  it("si ya existe agrega -2, -3…", () => {
    expect(suggestCode("Filtro de aire", ["FIL-AIR", "fil-air-2"])).toBe("FIL-AIR-3");
  });
});

describe("código a partir del texto de la línea", () => {
  it("usa el número de parte que aparece en el texto", () => {
    expect(codeForText("Filtro de aceite CR: FS31180-FCI1273", new Set())).toEqual({ code: "FS31180-FCI1273", from: "text", style: 0 });
  });
  it("una medida no cuenta como número de parte", () => {
    expect(codeForText("Tornillo hexagonal 10X50MM", new Set())).toEqual({ code: "TH-10X50MM", from: "generated", style: 0 });
  });
  it("no deja puntos en el código", () => {
    expect(codeForText("Filtro C3-198..210", new Set())).toEqual({ code: "C3-198-210", from: "text", style: 0 });
    expect(codeForText("Cable flexible 1.5 mm", new Set())).toEqual({ code: "CF-15MM", from: "generated", style: 0 });
  });
  it("si ese número ya existe, arma uno con las palabras y medidas", () => {
    expect(codeForText("Filtro de aceite CR: FS31180", new Set(["FS31180"]))).toEqual({ code: "FAFS31180", from: "generated", style: 0 });
  });
});

describe("casos reales", () => {
  it("medidas con fracciones y números mixtos", () => {
    expect(measuresIn("MANGUERA RADIADOR 1 3/4X14")).toEqual(["1-3-4X14"]);
    expect(measuresIn("Manguera 3/4X14")).toEqual(["3-4X14"]);
    expect(measuresIn("Tubo 1/2X10")).toEqual(["1-2X10"]);
  });
  it("iniciales con guion cuando el dato empieza con número", () => {
    expect(codeForText("MANGUERA RADIADOR 1 3/4X14", new Set())).toEqual({ code: "MR-1-3-4X14", from: "generated", style: 0 });
    expect(codeForText("PERNO DIESEL M16X1.50X35X45 2-H", new Set())).toEqual({ code: "PDM16X150X35X45-2-H", from: "generated", style: 0 });
  });
  it("un número suelto de 4 a 7 dígitos es el código real", () => {
    expect(codeForText("RULIMAN 32211 GPZ/KOYO", new Set())).toEqual({ code: "32211", from: "text", style: 0 });
    expect(codeForText("RULIMAN 6203 2RS", new Set()).code).toBe("6203");
    expect(codeForText("RULIMAN 6203-2RS", new Set()).code).toBe("6203-2RS");
  });
  it("no toma como código medidas, cantidades ni años", () => {
    expect(standaloneCodes("Tubo 1500 PSI")).toEqual([]);
    expect(standaloneCodes("Caja 1000 unidades")).toEqual([]);
    expect(standaloneCodes("Filtro año 2015")).toEqual([]);
    expect(standaloneCodes("Filtro 2015")).toEqual([]);
    expect(standaloneCodes("Tornillo 12")).toEqual([]);
    expect(standaloneCodes("Cable 5000 mm")).toEqual([]);
  });
});

describe("versiones al volver a generar", () => {
  const text = "MANGUERA RADIADOR 1 3/4X14";
  it("cada estilo da un código distinto", () => {
    expect(suggestCode(text, [], 0)).toBe("MR-1-3-4X14");
    expect(suggestCode(text, [], 1)).toBe("MAN-RAD-1-3-4X14");
    expect(suggestCode(text, [], 2)).toBe("MANGUERA-1-3-4X14");
  });
  it("pasados los estilos agrega -2 y nunca repite uno usado", () => {
    expect(suggestCode(text, ["MR-1-3-4X14"], 3)).toBe("MR-1-3-4X14-2");
    const prev = new Set(["32211"]);
    const again = codeForText("RULIMAN 32211 GPZ/KOYO", prev, 0);
    expect(again.from).toBe("generated");
    expect(again.code).toBe("RUL-GPZ");
  });
});
