import { expect, it } from "vitest";
import { SUPPLIER_COLUMNS, buildSupplierRows, readSuppliersCsv } from "@/lib/supplier-csv";

const all = new Set(SUPPLIER_COLUMNS.map((c) => c.key));

it("lee con ; y tildes, y limpia el RUC", () => {
  const read = readSuppliersCsv("Razón social;Número de RUC;Ciudad;Dirección;Contacto de empresa;Contacto de vendedor\nFerretería;1790012345-001;Quito;Av. 1;Ana;Luis\nOtro;;;;;\n");
  expect(read.error).toBeUndefined();
  const rows = buildSupplierRows(read.rows, all);
  expect(rows[0]).toMatchObject({ name: "FERRETERÍA", ruc: "1790012345001", city: "QUITO", company_contact: "ANA", seller_contact: "LUIS" });
  expect(rows.every((r) => !r.error)).toBe(true);
});

it("marca RUC inválido, nombre vacío y RUC repetido", () => {
  const read = readSuppliersCsv("Nombre,RUC\nA,123\n,111\nB,1790012345001\nC,1790012345001\n");
  const rows = buildSupplierRows(read.rows, all);
  expect(rows.map((r) => !!r.error)).toEqual([true, true, false, true]);
  expect(rows[3].error).toContain("RUC repetido");
});

it("exige la columna Nombre", () => {
  expect(readSuppliersCsv("RUC\n1\n").error).toContain("Razón social");
});

it("pasa los datos a mayúsculas", () => {
  const read = readSuppliersCsv("Razón social;Ciudad;Contacto de vendedor\nFerretería ñandú;quito;luis mora\n");
  const [row] = buildSupplierRows(read.rows, all);
  expect(row).toMatchObject({ name: "FERRETERÍA ÑANDÚ", city: "QUITO", seller_contact: "LUIS MORA" });
});
