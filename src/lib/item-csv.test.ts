import { describe, expect, it } from "vitest";
import { splitCsv } from "./item-csv";

describe("splitCsv", () => {
  it("detecta punto y coma y respeta comillas", () => {
    expect(splitCsv('Nombre;Línea\n"Filtro; de aceite";"Dice ""hola"""\n')).toEqual([["Nombre", "Línea"], ["Filtro; de aceite", 'Dice "hola"']]);
  });
  it("lee comas, saltos CRLF y BOM", () => {
    expect(splitCsv("﻿a,b\r\n1,2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
});
