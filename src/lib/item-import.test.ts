import { describe, expect, it } from "vitest";
import { parseQuantity, buildRows, findRepeats, guessHeaderRow, guessMapping, headersOf, normalizeGrid, parseMoney, parsePercent, payloadOf, resultCsv, TEMPLATE } from "./item-import";
import { splitCsv } from "./item-csv";

describe("encabezados y conciliación de columnas", () => {
  it("halla la fila de encabezados debajo de un título y omite lo de arriba", () => {
    const g = normalizeGrid([["REPORTE DE INVENTARIO"], ["", ""], ["Código interno", "Nombre", "Unidad de medida", "Saldo"], ["A-1", "Filtro", "UND", "3"]]);
    expect(guessHeaderRow(g)).toBe(1);
  });
  it("reconoce encabezados con o sin tildes, y no repite un campo", () => {
    expect(guessMapping(["Código Interno", "NOMBRE", "Descripción", "Saldo", "Nombre", "P.V.P."])).toEqual(["internalCode", "name", "description", null, null, null]);
    expect(guessMapping(["N.º de parte 1", "Precio al por menor", "Margen %"])).toEqual(["part1", "retail", "margin"]);
  });
  it("la plantilla se reconoce completa", () => {
    const head = splitCsv(TEMPLATE)[0];
    expect(guessMapping(head).every(Boolean)).toBe(true);
  });
  it("sin encabezados, las columnas se llaman por su letra", () => {
    expect(headersOf([["a", "b", "c"]], null)).toEqual(["Columna A", "Columna B", "Columna C"]);
  });
});

describe("montos y porcentajes", () => {
  it("lee los formatos de dinero comunes", () => {
    expect(parseMoney("1.234,56")).toBe(123456);
    expect(parseMoney("1,234.56")).toBe(123456);
    expect(parseMoney("$ 12")).toBe(1200);
    expect(parseMoney("12,5")).toBe(1250);
    expect(parseMoney("1,250")).toBe(125000);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("doce")).toBeNaN();
  });
  it("lee porcentajes, también como fracción", () => {
    expect(parsePercent("40")).toBe(40);
    expect(parsePercent("35,5 %")).toBe(35.5);
    expect(parsePercent("0.4")).toBe(40);
    expect(parsePercent("2000")).toBeNaN();
  });
});

describe("filas", () => {
  const grid = normalizeGrid([
    ["Nombre", "SKU", "Código interno", "N.º de parte 1", "N.º de parte 2", "PVP", "Margen"],
    ["filtro de aceite", "f-1", "a1", "oem-9", "OEM-9", "1.234,50", "35"],
    ["", "f-2", "", "", "", "", ""],
    ["bujía", "", "", "", "", "caro", ""],
    ["filtro duplicado", "F-1", "", "", "", "", ""],
    ["Bujía", "", "", "", "", "", ""],
  ]);
  const rows = buildRows(grid, 0, guessMapping(grid[0]));

  it("arma la fila en mayúsculas, con números de parte sin repetir y montos en centavos", () => {
    expect(rows[0]).toMatchObject({ line: 2, name: "FILTRO DE ACEITE", sku: "F-1", internalCode: "A1", parts: ["OEM-9"], retailCents: 123450, margin: 35 });
    expect(rows[0].filled).toEqual(expect.arrayContaining(["name", "sku", "internalCode", "part1", "retail", "margin"]));
  });
  it("marca los problemas: sin nombre, precio inválido", () => {
    expect(rows[1].error).toBe("Falta el nombre.");
    expect(rows[2].error).toMatch(/precio/);
  });
  it("detecta repetidos por SKU (sin distinguir mayúsculas) y por nombre cuando no hay códigos", () => {
    // La fila 3 («bujía») tiene un problema: no se importa, así que la fila 5 («Bujía») ya no es una repetida suya.
    expect(findRepeats(rows)).toEqual([null, null, null, 0, null]);
  });
  it("al actualizar solo manda lo que trae la fila", () => {
    const p = payloadOf(4, rows[4], "replace", "item-1");
    expect(p).toMatchObject({ i: 4, mode: "replace", id: "item-1", name: "BUJÍA", sku: null, retail_price_cents: null, margin_percent: null, part_numbers: null });
    expect(payloadOf(0, rows[0], "create", "x").id).toBeNull();
  });
});

describe("reporte", () => {
  it("escapa punto y coma y comillas", () => {
    expect(resultCsv([{ line: 2, name: 'A; "B"', sku: "", result: "Creado", detail: "" }])).toBe('Fila;Nombre;SKU;Resultado;Detalle\n2;"A; ""B""";;Creado;\n');
  });
});

describe("inventario inicial: cantidad y costo de compra", () => {
  const grid = [["Nombre", "Cantidad", "Costo de compra"], ["Filtro", "12,5", "$ 3,40"], ["Aceite", "0", ""], ["Bujía", "", "2"], ["Banda", "-1", ""]];
  it("lee cantidades", () => {
    expect(parseQuantity("12,5")).toBe(12.5);
    expect(parseQuantity("1.250,5")).toBe(1250.5);
    expect(parseQuantity("0")).toBeNull();
    expect(parseQuantity("")).toBeNull();
    expect(parseQuantity("-1")).toBeNaN();
    expect(parseQuantity("abc")).toBeNaN();
  });
  it("arma cantidad y costo, y avisa si hay costo sin cantidad", () => {
    const rows = buildRows(grid, 0, guessMapping(grid[0]));
    expect(rows[0]).toMatchObject({ quantity: 12.5, costCents: 340 });
    expect(rows[1].quantity).toBeNull();
    expect(rows[1].error).toBeUndefined();
    expect(rows[2].error).toMatch(/costo pero no cantidad/);
    expect(rows[3].error).toMatch(/cantidad/);
  });
  it("va al servidor solo con cantidad", () => {
    const rows = buildRows(grid, 0, guessMapping(grid[0]));
    expect(payloadOf(0, rows[0], "create", null)).toMatchObject({ stock_qty: 12.5, stock_cost_cents: 340 });
    expect(payloadOf(1, rows[1], "create", null)).toMatchObject({ stock_qty: null, stock_cost_cents: null });
  });
});

it("«solo agregar existencias» manda el modo stock con la cantidad y el costo", () => {
  const grid = [["Nombre", "Cantidad", "Costo de compra"], ["Filtro", "4", "2,5"]];
  const rows = buildRows(grid, 0, guessMapping(grid[0]));
  expect(payloadOf(0, rows[0], "stock", "item-1")).toMatchObject({ mode: "stock", id: "item-1", stock_qty: 4, stock_cost_cents: 250 });
});

it("una fila con problema no cuenta como la primera: la válida con el mismo SKU no se marca repetida", () => {
  const grid = [["Nombre", "SKU", "Precio al por menor"], ["Filtro", "F-1", "abc"], ["Filtro bueno", "F-1", "5"]];
  const rows = buildRows(grid, 0, guessMapping(grid[0]));
  expect(rows[0].error).toBeTruthy();
  expect(rows[1].error).toBeUndefined();
  expect(findRepeats(rows)).toEqual([null, null]);
});
