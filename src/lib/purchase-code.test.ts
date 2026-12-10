import { describe, expect, it } from "vitest";
import { purchaseCode } from "./purchase-code";

describe("purchaseCode", () => {
  it("rellena a cuatro cifras", () => {
    expect(purchaseCode(1)).toBe("FC-0001");
    expect(purchaseCode(128)).toBe("FC-0128");
  });
  it("no se corta pasado el 9999", () => {
    expect(purchaseCode(12345)).toBe("FC-12345");
  });
  it("sin número no inventa código", () => {
    expect(purchaseCode(null)).toBe("");
    expect(purchaseCode(undefined)).toBe("");
  });
});
