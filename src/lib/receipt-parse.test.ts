import { describe, expect, it } from "vitest";
import { matchBank, parseReceipt } from "./receipt-parse";

const SAMPLE = `¡Transferencia exitosa!
$ 255,49
A Importadora Electric Jordan S.a...
El 04 de diciembre de 2026
De Alvear Arevalo Diego Andres
Cuenta destino *** *** 3217
Banco destino Banco Pichincha
Cuenta origen 210 023 1771
N. de comprobante 56335321
Motivo Compresor Ac y Trompo...
Verificar la transacción con este QR.`;

describe("parseReceipt", () => {
  it("toma monto, fecha, comprobante, cuenta, destinatario y motivo", () => {
    expect(parseReceipt(SAMPLE)).toEqual({
      amountCents: 25549,
      date: "2026-12-04",
      reference: "56335321",
      accountDigits: "2100231771",
      payee: "Importadora Electric Jordan S.a",
      reason: "Compresor Ac y Trompo",
    });
  });
  it("tolera el OCR: signo, letras cambiadas, espacios y número en el renglón de abajo", () => {
    expect(parseReceipt("N° de comprobante: 56335321").reference).toBe("56335321");
    expect(parseReceipt("N. de comprobonte 5633 5321").reference).toBe("56335321");
    expect(parseReceipt("N. de comprobante\n56335321\nMotivo x").reference).toBe("56335321");
    expect(parseReceipt("Cuenta origen 210 023 1771\nN. de 56335321").reference).toBe("56335321");
  });
  it("cifras confundidas por el OCR y la palabra ilegible", () => {
    expect(parseReceipt("N. de comprobante 5633532l").reference).toBe("56335321");
    expect(parseReceipt("N. de cornprobante    S6335321").reference).toBe("56335321");
    expect(parseReceipt("Cuenta origen 210 023 1771\nN. de c0mprobante 56335321").reference).toBe("56335321");
    expect(parseReceipt("Cuenta origen 210 023 1771\nMotivo x\n56335321").reference).toBe("56335321");
  });
  it("etiquetas y valores en columnas separadas", () => {
    const cols = "Cuenta destino\nBanco destino\nCuenta origen\nN. de comprobante\nMotivo\n*** *** 3217\nBanco Pichincha\n210 023 1771\n56335321\nCompresor Ac y Trompo...";
    expect(parseReceipt(cols)).toMatchObject({ reference: "56335321", accountDigits: "2100231771" });
  });
  it("miles con punto y coma decimal", () => {
    expect(parseReceipt("$ 1.234,50").amountCents).toBe(123450);
    expect(parseReceipt("$ 1,234.50").amountCents).toBe(123450);
  });
  it("lo que no está queda vacío", () => {
    expect(parseReceipt("nada útil")).toEqual({});
  });
});

describe("matchBank", () => {
  const banks = [{ id: "a", label: "Pichincha · 2100231771" }, { id: "b", label: "Guayaquil · 0012345678" }];
  it("por número completo o por los últimos 4 dígitos", () => {
    expect(matchBank("2100231771", banks)).toBe("a");
    expect(matchBank("999995678", banks)).toBe("b");
    expect(matchBank("1111", banks)).toBeUndefined();
  });
});
