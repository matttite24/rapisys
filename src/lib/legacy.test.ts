import { describe, expect, it } from "vitest";
import { legacyNames } from "@/lib/legacy";

describe("nombres de procesos anteriores", () => {
  it("toma uno por línea, sin vacíos, repetidos ni los ya cargados", () => {
    expect(legacyNames("  Obra   Puyo \r\n\nobra puyo\nHospital 2025\nYa Está", ["ya está"])).toEqual(["Obra Puyo", "Hospital 2025"]);
  });
});
