import { expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ getUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/orgs", () => ({ getOrgId: vi.fn() }));

import { diffFields } from "@/lib/activity";

const labels = { name: "Nombre", active: "Activo", note: "Nota" };

it("devuelve solo los campos que cambiaron, con nombres legibles", () => {
  const d = diffFields(labels, { name: "A", active: true, note: null }, { name: "B", active: true, note: "" });
  expect(d).toEqual({ Nombre: ["A", "B"] });
});

it("muestra Sí/No y — para vacíos", () => {
  const d = diffFields(labels, { name: "A", active: true, note: null }, { name: "A", active: false, note: "x" });
  expect(d).toEqual({ Activo: ["Sí", "No"], Nota: ["—", "x"] });
});
