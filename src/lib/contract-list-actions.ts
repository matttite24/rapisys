"use server";

import { revalidatePath } from "next/cache";
import { ASSET_KIND_LABEL, type AssetKind } from "@/lib/items";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import { cleanSearch } from "@/lib/search";
import { SCHEMA_MESSAGE, isSchemaError, logDbError, type DbError } from "@/lib/db-error";
import { requireUser } from "@/lib/auth";
import { logProcess } from "@/lib/activity";

// `id` solo viene al crear: la lista nueva, para abrirla.
export type ListState = { error?: string; fields?: Record<string, string>; id?: string } | undefined;

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const refresh = (org: string, contractId: string) =>
  revalidatePath(`/${org}/contratos/${contractId}`, "layout");

function friendly(error: DbError) {
  if (error.code === "42501") return "No tienes permiso para hacer esto.";
  if (error.message === "has_deliveries") return "Ya tiene entregas registradas: no se puede eliminar.";
  logDbError("lista", error);
  if (isSchemaError(error)) return SCHEMA_MESSAGE;
  return "No se pudo completar la acción. Inténtalo de nuevo.";
}

const LIMITS = { name: 200 };

// Crear una lista pide solo el nombre. Si viene de un activo del catálogo, sus datos se leen del activo.
export async function createList(org: string, contractId: string, formData: FormData): Promise<ListState> {
  await requireUser();
  const name = text(formData, "name");
  const assetId = text(formData, "asset_id");
  if (!name) return { fields: { name: "Escribe el nombre del activo o de la lista." } };
  if (name.length > LIMITS.name) return { fields: { name: `Máximo ${LIMITS.name} caracteres.` } };

  const supabase = await createClient();
  const { data: contract } = await supabase
    .from("contracts")
    .select("organization_id, status")
    .eq("id", contractId)
    .maybeSingle();
  if (!contract) return { error: "No encontramos el proceso." };
  if (contract.status !== "in_progress") {
    return { error: "Las listas se crean cuando el proceso está En ejecución." };
  }

  const { data, error } = await supabase
    .from("contract_lists")
    .insert({
      organization_id: contract.organization_id,
      contract_id: contractId,
      name,
      asset_id: assetId || null,
    })
    .select("id")
    .single();
  if (error) return { error: friendly(error) };
  await logProcess(org, contractId, `Creó la lista «${name}»`, "list_create");
  refresh(org, contractId);
  return { id: data.id as string };
}

// Corrige una lista ya creada. Si es de un activo del catálogo, los datos de la máquina
// (tipo, marca, modelo, serie, serie del motor, año, identificación y otro) son del activo y se corrigen ahí.
export async function updateList(
  org: string,
  contractId: string,
  listId: string,
  formData: FormData,
): Promise<ListState> {
  await requireUser();
  const name = text(formData, "name");
  const fields: Record<string, string> = {};
  if (!name) fields.name = "Escribe el nombre del activo o de la lista.";
  else if (name.length > LIMITS.name) fields.name = `Máximo ${LIMITS.name} caracteres.`;

  const asset = {
    unit_number: text(formData, "unit_number"),
    brand: text(formData, "brand"),
    model: text(formData, "model"),
    serial: text(formData, "serial"),
    engine: text(formData, "engine"),
    identifier: text(formData, "identifier"),
  };
  const other = text(formData, "other");
  const yearRaw = text(formData, "year");
  const year = yearRaw ? Number(yearRaw) : null;
  const kind = text(formData, "kind");
  for (const [key, value] of Object.entries(asset)) {
    if (value.length > 100) fields[key] = "Máximo 100 caracteres.";
  }
  if (other.length > 200) fields.other = "Máximo 200 caracteres.";
  if (year !== null && (!Number.isInteger(year) || year < 1950 || year > 2100)) fields.year = "Escribe un año entre 1950 y 2100.";
  if (Object.keys(fields).length) return { fields };

  const supabase = await createClient();
  const { data: list } = await supabase
    .from("contract_lists")
    .select("asset_id, name")
    .eq("id", listId)
    .eq("contract_id", contractId)
    .maybeSingle();
  if (!list) return { error: "No encontramos la lista." };

  if (list.asset_id) {
    if (!(kind in ASSET_KIND_LABEL)) return { fields: { kind: "Elige el tipo de activo." } };
    const { data, error } = await supabase
      .from("assets")
      .update({
        kind: kind as AssetKind,
        name,
        unit_number: asset.unit_number || null,
        brand: asset.brand || null,
        model: asset.model || null,
        serial: asset.serial || null,
        engine: asset.engine || null,
        year,
        identifier: asset.identifier || null,
        other: other || null,
      })
      .eq("id", list.asset_id)
      .select("id");
    if (error) return { error: friendly(error) };
    if (!data?.length) return { error: "No tienes permiso para editar este activo." };
  }

  const { data, error } = await supabase
    .from("contract_lists")
    .update({ name })
    .eq("id", listId)
    .eq("contract_id", contractId)
    .select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso para editar esta lista." };
  await logProcess(org, contractId, `Editó la lista «${name}»`, "list_update", list.name !== name ? { Nombre: [list.name, name] } : undefined);
  refresh(org, contractId);
  return { id: listId };
}

// Una lista creada sin activo (lista general) pasa a ser la de un activo del catálogo: toma su nombre y sus datos, igual que si se
// hubiera creado con él. Las líneas no cambian; las que ya tenían un activo propio lo conservan.
export async function setListAsset(org: string, contractId: string, listId: string, assetId: string): Promise<ListState> {
  await requireUser();
  const supabase = await createClient();
  const { data: list } = await supabase
    .from("contract_lists")
    .select("asset_id, organization_id, name")
    .eq("id", listId)
    .eq("contract_id", contractId)
    .maybeSingle();
  if (!list) return { error: "No encontramos la lista." };
  if (list.asset_id) return { error: "Esta lista ya tiene un activo." };
  const { data: asset } = await supabase
    .from("assets")
    .select("id, name")
    .eq("id", assetId)
    .eq("organization_id", list.organization_id)
    .maybeSingle();
  if (!asset) return { error: "No encontramos el activo." };

  const { data, error } = await supabase
    .from("contract_lists")
    .update({ asset_id: asset.id, name: asset.name })
    .eq("id", listId)
    .eq("contract_id", contractId)
    .is("asset_id", null)
    .select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No se pudo asignar el activo. Actualiza la pantalla e inténtalo de nuevo." };
  await logProcess(org, contractId, `Asignó el activo «${asset.name}» a la lista`, "list_asset", { Lista: [list.name, asset.name] });
  refresh(org, contractId);
  return { id: listId };
}

// Borra la lista con todas sus líneas.
export async function deleteList(org: string, contractId: string, listId: string): Promise<ListState> {
  await requireUser();
  const supabase = await createClient();
  const { data: gone } = await supabase.from("contract_lists").select("name").eq("id", listId).eq("contract_id", contractId).maybeSingle();
  const { data, error } = await supabase
    .from("contract_lists")
    .delete()
    .eq("id", listId)
    .eq("contract_id", contractId)
    .select("id");
  if (error) return { error: friendly(error) };
  if (!data?.length) return { error: "No tienes permiso para eliminar esta lista." };
  await logProcess(org, contractId, `Eliminó la lista «${gone?.name ?? ""}»`.replace(" «»", ""), "list_delete");
  refresh(org, contractId);
}

export type AssetResult = {
  id: string;
  name: string;
  brand: string | null;
  model: string | null;
  serial: string | null;
  unit_number: string | null;
  plate: string | null;
  kind: string | null;
};

// Los últimos activos usados en listas de la organización (los 5 más recientes), para no buscar nada al abrir el modal.
// Si aún no hay listas con activo, los 5 activos creados más recientemente.
export async function recentAssets(org: string): Promise<AssetResult[]> {
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const supabase = await createClient();
  const cols = "id, name, brand, model, serial, unit_number, plate, kind";

  const { data: lists } = await supabase
    .from("contract_lists")
    .select("asset_id")
    .eq("organization_id", orgId)
    .not("asset_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(40);
  const ids = [...new Set(((lists ?? []) as { asset_id: string }[]).map((l) => l.asset_id))].slice(0, 5);

  if (ids.length > 0) {
    const { data } = await supabase.from("assets").select(cols).eq("organization_id", orgId).in("id", ids);
    const byId = new Map(((data ?? []) as AssetResult[]).map((a) => [a.id, a]));
    return ids.map((id) => byId.get(id)).filter((a): a is AssetResult => Boolean(a));
  }
  const { data } = await supabase.from("assets").select(cols).eq("organization_id", orgId).order("created_at", { ascending: false }).limit(5);
  return (data ?? []) as AssetResult[];
}

// Busca activos del catálogo por nombre, marca, modelo o placa.
export async function searchAssets(org: string, q: string): Promise<AssetResult[]> {
  const orgId = await getOrgId(org);
  if (!orgId) return [];
  const term = cleanSearch(q).slice(0, 200);

  const supabase = await createClient();
  let query = supabase
    .from("assets")
    .select("id, name, brand, model, serial, unit_number, plate, kind")
    .eq("organization_id", orgId)
    .order("name").order("id")
    .limit(12); // el selector avisa cuando llega a este tope
  if (term) query = query.or(`name.ilike.%${term}%,brand.ilike.%${term}%,model.ilike.%${term}%,serial.ilike.%${term}%,unit_number.ilike.%${term}%,identifier.ilike.%${term}%,plate.ilike.%${term}%`);
  const { data, error } = await query;
  if (error) throw new Error(friendly(error));
  return (data ?? []) as AssetResult[];
}

export type QuickAssetState = { error?: string; fields?: Record<string, string>; asset?: AssetResult } | undefined;

// Datos de un activo nuevo, desde el modal de crear lista.
export type NewAsset = {
  name: string;
  kind: string;
  unit_number: string;
  brand: string;
  model: string;
  serial: string;
  engine: string;
  year: string;
  identifier: string;
  other: string;
};

// Alta de un activo en el catálogo. Si ya existe el mismo (mismo nombre y misma serie, sin
// distinguir mayúsculas) se reutiliza en vez de duplicarlo.
export async function quickCreateAsset(org: string, input: NewAsset): Promise<QuickAssetState> {
  await requireUser();
  const v = Object.fromEntries(Object.entries(input).map(([k, val]) => [k, String(val ?? "").trim()])) as NewAsset;
  const fields: Record<string, string> = {};
  if (!v.name) fields.name = "Escribe el nombre del activo.";
  else if (v.name.length > 200) fields.name = "Máximo 200 caracteres.";
  if (!(v.kind in ASSET_KIND_LABEL)) fields.kind = "Elige el tipo de activo.";
  for (const key of ["unit_number", "brand", "model", "serial", "engine", "identifier"] as const) {
    if (v[key].length > 100) fields[key] = "Máximo 100 caracteres.";
  }
  if (v.other.length > 200) fields.other = "Máximo 200 caracteres.";
  const year = v.year ? Number(v.year) : null;
  if (year !== null && (!Number.isInteger(year) || year < 1950 || year > 2100)) fields.year = "Escribe un año entre 1950 y 2100.";
  if (Object.keys(fields).length) return { fields };

  const orgId = await getOrgId(org);
  if (!orgId) return { error: "No encontramos la organización." };
  const supabase = await createClient();

  const { data: sameName } = await supabase
    .from("assets")
    .select("id, name, brand, model, serial, unit_number, plate, kind")
    .eq("organization_id", orgId)
    .ilike("name", v.name.replace(/[\\%_]/g, "\\$&"))
    .limit(20);
  const same = (sameName ?? []).find(
    (a) => (a.serial ?? "").toLowerCase() === v.serial.toLowerCase(),
  );
  if (same) return { asset: same as AssetResult };

  const { data, error } = await supabase
    .from("assets")
    .insert({
      organization_id: orgId,
      kind: v.kind as AssetKind,
      name: v.name,
      unit_number: v.unit_number || null,
      brand: v.brand || null,
      model: v.model || null,
      serial: v.serial || null,
      engine: v.engine || null,
      year,
      identifier: v.identifier || null,
      other: v.other || null,
    })
    .select("id, name, brand, model, serial, unit_number, plate, kind")
    .single();
  if (error) return { error: friendly(error) };
  return { asset: data as AssetResult };
}
