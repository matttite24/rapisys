"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isClientType } from "@/lib/parties";
import { VAT_RATE } from "@/lib/contracts";
import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { parseCents } from "@/lib/money";
import { getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";
import { partyName } from "@/lib/party-name";
import { requireUser } from "@/lib/auth";
import { diffFields, logActivity } from "@/lib/activity";
import { formatCents } from "@/lib/money";

// `fields` asocia cada mensaje con el campo que lo causó; `error` es general.
export type ContractState =
  | { error?: string; fields?: Record<string, string>; saved?: boolean }
  | undefined;

const NEW = "__new__";
const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

type Values = {
  credit: boolean;
  name: string;
  code: string;
  totalCents: number;
  termDays: number;
  startDate: string;
  clientChoice: string;
  managerChoice: string;
};

// Valida todos los campos a la vez, para mostrar todos los problemas juntos.
function parseForm(fd: FormData): { fields: Record<string, string> } | { values: Values } {
  const credit = text(fd, "credit") === "1";
  const name = text(fd, "name");
  const code = text(fd, "code");
  const total = parseCents(text(fd, "total"));
  const termDays = Number(text(fd, "term_days"));
  const startDate = text(fd, "start_date");
  const clientChoice = text(fd, "client_id");
  const managerChoice = text(fd, "manager_id");

  const fields: Record<string, string> = {};
  if (!name) fields.name = "Escribe el nombre del proceso.";
  // Un proceso a crédito nuevo recibe su código interno (CR-0001…) al guardar.
  if (!code && !(credit && !text(fd, "contract_id"))) fields.code = "Escribe el código del proceso.";
  if (!clientChoice) fields.client_id = "Selecciona un cliente o crea uno nuevo.";
  if (clientChoice === NEW && !isClientType(text(fd, "client_type"))) fields.client_type = "Selecciona el tipo de cliente.";
  if (clientChoice === NEW && !text(fd, "client_name")) {
    fields.client_name = "Escribe el nombre del cliente.";
  }
  if (!managerChoice) fields.manager_id = "Selecciona un ejecutivo de negocios o crea uno nuevo.";
  if (managerChoice === NEW && !text(fd, "manager_name")) {
    fields.manager_name = "Escribe el nombre del ejecutivo de negocios.";
  }
  let totalCents = 0;
  // A crédito no hay monto ni plazo: no se validan.
  if (credit) {
    // nada
  } else if (!total.ok) fields.total = total.error;
  else if (total.cents <= 0) fields.total = "El monto debe ser mayor a 0.";
  else totalCents = total.cents;
  if (!credit && (!Number.isInteger(termDays) || termDays <= 0)) {
    fields.term_days = "Escribe los días de plazo como número entero mayor a 0.";
  }
  if (!startDate) fields.start_date = "Elige la fecha de inicio.";

  if (Object.keys(fields).length > 0) return { fields };
  return { values: { credit, name, code, totalCents, termDays, startDate, clientChoice, managerChoice } };
}

// Cliente y responsable: existentes, o se crean aquí mismo.
async function resolveParties(
  organizationId: string,
  fd: FormData,
  v: Values,
): Promise<{ clientId: string; managerId: string } | { error: string }> {
  const supabase = await createClient();

  async function resolve(
    table: "clients" | "contract_managers",
    prefix: "client" | "manager",
    choice: string,
  ): Promise<string | null> {
    if (choice !== NEW) return choice;
    const { data, error } = await supabase
      .from(table)
      .insert({
        organization_id: organizationId,
        ...(table === "clients" ? { client_type: text(fd, "client_type") } : {}),
        name: text(fd, `${prefix}_name`),
        ruc: text(fd, `${prefix}_ruc`) || null,
        address: text(fd, `${prefix}_address`) || null,
      })
      .select("id")
      .single();
    if (error) {
      logDbError(`contrato: no se pudo crear en ${table}`, error);
      return null;
    }
    return data.id;
  }

  const clientId = await resolve("clients", "client", v.clientChoice);
  if (!clientId) return { error: "No se pudo crear el cliente. Inténtalo de nuevo." };
  const managerId = await resolve("contract_managers", "manager", v.managerChoice);
  if (!managerId) return { error: "No se pudo crear el ejecutivo de negocios. Inténtalo de nuevo." };
  return { clientId, managerId };
}

function saveError(scope: string, error: { code?: string; message?: string }): ContractState {
  if (error.code === "23505") {
    return { fields: { code: "Ya existe un proceso con ese código. Usa otro." } };
  }
  logDbError(scope, error);
  if (isSchemaError(error)) return { error: SCHEMA_MESSAGE };
  return {
    error:
      "No se pudo guardar el proceso. Revisa los datos e inténtalo de nuevo; lo que escribiste se conserva.",
  };
}

// Siguiente código interno de procesos a crédito de la organización: CR-0001, CR-0002…
async function nextCreditCode(organizationId: string): Promise<string> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("contracts")
    .select("code")
    .eq("organization_id", organizationId)
    .eq("kind", "credit")
    .like("code", "CR-%")
    .order("code", { ascending: false })
    .limit(1);
  const last = Number(/^CR-(\d+)$/.exec(data?.[0]?.code ?? "")?.[1] ?? 0);
  return `CR-${String(last + 1).padStart(4, "0")}`;
}

export async function createContract(_: ContractState, formData: FormData): Promise<ContractState> {
  await requireUser();
  const org = text(formData, "org");
  const parsed = parseForm(formData);
  if ("fields" in parsed) return { fields: parsed.fields };
  const v = parsed.values;

  const organizationId = await getOrgId(org);
  if (!organizationId) {
    return { error: "No encontramos la organización. Vuelve a abrirla desde el menú." };
  }

  const parties = await resolveParties(organizationId, formData, v);
  if ("error" in parties) return { error: parties.error };

  const supabase = await createClient();
  // Con dos altas a la vez el código puede chocar: se reintenta con el siguiente.
  let error: { code?: string; message?: string } | null = null;
  let createdId: string | null = null;
  let created: { id: string } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = v.credit ? await nextCreditCode(organizationId) : v.code;
    ({ error, data: created } = await supabase.from("contracts").insert({
    organization_id: organizationId,
    code,
    name: v.name,
    client_id: parties.clientId,
    manager_id: parties.managerId,
    // A crédito: sin monto ni plazo, y nace abierto (en ejecución) porque no hay nada que confirmar.
    kind: v.credit ? "credit" : "standard",
    total_cents: v.credit ? null : v.totalCents,
    vat_rate: VAT_RATE,
    term_days: v.credit ? null : v.termDays,
    start_date: v.startDate,
    ...(v.credit ? { status: "in_progress" } : {}),
    }).select("id").maybeSingle());
    createdId = (created?.id as string | undefined) ?? null;
    if (!(error?.code === "23505" && v.credit)) break;
  }
  if (error) return saveError("createContract", error);
  if (createdId) await logActivity({ orgId: organizationId, entity: "process", entityId: createdId, label: v.name, action: "create", summary: "Creó el proceso" });

  revalidatePath(`/${org}/contratos`);
  redirect(`/${org}/contratos`);
}

// Corregir los datos de un proceso, en cualquier estado: cambiar el nombre, el monto o el plazo
// no toca items, stock ni entregas, así que no es destructivo.
export async function updateContract(
  org: string,
  contractId: string,
  _: ContractState,
  formData: FormData,
): Promise<ContractState> {
  await requireUser();
  formData.set("contract_id", contractId);
  const parsed = parseForm(formData);
  if ("fields" in parsed) return { fields: parsed.fields };
  const v = parsed.values;

  const organizationId = await getOrgId(org);
  if (!organizationId) return { error: "No encontramos la organización." };

  const [supabase, parties] = await Promise.all([createClient(), resolveParties(organizationId, formData, v)]);
  if ("error" in parties) return { error: parties.error };

  const { data: before } = await supabase
    .from("contracts")
    .select("code, name, client_id, manager_id, total_cents, term_days, start_date")
    .eq("id", contractId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const { data, error } = await supabase
    .from("contracts")
    .update({
      code: v.code,
      name: v.name,
      client_id: parties.clientId,
      manager_id: parties.managerId,
      ...(v.credit ? {} : { total_cents: v.totalCents, term_days: v.termDays }),
      start_date: v.startDate,
    })
    .eq("id", contractId)
    .eq("organization_id", organizationId)
    .select("id");
  if (error) return saveError("updateContract", error);
  if (!data?.length) return { error: "No encontramos el proceso o no tienes permiso para editarlo." };
  if (before) {
    const money = (c: unknown) => (c === null || c === undefined ? "" : formatCents(Number(c)));
    const detail = diffFields(
      { code: "Código", name: "Nombre", total: "Monto", term: "Plazo (días)", start: "Fecha de inicio" },
      { code: before.code, name: before.name, total: money(before.total_cents), term: before.term_days, start: before.start_date },
      { code: v.code, name: v.name, total: v.credit ? money(before.total_cents) : money(v.totalCents), term: v.credit ? before.term_days : v.termDays, start: v.startDate },
    );
    if (before.client_id !== parties.clientId) {
      const [a, b] = await Promise.all([partyName(organizationId, "client", before.client_id), partyName(organizationId, "client", parties.clientId)]);
      detail["Cliente"] = [a || "—", b || "—"];
    }
    if (before.manager_id !== parties.managerId) {
      const [a, b] = await Promise.all([partyName(organizationId, "manager", before.manager_id), partyName(organizationId, "manager", parties.managerId)]);
      detail["Ejecutivo de negocios"] = [a || "—", b || "—"];
    }
    if (Object.keys(detail).length) await logActivity({ orgId: organizationId, entity: "process", entityId: contractId, label: v.name, action: "update", summary: "Editó los datos del proceso", detail });
  }

  revalidatePath(`/${org}/contratos/${contractId}`);
  revalidatePath(`/${org}/contratos`);
  return { saved: true };
}

// Datos para el formulario de edición del proceso (se piden al abrirlo, no en cada pantalla).
export async function loadContractEdit(org: string, contractId: string) {
  await requireUser();
  const organizationId = await getOrgId(org);
  if (!organizationId) return null;
  const supabase = await createClient();
  const contract = await supabase
      .from("contracts")
      .select("id, name, code, client_id, manager_id, total_cents, start_date, term_days, vat_rate, kind")
      .eq("id", contractId)
      .eq("organization_id", organizationId)
      .maybeSingle();
  if (!contract.data) return null;
  const c = contract.data;
  const [clientName, managerName] = await Promise.all([
    partyName(organizationId, "client", c.client_id),
    partyName(organizationId, "manager", c.manager_id),
  ]);
  return {
    clientName,
    managerName,
    contract: {
      id: c.id as string,
      name: c.name as string,
      code: c.code as string,
      clientId: c.client_id as string,
      managerId: c.manager_id as string,
      credit: c.kind === "credit",
      totalCents: Number(c.total_cents ?? 0),
      vatRate: Number(c.vat_rate),
      startDate: c.start_date as string,
      termDays: Number(c.term_days ?? 0),
    },
  };
}
