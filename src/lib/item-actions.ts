"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseCents, parseDecimal } from "@/lib/money";
import type { PriceRow, SpecRow } from "@/lib/items";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { requireUser } from "@/lib/auth";
import { diffFields, logActivity } from "@/lib/activity";

const ITEM_FIELDS = {
  name: "Nombre", tdr_name: "Nombre en TDR", sku: "SKU", internal_code: "Código interno", barcode: "Código de barras", unit: "Unidad",
  description: "Descripción", category_id: "Categoría", part_numbers: "Números de parte", margin_percent: "Margen (%)", is_active: "Activo",
  prices: "Costos por proveedor", assets: "Activos relacionados",
};

export type ItemState =
  | { error?: string; fields?: Record<string, string> }
  | undefined;

const NEW = "__new__";
const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

function json<T>(fd: FormData, key: string, fallback: T): T {
  try {
    return JSON.parse(text(fd, key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}

export async function saveItem(
  org: string,
  id: string | null,
  _: ItemState,
  formData: FormData,
): Promise<ItemState> {
  const fields: Record<string, string> = {};

  const name = text(formData, "name");
  if (!name) fields.name = "Escribe el nombre del item.";

  if (text(formData, "tdr_name").length > 300) fields.tdr_name = "Máximo 300 caracteres.";

  const categoryChoice = text(formData, "category_id");
  const newCategory = text(formData, "new_category");
  if (categoryChoice === NEW && !newCategory) {
    fields.new_category = "Escribe el nombre de la categoría.";
  }

  const partNumbers = [1, 2, 3].map((n) => text(formData, `part_${n}`)).filter(Boolean);

  // Especificación técnica: filas clave-valor, sin claves repetidas.
  const specs: Record<string, string> = {};
  const specKeys = new Set<string>();
  for (const row of json<SpecRow[]>(formData, "specs", [])) {
    const key = String(row.key ?? "").trim();
    const value = String(row.value ?? "").trim();
    if (!key && !value) continue;
    if (!key) {
      fields.specs = "Cada especificación necesita un nombre.";
      break;
    }
    if (specKeys.has(key.toLowerCase())) {
      fields.specs = `La especificación "${key}" está repetida.`;
      break;
    }
    specKeys.add(key.toLowerCase());
    specs[key] = value;
  }

  // Costos por proveedor.
  const prices: { supplier_id: string; unit_cost_cents: number; vat_rate: number; supplier_sku: string }[] = [];
  const seen = new Set<string>();
  for (const row of json<PriceRow[]>(formData, "prices", [])) {
    if (!row.supplier_id && !row.unit_cost) continue;
    const cost = parseCents(String(row.unit_cost ?? ""));
    const vat = parseDecimal(String(row.vat_rate ?? ""));
    if (!row.supplier_id) {
      fields.prices = "Elige el proveedor en cada costo.";
      break;
    }
    if (!cost.ok) {
      fields.prices = cost.error;
      break;
    }
    if (vat === null) {
      fields.prices = "El IVA debe ser un porcentaje válido.";
      break;
    }
    if (seen.has(row.supplier_id)) {
      fields.prices = "Un proveedor aparece más de una vez.";
      break;
    }
    seen.add(row.supplier_id);
    prices.push({
      supplier_id: row.supplier_id,
      unit_cost_cents: cost.cents,
      vat_rate: vat,
      supplier_sku: String(row.supplier_sku ?? "").trim(),
    });
  }

  const marginChoice = text(formData, "margin");
  const margin = parseDecimal(marginChoice === "custom" ? text(formData, "margin_custom") : marginChoice);
  if (margin === null || margin > 1000) fields.margin = "Escribe un margen válido entre 0 y 1000, por ejemplo 40.";

  if (Object.keys(fields).length) return { fields };

  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };

  const supabase = await createClient();
  // Estado anterior, solo al editar: sirve para anotar qué cambió.
  const before = id ? await itemSnapshot(supabase, orgId, id) : null;
  const { data: savedId, error } = await supabase.rpc("save_item", {
    p_org: orgId,
    p_id: id,
    p_item: {
      name,
      tdr_name: text(formData, "tdr_name"),
      sku: text(formData, "sku"),
      internal_code: text(formData, "internal_code"),
      barcode: text(formData, "barcode"),
      unit: text(formData, "unit"),
      description: text(formData, "description"),
      category_id: categoryChoice === NEW ? "" : categoryChoice,
      new_category: categoryChoice === NEW ? newCategory : "",
      part_numbers: partNumbers,
      specs,
      margin_percent: margin,
      is_active: text(formData, "is_active") !== "inactive",
    },
    p_prices: prices,
    p_asset_ids: json<string[]>(formData, "asset_ids", []),
  });

  if (error) {
    if (error.code === "23505") {
      return { fields: { sku: "Ya existe un item con ese SKU. Usa otro." } };
    }
    if (error.code === "42501") return { error: "No tienes permiso para guardar items." };
    logDbError("saveItem", error);
    if (isSchemaError(error)) return { error: SCHEMA_MESSAGE };
    return { error: "No se pudo guardar el item. Revisa los datos e inténtalo de nuevo." };
  }

  const itemId = (savedId as string | null) ?? id;
  if (itemId) {
    const after = id ? await itemSnapshot(supabase, orgId, itemId) : null;
    await logActivity({
      orgId, entity: "item", entityId: itemId, label: name,
      action: id ? "update" : "create",
      summary: id ? "Editó el item" : "Creó el item",
      detail: id && before && after ? itemDiff(before, after) : undefined,
    });
  }

  revalidatePath(`/${org}/bodega`);
  redirect(`/${org}/bodega`);
}

function itemDiff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const detail = diffFields(ITEM_FIELDS, before, after);
  for (const [key, label] of [["prices", ITEM_FIELDS.prices], ["assets", ITEM_FIELDS.assets]] as const) {
    if (!detail[label] && before[`_${key}`] !== after[`_${key}`]) detail[label] = [String(before[key] || "—"), `${after[key] || "—"} (modificados)`];
  }
  return detail;
}

// Los campos del item que se comparan para el historial (costos y activos, resumidos).
async function itemSnapshot(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, id: string): Promise<Record<string, unknown> | null> {
  const [item, prices, assets] = await Promise.all([
    supabase.from("items").select("name, tdr_name, sku, internal_code, barcode, unit, description, category_id, part_numbers, margin_percent, is_active").eq("id", id).eq("organization_id", orgId).maybeSingle(),
    supabase.from("item_supplier_prices").select("supplier_id, unit_cost_cents, vat_rate, supplier_sku").eq("item_id", id).order("supplier_id"),
    supabase.from("item_assets").select("asset_id").eq("item_id", id).order("asset_id"),
  ]);
  if (!item.data) return null;
  const list = (prices.data ?? []) as { supplier_id: string; unit_cost_cents: number; vat_rate: number; supplier_sku: string | null }[];
  return {
    ...item.data,
    category_id: item.data.category_id ? "con categoría" : "",
    part_numbers: ((item.data.part_numbers ?? []) as string[]).join(", "),
    margin_percent: Number(item.data.margin_percent),
    prices: list.length ? `${list.length} proveedor(es)` : "",
    assets: ((assets.data ?? []) as { asset_id: string }[]).length ? `${(assets.data ?? []).length} activo(s)` : "",
    // Claves completas: detectan cambios que el resumen no muestra (otro costo, otro activo).
    _prices: list.map((p) => `${p.supplier_id}:${p.unit_cost_cents}:${Number(p.vat_rate)}:${p.supplier_sku ?? ""}`).join("|"),
    _assets: ((assets.data ?? []) as { asset_id: string }[]).map((a) => a.asset_id).join("|"),
  };
}

export async function deleteItem(org: string, id: string): Promise<ItemState> {
  await requireUser();
  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };

  const supabase = await createClient();
  const { data: gone } = await supabase.from("items").select("name").eq("id", id).eq("organization_id", orgId).maybeSingle();
  const { data, error } = await supabase
    .from("items")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) {
    return {
      error:
        error.code === "23503"
          ? "No se puede eliminar: el item se usa en otros registros. Márcalo como inactivo."
          : "No se pudo eliminar. Inténtalo de nuevo.",
    };
  }
  if (!data?.length) return { error: "Solo los administradores pueden eliminar items." };
  await logActivity({ orgId, entity: "item", entityId: id, label: gone?.name, action: "delete", summary: "Eliminó el item" });
  revalidatePath(`/${org}/bodega`);
  redirect(`/${org}/bodega`);
}
