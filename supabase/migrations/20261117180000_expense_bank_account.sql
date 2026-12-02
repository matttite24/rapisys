-- Gastos del proceso con cuenta bancaria: un gasto pagado por transferencia, cheque o tarjeta se puede asociar a una cuenta de Bancos y
-- así aparece en sus movimientos (salida) para conciliarlo con el estado de cuenta. Los gastos en efectivo no llevan cuenta.
-- Se puede repetir sin error.

-- Verifica que las migraciones anteriores ya estén aplicadas (si no, avisa cuál falta antes de tocar nada).
do $$
begin
  if not (to_regclass('public.bank_transfers') is not null) then
    raise exception 'Falta una migración anterior: corre primero 20261117140000_bank_transfers.sql.' using errcode = 'P0001';
  end if;
  if not (exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'purchase_payments' and column_name = 'reconciled_at')) then
    raise exception 'Falta una migración anterior: corre primero 20261117120000_bank_reconcile.sql.' using errcode = 'P0001';
  end if;
end $$;

alter table public.contract_expenses
  add column if not exists bank_account_id uuid,
  add column if not exists reconciled_at timestamptz,
  add column if not exists reconciled_by uuid;
alter table public.contract_expenses drop constraint if exists contract_expenses_bank_fk;
alter table public.contract_expenses
  add constraint contract_expenses_bank_fk foreign key (bank_account_id, organization_id)
  references public.bank_accounts (id, organization_id) on delete set null (bank_account_id);
create index if not exists contract_expenses_bank_idx on public.contract_expenses (bank_account_id, spent_on) where bank_account_id is not null;

-- Guardar el documento de gastos (encabezado y detalle) ahora también guarda la cuenta (p_header.bank_account_id).
create or replace function public.contract_expense_save(p_org_id uuid, p_contract_id uuid, p_id uuid, p_header jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_total bigint;
  v_concept text;
  v_category text;
  v_count integer;
  v_bank uuid;
begin
  if not public.has_role(p_org_id, array['admin','operator']::public.org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.contracts where id = p_contract_id and organization_id = p_org_id for key share;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  -- La cuenta de Bancos solo cuenta si el pago no fue en efectivo (la clave compuesta exige que sea de la misma organización).
  v_bank := case when p_header->>'payment_method' = 'cash' then null else nullif(p_header->>'bank_account_id', '')::uuid end;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'bad_lines'; end if;
  v_count := jsonb_array_length(p_lines);
  if v_count < 1 or v_count > 100 then raise exception 'bad_lines'; end if;
  select sum((r->>'amount_cents')::bigint),
    case when count(distinct r->>'category') = 1 then min(r->>'category') else 'other' end
    into v_total, v_category from jsonb_array_elements(p_lines) r;
  if v_total is null or v_total < 1 or v_total > 10000000000 then raise exception 'bad_amount'; end if;
  v_concept := case when v_count = 1 then trim(p_lines->0->>'concept')
    else left(trim(p_lines->0->>'concept'), 180) || ' · +' || (v_count - 1)::text end;
  if p_id is null then
    insert into public.contract_expenses(organization_id, contract_id, spent_on, concept, category, amount_cents, payee, payment_method, document_ref, document_url, notes, bank_account_id)
    values (p_org_id, p_contract_id, (p_header->>'spent_on')::date, v_concept, v_category, v_total,
      coalesce(p_header->>'payee',''), p_header->>'payment_method', coalesce(p_header->>'document_ref',''), coalesce(p_header->>'document_url',''), coalesce(p_header->>'notes',''), v_bank)
    returning id into v_id;
  else
    update public.contract_expenses set spent_on = (p_header->>'spent_on')::date, concept = v_concept,
      category = v_category, amount_cents = v_total, payee = coalesce(p_header->>'payee',''), payment_method = p_header->>'payment_method',
      document_ref = coalesce(p_header->>'document_ref',''), document_url = coalesce(p_header->>'document_url',''), notes = coalesce(p_header->>'notes',''),
      bank_account_id = v_bank
    where id = p_id and contract_id = p_contract_id and organization_id = p_org_id returning id into v_id;
    if not found then raise exception 'expense_not_found'; end if;
    delete from public.contract_expense_lines where expense_id = v_id;
  end if;
  insert into public.contract_expense_lines(organization_id, expense_id, position, concept, category, amount_cents)
    select p_org_id, v_id, ordinality - 1, trim(value->>'concept'), value->>'category', (value->>'amount_cents')::bigint
    from jsonb_array_elements(p_lines) with ordinality;
  return v_id;
end;
$$;
revoke execute on function public.contract_expense_save(uuid, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.contract_expense_save(uuid, uuid, uuid, jsonb, jsonb) to authenticated;

-- Conciliar: ahora también los gastos con cuenta.
drop function if exists public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], boolean);
drop function if exists public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], boolean);
create function public.bank_movements_set_reconciled(
  p_payments uuid[], p_advances uuid[], p_transfers_out uuid[], p_transfers_in uuid[], p_expenses uuid[], p_value boolean
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer := 0;
  v_c integer;
begin
  if coalesce(cardinality(p_payments), 0) + coalesce(cardinality(p_advances), 0) + coalesce(cardinality(p_expenses), 0)
     + coalesce(cardinality(p_transfers_out), 0) + coalesce(cardinality(p_transfers_in), 0) > 500 then
    raise exception 'bad_quantity' using errcode = '22023';
  end if;
  update public.purchase_payments pp
  set reconciled_at = case when p_value then now() end, reconciled_by = case when p_value then auth.uid() end
  where pp.id = any (coalesce(p_payments, '{}')) and pp.kind = 'payment' and pp.bank_account_id is not null
    and public.has_role(pp.organization_id, array['admin', 'operator']::public.org_role[])
    and (pp.reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;

  update public.supplier_advances a
  set reconciled_at = case when p_value then now() end, reconciled_by = case when p_value then auth.uid() end
  where a.id = any (coalesce(p_advances, '{}')) and a.bank_account_id is not null
    and public.has_role(a.organization_id, array['admin', 'operator']::public.org_role[])
    and (a.reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;

  update public.contract_expenses e
  set reconciled_at = case when p_value then now() end, reconciled_by = case when p_value then auth.uid() end
  where e.id = any (coalesce(p_expenses, '{}')) and e.bank_account_id is not null
    and public.has_role(e.organization_id, array['admin', 'operator']::public.org_role[])
    and (e.reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;

  update public.bank_transfers t
  set from_reconciled_at = case when p_value then now() end, from_reconciled_by = case when p_value then auth.uid() end
  where t.id = any (coalesce(p_transfers_out, '{}'))
    and public.has_role(t.organization_id, array['admin', 'operator']::public.org_role[])
    and (t.from_reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;

  update public.bank_transfers t
  set to_reconciled_at = case when p_value then now() end, to_reconciled_by = case when p_value then auth.uid() end
  where t.id = any (coalesce(p_transfers_in, '{}'))
    and public.has_role(t.organization_id, array['admin', 'operator']::public.org_role[])
    and (t.to_reconciled_at is not null) is distinct from p_value;
  get diagnostics v_c = row_count; v_n := v_n + v_c;
  return v_n;
end;
$$;
revoke execute on function public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], boolean) from public, anon;
grant execute on function public.bank_movements_set_reconciled(uuid[], uuid[], uuid[], uuid[], uuid[], boolean) to authenticated;

-- Movimientos de una cuenta: ahora también los gastos del proceso pagados desde ella.
create or replace function public.bank_account_movements(
  p_account_id uuid,
  p_from date,
  p_to date,
  p_q text,
  p_state text,
  p_offset integer,
  p_limit integer
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with acct as (
    select a.id, a.initial_cents from public.bank_accounts a where a.id = p_account_id
  ),
  m as (
    select 'payment'::text as kind, pp.id, pp.moved_on as on_date, pp.created_at,
           'Pago de factura ' || coalesce(p.number, '') as concept,
           coalesce(s.name, '') as who,
           pp.amount_cents, pp.method, pp.reference, pp.notes,
           c.id as contract_id, c.code as contract_code, c.name as contract_name, pp.purchase_id, pp.reconciled_at,
           -pp.amount_cents as delta_cents
    from public.purchase_payments pp
    join public.purchases p on p.id = pp.purchase_id
    join public.contracts c on c.id = p.contract_id
    left join public.suppliers s on s.id = p.supplier_id
    where pp.kind = 'payment' and pp.bank_account_id = p_account_id
    union all
    select 'advance', a.id, a.paid_on, a.created_at, 'Anticipo a proveedor', coalesce(s.name, ''),
           a.amount_cents, a.method, a.reference, a.notes,
           c.id, c.code, c.name, null::uuid, a.reconciled_at,
           -a.amount_cents
    from public.supplier_advances a
    join public.contracts c on c.id = a.contract_id
    left join public.suppliers s on s.id = a.supplier_id
    where a.bank_account_id = p_account_id
    union all
    select 'expense', e.id, e.spent_on, e.created_at, e.concept, e.payee,
           e.amount_cents, e.payment_method, e.document_ref, e.notes,
           c.id, c.code, c.name, null::uuid, e.reconciled_at,
           -e.amount_cents
    from public.contract_expenses e
    join public.contracts c on c.id = e.contract_id
    where e.bank_account_id = p_account_id
    union all
    select 'transfer_out', t.id, t.moved_on, t.created_at,
           'Transferencia a ' || b.bank || ' · ' || b.account_number, '',
           t.amount_cents, 'transfer', t.reference, t.notes,
           null::uuid, '', '', null::uuid, t.from_reconciled_at,
           -t.amount_cents
    from public.bank_transfers t
    join public.bank_accounts b on b.id = t.to_account_id
    where t.from_account_id = p_account_id
    union all
    select 'transfer_in', t.id, t.moved_on, t.created_at,
           'Transferencia desde ' || b.bank || ' · ' || b.account_number, '',
           t.amount_cents, 'transfer', t.reference, t.notes,
           null::uuid, '', '', null::uuid, t.to_reconciled_at,
           t.amount_cents
    from public.bank_transfers t
    join public.bank_accounts b on b.id = t.from_account_id
    where t.to_account_id = p_account_id
  ),
  ordered as (
    select m.*, (select initial_cents from acct) + sum(m.delta_cents) over (order by m.on_date, m.created_at, m.id) as balance_cents
    from m
  ),
  dated as (
    select * from ordered o
    where (p_from is null or o.on_date >= p_from) and (p_to is null or o.on_date <= p_to)
  ),
  hits as (
    select * from dated d
    where (coalesce(p_state, '') = ''
           or (p_state = 'pending' and d.reconciled_at is null)
           or (p_state = 'done' and d.reconciled_at is not null))
      and (nullif(trim(coalesce(p_q, '')), '') is null
           or strpos(lower(d.concept || ' ' || d.who || ' ' || d.reference || ' ' || d.notes || ' ' || d.contract_code || ' ' || d.contract_name || ' ' || coalesce(d.method, '')),
                     lower(trim(p_q))) > 0
           or strpos((d.amount_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0)
  ),
  base as (
    select (select initial_cents from acct) + coalesce(sum(m.delta_cents) filter (where p_from is not null and m.on_date < p_from), 0) as opening
    from m
  )
  select case when not exists (select 1 from acct) then null else jsonb_build_object(
    'opening_cents', (select opening from base),
    'closing_cents', (select opening from base) + (select coalesce(sum(delta_cents), 0) from dated),
    -- De toda la historia de la cuenta (no del rango): para la tarjeta de la cuenta en la columna de opciones.
    'current_cents', (select initial_cents from acct) + (select coalesce(sum(delta_cents), 0) from m),
    'total_count', (select count(*) from m),
    'all_pending_count', (select count(*) from m where reconciled_at is null),
    'all_pending_cents', (select coalesce(sum(delta_cents), 0) from m where reconciled_at is null),
    'last_reconciled_on', (select max(on_date) from m where reconciled_at is not null),
    'range_count', (select count(*) from dated),
    'pending_count', (select count(*) from dated where reconciled_at is null),
    'pending_cents', (select coalesce(sum(delta_cents), 0) from dated where reconciled_at is null),
    'done_count', (select count(*) from dated where reconciled_at is not null),
    'count', (select count(*) from hits),
    'out_cents', (select coalesce(sum(-delta_cents) filter (where delta_cents < 0), 0) from hits),
    'in_cents', (select coalesce(sum(delta_cents) filter (where delta_cents > 0), 0) from hits),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.on_date desc, r.created_at desc, r.id desc)
      from (
        select * from hits
        order by on_date desc, created_at desc, id desc
        offset greatest(p_offset, 0)
        limit least(greatest(p_limit, 1), 200)
      ) r
    ), '[]'::jsonb)
  ) end
$$;
revoke execute on function public.bank_account_movements(uuid, date, date, text, text, integer, integer) from public, anon;
grant execute on function public.bank_account_movements(uuid, date, date, text, text, integer, integer) to authenticated;
