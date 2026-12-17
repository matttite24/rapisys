import { SCHEMA_MESSAGE, isSchemaError, logDbError } from "@/lib/db-error";
import { FormLoading } from "@/components/form-loading";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { PartyForm } from "@/components/party-form";
import { SupplierCreditNotes } from "@/components/supplier-credit-notes";
import type { CreditNote } from "@/lib/credit-notes";
import { PARTIES, isClientType, type Party, type PartyKind } from "@/lib/parties";
import { getMyRole, getOrgId } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

type Params = Promise<{ org: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;
type IdParams = Promise<{ org: string; id: string }>;


async function NewForm({ kind, params, searchParams }: { kind: PartyKind; params: Params; searchParams?: Search }) {
  await connection();
  const { org } = await params;
  const search = searchParams ? await searchParams : {};
  const type = typeof search.tipo === "string" && isClientType(search.tipo) ? search.tipo : undefined;
  return <PartyForm kind={kind} org={org} defaultClientType={type} />;
}

export function PartyNewPage({ kind, params, searchParams }: { kind: PartyKind; params: Params; searchParams?: Search }) {
  return (
    <>
      {/* El título lo pone el encabezado de la sección; aquí solo queda para lectores de pantalla. */}
      <h1 className="sr-only">{PARTIES[kind].newLabel}</h1>
      <Suspense fallback={<FormLoading />}>
        <NewForm kind={kind} params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function EditForm({ kind, params }: { kind: PartyKind; params: IdParams }) {
  await connection();
  const cfg = PARTIES[kind];
  const { org, id } = await params;
  const orgId = await getOrgId(org);
  if (!orgId) notFound();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from(cfg.table)
    .select(kind === "clients" ? "id, name, ruc, address, client_type" : kind === "suppliers" ? "id, name, trade_name, ruc, address, city, company_contact, seller_contact" : "id, name, ruc, address")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) { logDbError("directorio: editar", error); return <p role="alert" className="p-6 text-sm text-destructive">{isSchemaError(error) ? SCHEMA_MESSAGE : "No se pudo cargar el registro."}</p>; }
  if (!data) notFound();

  const role = await getMyRole(orgId);
  const form = <PartyForm kind={kind} org={org} party={data as unknown as Party} canDelete={role === "admin"} />;
  if (kind !== "suppliers") return form;

  // Notas de crédito del proveedor, con lo que se ha usado de cada una.
  const { data: noteRows, error: noteError } = await supabase
    .from("supplier_credit_notes")
    .select("id, supplier_id, number, issued_on, amount_cents, purchase_id, notes, purchases(number)")
    .eq("organization_id", orgId)
    .eq("supplier_id", id)
    .order("issued_on", { ascending: false })
    .limit(200);
  if (noteError) logDbError("proveedor: notas de crédito", noteError);
  type NRow = { id: string; supplier_id: string; number: string; issued_on: string; amount_cents: number; purchase_id: string | null; notes: string; purchases: { number: string } | { number: string }[] | null };
  const list = (noteRows ?? []) as unknown as NRow[];
  const { data: usedRows } = list.length ? await supabase.from("purchase_payments").select("credit_note_id, amount_cents").in("credit_note_id", list.map((n) => n.id)) : { data: [] };
  const used = new Map<string, number>();
  for (const r of (usedRows ?? []) as { credit_note_id: string; amount_cents: number }[]) used.set(r.credit_note_id, (used.get(r.credit_note_id) ?? 0) + Number(r.amount_cents));
  const notes: CreditNote[] = list.map((n) => ({
    id: n.id, supplier_id: n.supplier_id, number: n.number, issued_on: n.issued_on, amount_cents: Number(n.amount_cents),
    purchase_id: n.purchase_id, purchase_number: (Array.isArray(n.purchases) ? n.purchases[0]?.number : n.purchases?.number) ?? null,
    notes: n.notes, used_cents: used.get(n.id) ?? 0,
  }));
  const party = data as unknown as Party;
  return (
    <>
      {form}
      {!noteError && <SupplierCreditNotes org={org} supplier={{ id, name: party.name }} notes={notes} canManage={role === "admin" || role === "operator"} />}
    </>
  );
}

export function PartyEditPage({ kind, params }: { kind: PartyKind; params: IdParams }) {
  return (
    <>
      <h1 className="sr-only">Editar {PARTIES[kind].singular}</h1>
      <Suspense fallback={<FormLoading />}>
        <EditForm kind={kind} params={params} />
      </Suspense>
    </>
  );
}
