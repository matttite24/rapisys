import { describe, expect, it } from "vitest";
import { guessEntryType } from "@/lib/bank-entries";
import { ledgerRange, matchLines, parseAmount, parseStatement, parseStatementDate, sameAccount, type LedgerRow } from "@/lib/bank-statement";

const head = [
  ["Fecha de Ultimo Corte:", "08-10-2026", "Razón Social:", "TITE"],
  ["Fecha este Corte:", "06-11-2026", "Cuenta:", "2206748226"],
  ["Saldo Anterior:", "100.00"],
  ["Saldo Actual:", "190.50"],
  ["DETALLE DE MOVIMIENTOS"],
  ["FECHA", "OFIC.", "N.DOC.", "DESCRIPCION", "DEBITO", "CREDITO", "SALDO"],
];

describe("fechas y montos", () => {
  it("lee fechas con y sin año", () => {
    expect(parseStatementDate("06-11-2026")).toBe("2026-11-06");
    expect(parseStatementDate("2026-11-06")).toBe("2026-11-06");
    expect(parseStatementDate("12-oct.", "2026-11-06")).toBe("2026-10-12");
    expect(parseStatementDate("04-nov.", "2026-11-06")).toBe("2026-11-04");
    expect(parseStatementDate("28-dic.", "2027-01-05")).toBe("2026-12-28");
    expect(parseStatementDate("31-02-2026")).toBeNull();
    expect(parseStatementDate("hola")).toBeNull();
  });
  it("lee montos", () => {
    expect(parseAmount("1338.99")).toBe(133899);
    expect(parseAmount("1.338,99")).toBe(133899);
    expect(parseAmount("1,338.99")).toBe(133899);
    expect(parseAmount("0.00")).toBe(0);
    expect(parseAmount("10")).toBe(1000);
    expect(parseAmount("-5.5")).toBe(-550);
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("")).toBeNull();
  });
});

describe("parseStatement", () => {
  const grid = [
    ...head,
    ["12-oct.", "12", "58246020", "TRANSFERENCIA INTERBANCARIA ENVIADA", "10.50", "0.00", "89.50"],
    ["05-nov.", "12", "34263100", "17637401-JARDIN TRAVEL S-RW-1600506149", "0.00", "101.00", "190.50"],
  ];
  it("lee cabecera, líneas y cuadra los saldos", () => {
    const s = parseStatement(grid);
    expect(s.error).toBeUndefined();
    expect(s.account).toBe("2206748226");
    expect(s.cutDate).toBe("2026-11-06");
    expect(s.lines).toHaveLength(2);
    expect(s.lines[0]).toMatchObject({ date: "2026-10-12", doc: "58246020", direction: "out", amount_cents: 1050 });
    expect(s.lines[1]).toMatchObject({ date: "2026-11-05", direction: "in", amount_cents: 10100 });
    expect(s.balanced).toBe(true);
  });
  it("avisa si los saldos no cuadran", () => {
    const bad = grid.map((r) => (r[0] === "Saldo Actual:" ? ["Saldo Actual:", "999.00"] : r));
    expect(parseStatement(bad).balanced).toBe(false);
  });
  it("sin tabla de movimientos da error", () => {
    expect(parseStatement([["hola"]]).error).toMatch(/tabla de movimientos/);
  });
  it("compara cuentas por dígitos", () => {
    expect(sameAccount("2206748226", "2206748226")).toBe(true);
    expect(sameAccount("2206748226", "2206-748226")).toBe(true);
    expect(sameAccount("2206748226", "111")).toBe(false);
    expect(sameAccount("", "111")).toBeNull();
  });
});

describe("matchLines", () => {
  const line = (index: number, date: string, doc: string, direction: "in" | "out", amount_cents: number) => ({
    index, date, office: "", doc, description: "", direction, amount_cents, balance_cents: null,
  });
  const row = (id: string, on_date: string, delta_cents: number, reference = "", reconciled_at: string | null = null): LedgerRow => ({
    kind: "payment", id, on_date, concept: id, reference, reconciled_at, delta_cents,
  });

  it("empareja por monto, sentido y fecha cercana", () => {
    const m = matchLines([line(1, "2026-10-12", "", "out", 1050)], [row("a", "2026-10-13", -1050)]);
    expect(m[0]?.id).toBe("a");
  });
  it("no empareja con otro monto, sentido o fecha lejana", () => {
    expect(matchLines([line(1, "2026-10-12", "", "out", 1050)], [row("a", "2026-10-12", 1050)])[0]).toBeNull();
    expect(matchLines([line(1, "2026-10-12", "", "out", 1050)], [row("a", "2026-10-12", -1000)])[0]).toBeNull();
    expect(matchLines([line(1, "2026-10-12", "", "out", 1050)], [row("a", "2026-10-20", -1050)])[0]).toBeNull();
  });
  it("cada movimiento del sistema se usa una sola vez", () => {
    const m = matchLines(
      [line(1, "2026-10-12", "", "out", 200), line(2, "2026-10-12", "", "out", 200)],
      [row("a", "2026-10-12", -200)],
    );
    expect(m.filter(Boolean)).toHaveLength(1);
  });
  it("dos líneas iguales emparejan con dos movimientos iguales (reimportar no duplica)", () => {
    const m = matchLines(
      [line(1, "2026-10-12", "1", "out", 200), line(2, "2026-10-12", "2", "out", 200)],
      [row("a", "2026-10-12", -200, "2"), row("b", "2026-10-12", -200, "1")],
    );
    expect(m[0]?.id).toBe("b");
    expect(m[1]?.id).toBe("a");
  });
  it("prefiere la fecha más cercana", () => {
    const m = matchLines([line(1, "2026-10-12", "", "out", 500)], [row("lejos", "2026-10-15", -500), row("cerca", "2026-10-12", -500)]);
    expect(m[0]?.id).toBe("cerca");
  });
  it("pide el rango con la tolerancia", () => {
    expect(ledgerRange([line(1, "2026-10-12", "", "out", 1), line(2, "2026-11-05", "", "in", 1)])).toEqual({ from: "2026-10-09", to: "2026-11-08" });
    expect(ledgerRange([])).toBeNull();
  });
});

describe("guessEntryType", () => {
  it.each([
    ["TRANSFERENCIA INTERBANCARIA ENVIADA", "out", "transfer_sent"],
    ["TRANSFERENCIA INTERNET", "in", "transfer_received"],
    ["PAGO PRESTAMO", "out", "loan_payment"],
    ["****RETENCION IVASD      APPLE.COM", "out", "tax"],
    ["IMPUESTO ISD         APPLE.COM", "out", "tax"],
    ["**TARIFA USO POS       ESTACION", "out", "fee"],
    ["IVA COBRADO          ESTACION", "out", "tax"],
    ["CNSM GAS        ESTACION DE SERVICIOS TE", "out", "card"],
    ["RETIRO ATM BP   REC. TENA 1", "out", "withdrawal"],
    ["DEPOSITO       9162", "in", "deposit"],
    ["17637401-JARDIN TRAVEL S-RW-1600506149", "in", "transfer_received"],
    ["17645766-MASTERCARD BP  -8E-52132900036", "out", "card_payment"],
    ["17540277-REG EN CTA-T3-117934218", "in", "refund"],
    ["ALGO RARO", "in", "other_in"],
    ["ALGO RARO", "out", "other_out"],
  ] as const)("%s (%s) → %s", (d, dir, type) => {
    expect(guessEntryType(d, dir)).toBe(type);
  });
});
