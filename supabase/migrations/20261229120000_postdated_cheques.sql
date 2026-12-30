-- Cheques posfechados.
--  * En una factura: un movimiento kind = 'credit' con method = 'check', la cuenta y el número del cheque. Es una cuenta por pagar
--    con vencimiento (la fecha de cobro) y no mueve el saldo. Al cobrarse pasa a ser un pago (kind = 'payment') en esa fecha.
--  * Como anticipo: queda en supplier_cheques hasta que se cobra; entonces se crea el anticipo (supplier_advances) en esa fecha.
-- En los movimientos de la cuenta los pendientes salen en la fecha de emisión, sin restar. Se puede repetir sin error.

do $$
begin
  if to_regclass('public.legacy_processes') is null then
    raise exception 'Falta una migración anterior: corre primero 20261229100000_legacy_processes.sql.' using errcode = 'P0001';
  end if;
end $$;

alter table public.purchase_payments add column if not exists issued_on date;
alter table public.supplier_advances add column if not exists cheque_issued_on date;

create table if not exists public.supplier_cheques (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contract_id uuid not null,
  supplier_id uuid not null,
  bank_account_id uuid not null,
  issued_on date not null,
  due_on date not null,
  amount_cents bigint not null check (amount_cents between 1 and 10000000000),
  reference text not null check (char_length(trim(reference)) between 1 and 100),
  notes text not null default '' check (char_length(notes) <= 500),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (due_on >= issued_on),
  foreign key (contract_id, organization_id) references public.contracts (id, organization_id) on delete cascade,
  foreign key (supplier_id, organization_id) references public.suppliers (id, organization_id),
  foreign key (bank_account_id, organization_id) references public.bank_accounts (id, organization_id)
);
create index if not exists supplier_cheques_contract_idx on public.supplier_cheques (contract_id, due_on);
create index if not exists supplier_cheques_account_idx on public.supplier_cheques (bank_account_id, issued_on);

alter table public.supplier_cheques enable row level security;
drop policy if exists "supplier_cheques: miembros leen" on public.supplier_cheques;
create policy "supplier_cheques: miembros leen" on public.supplier_cheques
  for select to authenticated using (public.is_member(organization_id));
drop policy if exists "supplier_cheques: operadores crean" on public.supplier_cheques;
create policy "supplier_cheques: operadores crean" on public.supplier_cheques
  for insert to authenticated with check (public.has_role(organization_id, array['admin', 'operator']::public.org_role[]));
drop policy if exists "supplier_cheques: operadores borran" on public.supplier_cheques;
create policy "supplier_cheques: operadores borran" on public.supplier_cheques
  for delete to authenticated using (public.has_role(organization_id, array['admin', 'operator']::public.org_role[]));
grant select, insert, delete on public.supplier_cheques to authenticated;

-- Cheque posfechado de una factura. El permiso, el borrador y el tope del total los valida purchase_movement_add.
create or replace function public.purchase_cheque_add(
  p_purchase_id uuid, p_amount_cents bigint, p_issued_on date, p_due_on date, p_bank_account_id uuid, p_reference text, p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_issued_on is null or p_due_on is null or p_due_on < p_issued_on then raise exception 'bad_due' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reference), '') = '' then raise exception 'bad_number' using errcode = 'P0001'; end if;
  if not exists (
    select 1 from public.bank_accounts b join public.purchases p on p.organization_id = b.organization_id
    where b.id = p_bank_account_id and p.id = p_purchase_id
  ) then raise exception 'bad_account' using errcode = 'P0001'; end if;
  v_id := public.purchase_movement_add(p_purchase_id, 'credit', p_amount_cents, p_issued_on, p_due_on, null, null, null, p_reference, p_notes);
  update public.purchase_payments set method = 'check', bank_account_id = p_bank_account_id, issued_on = p_issued_on where id = v_id;
  return v_id;
end;
$$;
revoke execute on function public.purchase_cheque_add(uuid, bigint, date, date, uuid, text, text) from public, anon;
grant execute on function public.purchase_cheque_add(uuid, bigint, date, date, uuid, text, text) to authenticated;

-- El cheque de una factura se cobró: pasa a ser un pago de la cuenta en esa fecha.
create or replace function public.purchase_cheque_cash(p_payment uuid, p_on date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.purchase_payments;
begin
  select * into v from public.purchase_payments where id = p_payment for update;
  if v.id is null or not public.has_role(v.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v.kind <> 'credit' or v.method is distinct from 'check' or v.bank_account_id is null then raise exception 'not_cheque' using errcode = 'P0001'; end if;
  if p_on is null or p_on < v.issued_on then raise exception 'bad_date' using errcode = 'P0001'; end if;
  update public.purchase_payments set kind = 'payment', moved_on = p_on, due_on = null where id = p_payment;
end;
$$;
revoke execute on function public.purchase_cheque_cash(uuid, date) from public, anon;
grant execute on function public.purchase_cheque_cash(uuid, date) to authenticated;

-- El cheque de un anticipo se cobró: nace el anticipo en esa fecha y el pendiente desaparece.
create or replace function public.advance_cheque_cash(p_cheque uuid, p_on date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.supplier_cheques;
  v_id uuid;
begin
  select * into v from public.supplier_cheques where id = p_cheque for update;
  if v.id is null or not public.has_role(v.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_on is null or p_on < v.issued_on then raise exception 'bad_date' using errcode = 'P0001'; end if;
  insert into public.supplier_advances
    (organization_id, contract_id, supplier_id, paid_on, amount_cents, method, bank_account_id, reference, notes, cheque_issued_on)
  values
    (v.organization_id, v.contract_id, v.supplier_id, p_on, v.amount_cents, 'check', v.bank_account_id, v.reference, v.notes, v.issued_on)
  returning id into v_id;
  delete from public.supplier_cheques where id = p_cheque;
  return v_id;
end;
$$;
revoke execute on function public.advance_cheque_cash(uuid, date) from public, anon;
grant execute on function public.advance_cheque_cash(uuid, date) to authenticated;

-- Movimientos de la cuenta: igual que 20261229110000, más los cheques sin cobrar (estado 'cheques').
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
  -- Toda la historia, en una sola pasada y sin detalle.
  la as (
    select count(*) as n,
           coalesce(sum(l.delta_cents), 0) as net,
           coalesce(sum(l.delta_cents) filter (where p_from is not null and l.on_date < p_from), 0) as before_from,
           max(l.on_date) filter (where l.reconciled_at is not null) as last_rec
    from public.bank_account_ledger_lite(p_account_id) l
  ),
  opening as (
    select (select initial_cents from acct) + (select before_from from la) as v
  ),
  -- Solo el rango, con detalle y saldo corrido desde la apertura.
  -- unlinked: movimiento propio con dinero sin enlazar y sin proceso anterior.
  dated as (
    select d.*, (select v from opening) + sum(d.delta_cents) over (order by d.on_date, d.created_at, d.id) as balance_cents,
           (d.kind = 'entry' and d.link_cents < d.amount_cents
             and not exists (select 1 from public.bank_entries e where e.id = d.id and e.legacy_process_id is not null)) as unlinked,
           null::date as due_on
    from public.bank_account_ledger(p_account_id, p_from, p_to) d
  ),
  -- Cheques posfechados sin cobrar de la cuenta: se ven en la fecha de emisión y no mueven el saldo (delta 0).
  pending_cheques as (
    select 'cheque'::text as kind, pp.id, pp.issued_on as on_date, pp.created_at,
           ('Cheque posfechado · factura ' || coalesce(p.number, ''))::text as concept, coalesce(s.name, '')::text as who,
           pp.amount_cents::bigint as amount_cents, pp.reference::text as reference, pp.notes::text as notes,
           c.id as contract_id, c.code::text as contract_code, c.name::text as contract_name, pp.purchase_id, pp.due_on
    from public.purchase_payments pp
    join public.purchases p on p.id = pp.purchase_id
    join public.contracts c on c.id = p.contract_id
    left join public.suppliers s on s.id = p.supplier_id
    where pp.kind = 'credit' and pp.method = 'check' and pp.bank_account_id = p_account_id
    union all
    select 'advance_cheque', q.id, q.issued_on, q.created_at, 'Cheque posfechado · anticipo', coalesce(s.name, '')::text,
           q.amount_cents::bigint, q.reference::text, q.notes::text, c.id, c.code::text, c.name::text, null::uuid, q.due_on
    from public.supplier_cheques q
    join public.contracts c on c.id = q.contract_id
    left join public.suppliers s on s.id = q.supplier_id
    where q.bank_account_id = p_account_id
  ),
  cheques as (
    select x.kind, x.id, x.on_date, x.created_at, x.concept, x.who, x.amount_cents, 'check'::text as method, x.reference, x.notes,
           x.contract_id, x.contract_code, x.contract_name, x.purchase_id, null::timestamptz as reconciled_at, 0::bigint as delta_cents,
           null::text as entry_type, 0::bigint as link_cents, null::text as link_label,
           ((select v from opening) + coalesce((select sum(d.delta_cents) from dated d where d.on_date <= x.on_date), 0))::bigint as balance_cents,
           false as unlinked, x.due_on
    from pending_cheques x
    where x.on_date between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  ),
  da as (
    select count(*) as n,
           coalesce(sum(delta_cents), 0) as net,
           count(*) filter (where reconciled_at is null) as pend_n,
           count(*) filter (where unlinked) as unlinked_n,
           coalesce(sum(delta_cents) filter (where reconciled_at is null), 0) as pend_c
    from dated
  ),
  hits as (
    select * from (select * from dated union all select * from cheques) d
    where (coalesce(p_state, '') = ''
           or (p_state = 'cheques' and d.due_on is not null)
           or (p_state = 'pending' and d.reconciled_at is null and d.due_on is null)
           or (p_state = 'done' and d.reconciled_at is not null)
           or (p_state = 'unlinked' and d.unlinked))
      and (nullif(trim(coalesce(p_q, '')), '') is null
           or strpos(lower(d.concept || ' ' || d.who || ' ' || d.reference || ' ' || d.notes || ' ' || d.contract_code || ' ' || d.contract_name || ' ' || coalesce(d.method, '') || ' ' || coalesce(d.link_label, '')),
                     lower(trim(p_q))) > 0
           or strpos((d.amount_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0)
  ),
  ha as (
    select count(*) as n,
           coalesce(sum(-delta_cents) filter (where delta_cents < 0), 0) as out_c,
           coalesce(sum(delta_cents) filter (where delta_cents > 0), 0) as in_c
    from hits
  )
  select case when not exists (select 1 from acct) then null else jsonb_build_object(
    'opening_cents', (select v from opening),
    'closing_cents', (select v from opening) + (select net from da),
    'current_cents', (select initial_cents from acct) + (select net from la),
    'total_count', (select n from la) + (select count(*) from pending_cheques),
    'last_reconciled_on', (select last_rec from la),
    'range_count', (select n from da) + (select count(*) from cheques),
    'pending_count', (select pend_n from da),
    'pending_cents', (select pend_c from da),
    'done_count', (select n - pend_n from da),
    'unlinked_count', (select unlinked_n from da),
    'cheque_count', (select count(*) from cheques),
    'count', (select n from ha),
    'out_cents', (select out_c from ha),
    'in_cents', (select in_c from ha),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.on_date desc, r.created_at desc, r.id desc)
      from (
        select * from hits
        order by on_date desc, created_at desc, id desc
        offset greatest(p_offset, 0)
        limit least(greatest(p_limit, 1), 5000)
      ) r
    ), '[]'::jsonb)
  ) end
$$;
revoke execute on function public.bank_account_movements(uuid, date, date, text, text, integer, integer) from public, anon;
grant execute on function public.bank_account_movements(uuid, date, date, text, text, integer, integer) to authenticated;
