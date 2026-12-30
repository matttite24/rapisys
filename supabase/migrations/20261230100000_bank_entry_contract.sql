-- Clasificar las salidas del banco por proceso actual. bank_entries.contract_id es una ETIQUETA (no crea pagos ni cambia saldos):
--  * en Bancos se asigna cada salida a un proceso, aunque todavía no tenga facturas;
--  * al pagar dentro de un proceso se ofrecen sus movimientos (y, si se pide, los sin clasificar);
--  * un movimiento pertenece a un solo proceso: enlazarlo con algo de un proceso lo asigna, y con otro proceso ya no se puede.
-- Se puede repetir sin error.

do $$
begin
  if to_regclass('public.supplier_cheques') is null then
    raise exception 'Falta una migración anterior: corre primero 20261229120000_postdated_cheques.sql.' using errcode = 'P0001';
  end if;
end $$;

alter table public.bank_entries add column if not exists contract_id uuid;
alter table public.bank_entries drop constraint if exists bank_entries_contract_fk;
-- Al eliminar un proceso, sus movimientos quedan sin clasificar.
alter table public.bank_entries add constraint bank_entries_contract_fk
  foreign key (contract_id, organization_id) references public.contracts (id, organization_id) on delete set null (contract_id);
alter table public.bank_entries drop constraint if exists bank_entries_one_process;
alter table public.bank_entries add constraint bank_entries_one_process check (contract_id is null or legacy_process_id is null);
create index if not exists bank_entries_contract_idx on public.bank_entries (contract_id) where contract_id is not null;

-- Proceso de lo que cubre un enlace. Interna.
create or replace function public.bank_target_contract(p_payment uuid, p_advance uuid, p_expense uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_payment is not null then
      (select p.contract_id from public.purchase_payments pp join public.purchases p on p.id = pp.purchase_id where pp.id = p_payment)
    when p_advance is not null then (select contract_id from public.supplier_advances where id = p_advance)
    else (select contract_id from public.contract_expenses where id = p_expense)
  end
$$;
revoke execute on function public.bank_target_contract(uuid, uuid, uuid) from public, anon, authenticated;

-- Lo ya enlazado con un solo proceso queda asignado a él. Lo repartido entre varios se deja como está.
update public.bank_entries n set contract_id = x.contract_id
from (
  select l.entry_id, (array_agg(public.bank_target_contract(l.payment_id, l.advance_id, l.expense_id)))[1] as contract_id
  from public.bank_entry_links l
  group by l.entry_id
  having count(distinct public.bank_target_contract(l.payment_id, l.advance_id, l.expense_id)) = 1
) x
where n.id = x.entry_id and n.contract_id is null and n.legacy_process_id is null;

create or replace function public.bank_entry_links_one_contract()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bank_entries;
  v_contract uuid := public.bank_target_contract(new.payment_id, new.advance_id, new.expense_id);
begin
  select * into v from public.bank_entries where id = new.entry_id for update;
  -- Lo de un proceso anterior lo rechaza bank_entry_links_no_legacy.
  if v.id is null or v.legacy_process_id is not null then return new; end if;
  if v.contract_id <> v_contract or exists (
    select 1 from public.bank_entry_links l
    where l.entry_id = new.entry_id and public.bank_target_contract(l.payment_id, l.advance_id, l.expense_id) <> v_contract
  ) then
    raise exception 'other_contract' using errcode = 'P0001';
  end if;
  update public.bank_entries set contract_id = v_contract where id = v.id and contract_id is null;
  return new;
end;
$$;
revoke execute on function public.bank_entry_links_one_contract() from public, anon, authenticated;
drop trigger if exists bank_entry_links_one_contract on public.bank_entry_links;
create trigger bank_entry_links_one_contract before insert on public.bank_entry_links
  for each row execute function public.bank_entry_links_one_contract();

-- Asigna (o quita, con null) el proceso de una o varias salidas. O se cambian todas o ninguna.
-- Errores: forbidden, bad_quantity, bad_direction, bad_target, legacy_entry, linked (enlazado con otro proceso, o se quiere quitar).
create or replace function public.bank_entries_set_contract(p_entries uuid[], p_contract uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v public.bank_entries;
  v_done integer := 0;
begin
  if coalesce(cardinality(p_entries), 0) not between 1 and 500 then raise exception 'bad_quantity' using errcode = '22023'; end if;
  foreach v_id in array p_entries loop
    select * into v from public.bank_entries where id = v_id for update;
    if v.id is null or not public.has_role(v.organization_id, array['admin', 'operator']::public.org_role[]) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if v.direction <> 'out' then raise exception 'bad_direction' using errcode = '22023'; end if;
    if p_contract is not null then
      if not exists (select 1 from public.contracts where id = p_contract and organization_id = v.organization_id) then
        raise exception 'bad_target' using errcode = 'P0001';
      end if;
      if v.legacy_process_id is not null then raise exception 'legacy_entry' using errcode = 'P0001'; end if;
    end if;
    if exists (
      select 1 from public.bank_entry_links l
      where l.entry_id = v_id and public.bank_target_contract(l.payment_id, l.advance_id, l.expense_id) is distinct from p_contract
    ) then
      raise exception 'linked' using errcode = 'P0001';
    end if;
    update public.bank_entries set contract_id = p_contract where id = v_id;
    v_done := v_done + 1;
  end loop;
  return v_done;
end;
$$;
revoke execute on function public.bank_entries_set_contract(uuid[], uuid) from public, anon;
grant execute on function public.bank_entries_set_contract(uuid[], uuid) to authenticated;

-- Un movimiento asignado a un proceso actual no puede ser a la vez de un proceso anterior.
create or replace function public.bank_entry_set_legacy(p_entry uuid, p_process uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bank_entries;
begin
  select * into v from public.bank_entries where id = p_entry for update;
  if v.id is null or not public.has_role(v.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_process is not null then
    if v.contract_id is not null then raise exception 'has_contract' using errcode = 'P0001'; end if;
    if not exists (select 1 from public.legacy_processes where id = p_process and organization_id = v.organization_id) then
      raise exception 'bad_target' using errcode = 'P0001';
    end if;
    -- Lo ya enlazado por completo a facturas o pagos actuales no queda libre para un proceso anterior.
    if (select coalesce(sum(amount_cents), 0) from public.bank_entry_links where entry_id = p_entry) >= v.amount_cents then
      raise exception 'over_entry' using errcode = 'P0001';
    end if;
  end if;
  update public.bank_entries set legacy_process_id = p_process where id = p_entry;
end;
$$;
-- Movimientos libres para pagar. Con p_contract, solo los de ese proceso (y los sin clasificar si p_unassigned).
drop function if exists public.bank_entries_free(uuid, uuid, text, date, date, integer);
drop function if exists public.bank_entries_free(uuid, uuid, text, date, date, integer, uuid, boolean);
create function public.bank_entries_free(p_org uuid, p_account uuid, p_q text, p_from date, p_to date, p_limit integer,
  p_contract uuid default null, p_unassigned boolean default false)
returns table (
  id uuid, bank_account_id uuid, account_label text, moved_on date, concept text, counterparty text, reference text,
  amount_cents bigint, free_cents bigint, unassigned boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select n.id, n.bank_account_id, (b.bank || ' · ' || b.account_number)::text, n.moved_on, n.concept::text, n.counterparty::text, n.reference::text,
         n.amount_cents::bigint, (n.amount_cents - k.cents)::bigint, n.contract_id is null
  from public.bank_entries n
  join public.bank_accounts b on b.id = n.bank_account_id
  cross join lateral (select coalesce(sum(l.amount_cents), 0) as cents from public.bank_entry_links l where l.entry_id = n.id) k
  where b.organization_id = p_org
    and n.direction = 'out' and n.amount_cents > k.cents and n.legacy_process_id is null
    and (p_contract is null or n.contract_id = p_contract or (p_unassigned and n.contract_id is null))
    and (p_account is null or n.bank_account_id = p_account)
    and n.moved_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
    and (nullif(trim(coalesce(p_q, '')), '') is null
         or strpos(lower(n.concept || ' ' || n.counterparty || ' ' || n.reference), lower(trim(p_q))) > 0
         or strpos((n.amount_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0)
  order by n.moved_on desc, n.created_at desc, n.id desc
  limit least(greatest(coalesce(p_limit, 15), 1), 200)
$$;
revoke execute on function public.bank_entries_free(uuid, uuid, text, date, date, integer, uuid, boolean) from public, anon;
grant execute on function public.bank_entries_free(uuid, uuid, text, date, date, integer, uuid, boolean) to authenticated;

-- Libro de la cuenta: igual que 20261210130000, y el movimiento propio muestra su proceso (columna, búsqueda y exportación).
create or replace function public.bank_account_ledger(p_account_id uuid, p_from date, p_to date)
returns table (
  kind text, id uuid, on_date date, created_at timestamptz, concept text, who text, amount_cents bigint, method text,
  reference text, notes text, contract_id uuid, contract_code text, contract_name text, purchase_id uuid,
  reconciled_at timestamptz, delta_cents bigint, entry_type text, link_cents bigint, link_label text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select 'payment'::text, pp.id, pp.moved_on, pp.created_at,
         ('Pago de factura ' || coalesce(p.number, ''))::text, coalesce(s.name, '')::text,
         pp.amount_cents::bigint, pp.method::text, pp.reference::text, pp.notes::text,
         c.id, c.code::text, c.name::text, pp.purchase_id, pp.reconciled_at,
         (-pp.amount_cents)::bigint, null::text,
         coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.payment_id = pp.id), 0)::bigint, null::text
  from public.purchase_payments pp
  join public.purchases p on p.id = pp.purchase_id
  join public.contracts c on c.id = p.contract_id
  left join public.suppliers s on s.id = p.supplier_id
  where pp.kind = 'payment' and pp.bank_account_id = p_account_id
    and pp.moved_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'advance', a.id, a.paid_on, a.created_at, 'Anticipo a proveedor', coalesce(s.name, '')::text,
         a.amount_cents::bigint, a.method::text, a.reference::text, a.notes::text,
         c.id, c.code::text, c.name::text, null::uuid, a.reconciled_at,
         (-a.amount_cents)::bigint, null::text,
         coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.advance_id = a.id), 0)::bigint, null::text
  from public.supplier_advances a
  join public.contracts c on c.id = a.contract_id
  left join public.suppliers s on s.id = a.supplier_id
  where a.bank_account_id = p_account_id
    and a.paid_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'expense', e.id, e.spent_on, e.created_at, e.concept::text, e.payee::text,
         e.amount_cents::bigint, e.payment_method::text, e.document_ref::text, e.notes::text,
         c.id, c.code::text, c.name::text, null::uuid, e.reconciled_at,
         (-e.amount_cents)::bigint, null::text,
         coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.expense_id = e.id), 0)::bigint, null::text
  from public.contract_expenses e
  join public.contracts c on c.id = e.contract_id
  where e.bank_account_id = p_account_id
    and e.spent_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'collection', k.id, k.collected_on, k.created_at, 'Cobro del proceso', coalesce(cl.name, '')::text,
         k.amount_cents::bigint, k.method::text, k.reference::text, k.notes::text,
         c.id, c.code::text, c.name::text, null::uuid, k.reconciled_at,
         k.amount_cents::bigint, null::text, 0::bigint, null::text
  from public.contract_collections k
  join public.contracts c on c.id = k.contract_id
  left join public.clients cl on cl.id = c.client_id
  where k.bank_account_id = p_account_id
    and k.collected_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'transfer_out', t.id, t.moved_on, t.created_at,
         ('Transferencia a ' || b.bank || ' · ' || b.account_number)::text, ''::text,
         t.amount_cents::bigint, 'transfer'::text, t.reference::text, t.notes::text,
         null::uuid, ''::text, ''::text, null::uuid, t.from_reconciled_at,
         (-t.amount_cents)::bigint, null::text, 0::bigint, null::text
  from public.bank_transfers t
  join public.bank_accounts b on b.id = t.to_account_id
  where t.from_account_id = p_account_id
    and t.moved_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'transfer_in', t.id, t.moved_on, t.created_at,
         ('Transferencia desde ' || b.bank || ' · ' || b.account_number)::text, ''::text,
         t.amount_cents::bigint, 'transfer'::text, t.reference::text, t.notes::text,
         null::uuid, ''::text, ''::text, null::uuid, t.to_reconciled_at,
         t.amount_cents::bigint, null::text, 0::bigint, null::text
  from public.bank_transfers t
  join public.bank_accounts b on b.id = t.from_account_id
  where t.to_account_id = p_account_id
    and t.moved_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'entry', n.id, n.moved_on, n.created_at, n.concept::text, n.counterparty::text,
         n.amount_cents::bigint, null::text, n.reference::text, n.notes::text,
         c.id, coalesce(c.code, '')::text, coalesce(c.name, '')::text, null::uuid, n.reconciled_at,
         (case when n.direction = 'in' then n.amount_cents else -(n.amount_cents - k.cents) end)::bigint, n.entry_type::text,
         k.cents::bigint, k.label::text
  from public.bank_entries n
  left join public.contracts c on c.id = n.contract_id
  left join lateral (
    select coalesce(sum(l.amount_cents), 0) as cents,
           string_agg(
             case when l.payment_id is not null then 'Factura ' || coalesce(pu.number, '')
                  when l.advance_id is not null then 'Anticipo'
                  else 'Gasto: ' || coalesce(ex.concept, '') end, ' · ') as label
    from public.bank_entry_links l
    left join public.purchase_payments lp on lp.id = l.payment_id
    left join public.purchases pu on pu.id = lp.purchase_id
    left join public.contract_expenses ex on ex.id = l.expense_id
    where l.entry_id = n.id
  ) k on true
  where n.bank_account_id = p_account_id
    and n.moved_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
$$;
