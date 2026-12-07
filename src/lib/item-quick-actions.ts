"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { diffFields, logActivity } from "@/lib/activity";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { getOrgId } from "@/lib/orgs";
import { cleanSearch } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

// Edición rápida de un item (el cajón compartido): solo los datos de identificación. Los costos por proveedor, las especificaciones y
// los activos relacionados se editan en la ficha completa y aquí no se tocan.
export type QuickItem = {
  id: string;
  name: string;
  tdrName: string;
  sku: string;
  internalCode: string;
  barcode: string;
  unit: string;
  description: string;
  partNumbers: [string, string, string];
  isActive: boolean;
  isService: boolean;
  onHand: number;
};

export type QuickItemInput = Omit<QuickItem, "id" | "isService" | "onHand">;
export type QuickItemResult = { error?: string; fields?: Record<string, string> };

const LABELS = {
  name: "Nombre", tdr_name: "Nombre en TDR", sku: "SKU", internal_code: "Código interno", barcode: "Código de barras", unit: "Unidad",
  description: "Descripción", part_numbers: "Números de parte", is_active: "Activo",
};
const COLUMNS = "id, name, tdr_name, sku, internal_code, barcode, unit, description, part_numbers, is_active, is_service";

// Activos del catálogo para vincular a un item: se buscan por nombre, marca, modelo, placa o serie (no se carga todo el catálogo).
export type AssetChoice = { id: string; name: string; kind: string; detail: string };
export async function searchAssetChoices(org: string, q: string): Promise<AssetChoice[]> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const term = cleanSearch(q).slice(0, 100);
  const supabase = await createClient();
  let query = supabase.from("assets").select("id, name, kind, brand, model, year, plate").eq("organization_id", orgId).order("name").order("id").limit(15);
  if (term) query = query.or(`name.ilike.%${term}%,brand.ilike.%${term}%,model.ilike.%${term}%,serial.ilike.%${term}%,unit_number.ilike.%${term}%,identifier.ilike.%${term}%,plate.ilike.%${term}%`);
  const { data, error } = await query;
  if (error) {
    logDbError("activos: búsqueda", error);
    throw new Error("No se pudo buscar.");
  }
  return ((data ?? []) as { id: string; name: string; kind: string; brand: string | null; model: string | null; year: number | null; plate: string | null }[]).map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    detail: [a.brand, a.model, a.year, a.plate].filter(Boolean).join(" · "),
  }));
}

export async function getQuickItem(org: string, id: string): Promise<{ item?: QuickItem; error?: string }> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const [item, stock] = await Promise.all([
    supabase.from("items").select(COLUMNS).eq("id", id).eq("organization_id", orgId).maybeSingle(),
    supabase.from("item_stock").select("on_hand").eq("item_id", id).maybeSingle(),
  ]);
  if (item.error) {
    logDbError("item rápido", item.error);
    return { error: isSchemaError(item.error) ? SCHEMA_MESSAGE : "No se pudo cargar el item." };
  }
  const r = item.data as Record<string, unknown> | null;
  if (!r) return { error: "El item ya no existe." };
  const parts = ((r.part_numbers as string[] | null) ?? []).slice(0, 3);
  return {
    item: {
      id: String(r.id),
      name: String(r.name ?? ""),
      tdrName: String(r.tdr_name ?? ""),
      sku: String(r.sku ?? ""),
      internalCode: String(r.internal_code ?? ""),
      barcode: String(r.barcode ?? ""),
      unit: String(r.unit ?? ""),
      description: String(r.description ?? ""),
      partNumbers: [parts[0] ?? "", parts[1] ?? "", parts[2] ?? ""],
      isActive: r.is_active !== false,
      isService: r.is_service === true,
      onHand: Number((stock.data as { on_hand: number } | null)?.on_hand ?? 0),
    },
  };
}

export async function updateQuickItem(org: string, id: string, input: QuickItemInput): Promise<QuickItemResult> {
  await requireUser();
  const fields: Record<string, string> = {};
  const clean = (v: string, max: number, key: string, label: string) => {
    const t = String(v ?? "").trim();
    if (t.length > max) fields[key] = `${label}: máximo ${max} caracteres.`;
    return t;
  };
  const name = clean(input.name, 300, "name", "Nombre");
  if (!name) fields.name = "Escribe el nombre del item.";
  const tdr = clean(input.tdrName, 300, "tdrName", "Nombre en TDR");
  const sku = clean(input.sku, 60, "sku", "SKU");
  const internal = clean(input.internalCode, 60, "internalCode", "Código interno");
  const barcode = clean(input.barcode, 60, "barcode", "Código de barras");
  const unit = clean(input.unit, 30, "unit", "Unidad");
  const description = clean(input.description, 2000, "description", "Descripción");
  const parts = input.partNumbers.map((p) => String(p ?? "").trim()).filter(Boolean);
  if (parts.some((p) => p.length > 60)) fields.partNumbers = "Cada número de parte admite hasta 60 caracteres.";
  if (new Set(parts.map((p) => p.toUpperCase())).size !== parts.length) fields.partNumbers = "Un número de parte está repetido.";
  if (Object.keys(fields).length) return { fields };

  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();
  const { data: before } = await supabase.from("items").select("name, tdr_name, sku, internal_code, barcode, unit, description, part_numbers, is_active").eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (!before) return { error: "El item ya no existe." };

  const patch = {
    name,
    tdr_name: tdr || null,
    sku: sku || null,
    internal_code: internal || null,
    barcode: barcode || null,
    unit: unit || null,
    description: description || null,
    part_numbers: parts,
    is_active: input.isActive,
  };
  const { data, error } = await supabase.from("items").update(patch).eq("id", id).eq("organization_id", orgId).select("id");
  if (error) {
    if (error.code === "23505") {
      return { fields: { [internal && /internal/i.test(error.message) ? "internalCode" : "sku"]: "Ya existe un item con ese código. Usa otro." } };
    }
    logDbError("item rápido: guardar", error);
    return { error: isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo guardar el item. Revisa los datos e inténtalo de nuevo." };
  }
  if (!data?.length) return { error: "No tienes permiso para editar items." };

  const asText = (r: Record<string, unknown>) => ({ ...r, part_numbers: ((r.part_numbers as string[] | null) ?? []).join(", ") });
  await logActivity({
    orgId, entity: "item", entityId: id, label: name, action: "update", summary: "Editó el item",
    detail: diffFields(LABELS, asText(before as Record<string, unknown>), asText(patch)),
  });
  // El item aparece en la bodega, en las facturas y en el abastecimiento de los procesos.
  revalidatePath(`/${org}`, "layout");
  return {};
}
