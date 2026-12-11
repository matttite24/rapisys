import { describe, expect, it } from "vitest";
import { moveTo, orderLists } from "@/components/use-list-prefs";

const l = (id: string) => ({ id });

describe("orden de las listas", () => {
  it("respeta el orden guardado y deja las nuevas al final, en su orden", () => {
    expect(orderLists([l("a"), l("b"), l("c"), l("d")], ["c", "a"]).map((x) => x.id)).toEqual(["c", "a", "b", "d"]);
    expect(orderLists([l("a"), l("b")], []).map((x) => x.id)).toEqual(["a", "b"]);
    // Una lista borrada que sigue en lo guardado no estorba.
    expect(orderLists([l("a"), l("b")], ["x", "b"]).map((x) => x.id)).toEqual(["b", "a"]);
  });

  it("mover toma el lugar de la otra pestaña, hacia donde se vaya", () => {
    expect(moveTo(["a", "b", "c", "d"], "a", "c")).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(["a", "b", "c", "d"], "d", "b")).toEqual(["a", "d", "b", "c"]);
    expect(moveTo(["a", "b"], "a", "a")).toEqual(["a", "b"]);
    expect(moveTo(["a", "b"], "a", "z")).toEqual(["a", "b"]);
  });
});
