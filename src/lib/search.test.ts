import { describe, expect, it } from "vitest";
import { applySearch, applySearchColumn, cleanSearch, foldText, isSearchable, likePattern, matchesSearch, searchWords } from "@/lib/search";

describe("búsqueda unificada", () => {
  it("busca desde el primer carácter", () => {
    expect(isSearchable("a")).toBe(true);
    expect(isSearchable("  ")).toBe(false);
    expect(isSearchable("%")).toBe(false);
    expect(isSearchable("(,)")).toBe(false);
  });

  it("limpia lo que rompería un filtro y parte en palabras", () => {
    expect(cleanSearch('a,b(c)"d"')).toBe("a b c  d");
    expect(searchWords("  filtro   de aceite ")).toEqual(["filtro", "de", "aceite"]);
    expect(searchWords("a,b")).toEqual(["a", "b"]);
    expect(searchWords("1 2 3 4 5 6 7 8")).toHaveLength(6);
  });

  it("en pantalla ignora tildes y mayúsculas, y exige todas las palabras en cualquier orden", () => {
    expect(foldText("CAMIÓN Ñandú")).toBe("camion nandu");
    expect(matchesSearch("Filtro de ACEITE", "aceite filtro")).toBe(true);
    expect(matchesSearch(["Camión", null, 12], "camion 12")).toBe(true);
    expect(matchesSearch("Filtro", "filtro aire")).toBe(false);
    expect(matchesSearch("cualquiera", "")).toBe(true);
    expect(matchesSearch("x", "x")).toBe(true);
  });

  it("el patrón escapa comodines y tolera tildes", () => {
    expect(likePattern("50%")).toBe("50\\%");
    expect(likePattern("a_b")).toBe("a\\_b");
    // Con dígitos (códigos) se busca tal cual: solo las tildes valen por cualquier letra.
    expect(likePattern("a1")).toBe("a1");
    expect(likePattern("ñ1")).toBe("_1");
    // Palabras de letras: las vocales y la n valen por cualquier carácter (acepta CAMIÓN al escribir camion).
    expect(likePattern("camion")).toBe("c_m___");
    expect(likePattern("ab")).toBe("ab");
  });

  it("agrega una condición por palabra, cada una sobre todas las columnas", () => {
    const calls: string[] = [];
    const q = { or(f: string) { calls.push(f); return q; } };
    applySearch(q, ["name", "sku"], "bomba 12", (w) => [`part_numbers.cs.{${w}}`]);
    expect(calls).toEqual([
      "name.ilike.%b_mb_%,sku.ilike.%b_mb_%,part_numbers.cs.{bomba}",
      "name.ilike.%12%,sku.ilike.%12%,part_numbers.cs.{12}",
    ]);
    calls.length = 0;
    applySearch(q, ["name"], "  ,, ");
    expect(calls).toEqual([]);
  });

  it("una columna: un ilike por palabra", () => {
    const calls: string[][] = [];
    const q = { ilike(c: string, p: string) { calls.push([c, p]); return q; } };
    applySearchColumn(q, "items.name", "gas 95");
    expect(calls).toEqual([["items.name", "%g_s%"], ["items.name", "%95%"]]);
  });
});
