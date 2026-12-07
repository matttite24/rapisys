-- Notas de crédito de proveedores.
--  * supplier_credit_notes: la nota que emite el proveedor (número, monto con IVA, factura de origen opcional). Vive en la
--    organización, no en un proceso: se registra desde Proveedores y se usa en cualquier factura del mismo proveedor.
--  * purchase_payments.kind = 'credit_note': aplicar (todo o parte de) una nota al pago de una factura. Cuenta como pagado,
--    igual que un pago o un anticipo, pero no mueve dinero de Bancos.

create table public.supplier_credit_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  supplier_id uuid not null,
  number text not null check (char_length(trim(number)) between 1 and 60),
  issued_on date not null,
  amount_cents bigint not null check (amount_cents between 1 and 10000000000),
  purchase_id uuid,
  notes text not null default '' check (char_length(notes) <= 500),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (supplier_id, organization_id) references public.suppliers (id, organization_id),
  foreign key (purchase_id, organization_id) references public.purchases (id, organization_id) on delete set null (purchase_id)
);
-- El mismo proveedor no repite el número de una nota de crédito.
create unique index supplier_credit_notes_number_idx on public.supplier_credit_notes (supplier_id, lower(number));
create index supplier_credit_notes_supplier_idx on public.supplier_credit_notes (organization_id, supplier_id, issued_on desc);

alter table public.supplier_credit_notes enable row level security;
create policy "supplier_credit_notes: miembros leen" on public.supplier_credit_notes
  for select to authenticated using (public.is_member(organization_id));
create policy "supplier_credit_notes: admin y operador crean" on public.supplier_credit_notes
  for insert to authenticated with check (public.has_role(organization_id, array['admin','operator']::public.org_role[]));
create policy "supplier_credit_notes: admin y operador borran" on public.supplier_credit_notes
  for delete to authenticated using (public.has_role(organization_id, array['admin','operator']::public.org_role[]));

-- Nuevo tipo de movimiento en las facturas.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.purchase_payments'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%kind = any%'
  loop
    execute format('alter table public.purchase_payments drop constraint %I', c);
  end loop;
end $$;
alter table public.purchase_payments add column credit_note_id uuid references public.supplier_credit_notes (id);
alter table public.purchase_payments
  add constraint purchase_payments_kind_check check (kind in ('payment', 'credit', 'advance', 'credit_note')),
  add constraint purchase_payments_credit_note_check check ((kind = 'credit_note') = (credit_note_id is not null));
create index purchase_payments_credit_note_idx on public.purchase_payments (credit_note_id) where credit_note_id is not null;

-- Aplica una nota de crédito a una factura: valida que sea del mismo proveedor, que no pase del saldo de la nota ni del total de la compra.
create or replace function public.purchase_credit_note_apply(
  p_purchase_id uuid,
  p_credit_note_id uuid,
  p_amount_cents bigint,
  p_moved_on date,
  p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_note public.supplier_credit_notes;
  v_total bigint;
  v_used bigint;
  v_note_used bigint;
  v_id uuid;
begin
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if v_purchase.id is null or not public.has_role(v_purchase.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_purchase.status <> 'complete' then raise exception 'purchase_draft' using errcode = 'P0001'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'bad_amount' using errcode = '22023'; end if;

  select coalesce(payable_cents, 0) into v_total from public.purchase_totals where purchase_id = p_purchase_id;
  select coalesce(sum(amount_cents), 0) into v_used from public.purchase_payments where purchase_id = p_purchase_id;
  if v_used + p_amount_cents > coalesce(v_total, 0) then raise exception 'over_paid' using errcode = 'P0001'; end if;

  select * into v_note from public.supplier_credit_notes where id = p_credit_note_id for update;
  if v_note.id is null or v_note.organization_id <> v_purchase.organization_id or v_note.supplier_id <> v_purchase.supplier_id then
    raise exception 'bad_credit_note' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount_cents), 0) into v_note_used from public.purchase_payments where credit_note_id = v_note.id;
  if v_note_used + p_amount_cents > v_note.amount_cents then raise exception 'over_credit_note' using errcode = 'P0001'; end if;

  insert into public.purchase_payments (organization_id, purchase_id, kind, amount_cents, moved_on, credit_note_id, reference, notes)
  values (v_purchase.organization_id, p_purchase_id, 'credit_note', p_amount_cents, p_moved_on, v_note.id, v_note.number, coalesce(trim(p_notes), ''))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.purchase_credit_note_apply(uuid, uuid, bigint, date, text) from public, anon;
grant execute on function public.purchase_credit_note_apply(uuid, uuid, bigint, date, text) to authenticated;
