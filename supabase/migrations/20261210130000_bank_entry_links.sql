-- Enlazar movimientos del banco con facturas, pagos, anticipos y gastos.
-- Un movimiento propio de salida (bank_entries, p. ej. una transferencia que llegó en el estado de cuenta) se enlaza con lo que pagó:
--  * un pago de factura (purchase_payments kind = 'payment'), un anticipo (supplier_advances) o un gasto del proceso (contract_expenses);
--  * o una factura completa: entonces se crea el pago de la factura por el monto enlazado.
-- Varios movimientos pueden completar un mismo pago, y un movimiento puede repartirse entre varios pagos. Se permite enlazar MENOS
-- que el pago o que el movimiento (queda parcial), nunca MÁS.
--
-- Para que el dinero no se cuente dos veces, en el libro de la cuenta el pago/anticipo/gasto sigue contando completo y el
-- movimiento del banco cuenta solo la parte que le queda libre (monto menos lo enlazado). Sigue apareciendo como fila (con su
-- destino), para poder desenlazarlo y para que importar otra vez el mismo estado de cuenta lo reconozca.
-- Cuando lo enlazado cubre el pago y todos esos movimientos ya están conciliados, el pago queda conciliado.
-- Se puede repetir sin error.

do $$
begin
  if to_regproc('public.bank_account_ledger_lite') is null or to_regclass('public.bank_entries') is null then
    raise exception 'Falta una migración anterior: corre primero 20261209110000_bank_lean.sql.' using errcode = 'P0001';
  end if;
end $$;

create table if not exists public.bank_entry_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Un movimiento enlazado no se puede borrar (primero se desenlaza).
  entry_id uuid not null references public.bank_entries (id),
  payment_id uuid references public.purchase_payments (id) on delete cascade,
  advance_id uuid references public.supplier_advances (id) on delete cascade,
  expense_id uuid references public.contract_expenses (id) on delete cascade,
  amount_cents bigint not null check (amount_cents between 1 and 10000000000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (num_nonnulls(payment_id, advance_id, expense_id) = 1)
);
create index if not exists bank_entry_links_entry_idx on public.bank_entry_links (entry_id);
create index if not exists bank_entry_links_payment_idx on public.bank_entry_links (payment_id) where payment_id is not null;
create index if not exists bank_entry_links_advance_idx on public.bank_entry_links (advance_id) where advance_id is not null;
create index if not exists bank_entry_links_expense_idx on public.bank_entry_links (expense_id) where expense_id is not null;

alter table public.bank_entry_links enable row level security;
drop policy if exists "bank_entry_links: miembros leen" on public.bank_entry_links;
create policy "bank_entry_links: miembros leen" on public.bank_entry_links
  for select to authenticated using (public.is_member(organization_id));
-- Se crean y borran solo con las funciones de abajo.

-- Pone o quita la conciliación del destino según lo enlazado. Interna: no se llama desde la app.
--  * Si lo enlazado cubre el monto y todos los movimientos enlazados están conciliados, lo concilia.
--  * Con p_unset, si lo enlazado ya no alcanza, le quita la conciliación.
create or replace function public.bank_link_sync(p_payment uuid, p_advance uuid, p_expense uuid, p_unset boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_amount bigint;
  v_linked bigint;
  v_open boolean;
  v_done boolean;
begin
  if p_payment is not null then
    select amount_cents, reconciled_at is not null into v_amount, v_done from public.purchase_payments where id = p_payment;
  elsif p_advance is not null then
    select amount_cents, reconciled_at is not null into v_amount, v_done from public.supplier_advances where id = p_advance;
  else
    select amount_cents, reconciled_at is not null into v_amount, v_done from public.contract_expenses where id = p_expense;
  end if;
  if v_amount is null then return; end if;

  select coalesce(sum(l.amount_cents), 0), coalesce(bool_or(n.reconciled_at is null), false) into v_linked, v_open
  from public.bank_entry_links l
  join public.bank_entries n on n.id = l.entry_id
  where l.payment_id is not distinct from p_payment and l.advance_id is not distinct from p_advance and l.expense_id is not distinct from p_expense;

  if v_linked >= v_amount and not v_open and not v_done then
    if p_payment is not null then
      update public.purchase_payments set reconciled_at = now(), reconciled_by = auth.uid() where id = p_payment;
    elsif p_advance is not null then
      update public.supplier_advances set reconciled_at = now(), reconciled_by = auth.uid() where id = p_advance;
    else
      update public.contract_expenses set reconciled_at = now(), reconciled_by = auth.uid() where id = p_expense;
    end if;
  elsif p_unset and v_linked < v_amount and v_done then
    if p_payment is not null then
      update public.purchase_payments set reconciled_at = null, reconciled_by = null where id = p_payment;
    elsif p_advance is not null then
      update public.supplier_advances set reconciled_at = null, reconciled_by = null where id = p_advance;
    else
      update public.contract_expenses set reconciled_at = null, reconciled_by = null where id = p_expense;
    end if;
  end if;
end;
$$;
revoke execute on function public.bank_link_sync(uuid, uuid, uuid, boolean) from public, anon, authenticated;

-- Enlaza un movimiento del banco (de salida) con un destino por el monto indicado.
--  p_kind: 'payment' | 'advance' | 'expense' (el destino ya existe) o 'purchase' (factura: se crea su pago por ese monto).
-- Errores: forbidden, bad_amount, bad_direction, bad_kind, bad_target, bad_account (el destino es de otra cuenta),
--          over_entry (más que lo libre del movimiento), over_paid (más que lo que falta del destino).
create or replace function public.bank_link_add(p_entry uuid, p_kind text, p_target uuid, p_amount bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.bank_entries;
  v_used bigint;
  v_org uuid;
  v_target_amount bigint;
  v_target_account uuid;
  v_target_ok boolean := true;
  v_target_linked bigint;
  v_payment uuid;
  v_advance uuid;
  v_expense uuid;
  v_id uuid;
begin
  select * into v_entry from public.bank_entries where id = p_entry for update;
  if v_entry.id is null or not public.has_role(v_entry.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_entry.direction <> 'out' then raise exception 'bad_direction' using errcode = '22023'; end if;
  if p_amount is null or p_amount < 1 then raise exception 'bad_amount' using errcode = '22023'; end if;
  if p_kind is null or p_kind not in ('payment', 'advance', 'expense', 'purchase') then raise exception 'bad_kind' using errcode = '22023'; end if;

  select coalesce(sum(amount_cents), 0) into v_used from public.bank_entry_links where entry_id = p_entry;
  if v_used + p_amount > v_entry.amount_cents then raise exception 'over_entry' using errcode = 'P0001'; end if;

  if p_kind = 'purchase' then
    -- La factura debe ser de la misma organización; purchase_movement_add valida el resto (borrador, no pasar del total).
    if not exists (select 1 from public.purchases where id = p_target and organization_id = v_entry.organization_id) then
      raise exception 'bad_target' using errcode = 'P0001';
    end if;
    v_payment := public.purchase_movement_add(p_target, 'payment', p_amount, v_entry.moved_on, null, 'transfer', v_entry.bank_account_id, null, v_entry.reference, '');
    select amount_cents into v_target_amount from public.purchase_payments where id = v_payment;
  elsif p_kind = 'payment' then
    select organization_id, amount_cents, bank_account_id, kind = 'payment' into v_org, v_target_amount, v_target_account, v_target_ok
    from public.purchase_payments where id = p_target for update;
    v_payment := p_target;
  elsif p_kind = 'advance' then
    select organization_id, amount_cents, bank_account_id into v_org, v_target_amount, v_target_account
    from public.supplier_advances where id = p_target for update;
    v_advance := p_target;
  else
    select organization_id, amount_cents, bank_account_id into v_org, v_target_amount, v_target_account
    from public.contract_expenses where id = p_target for update;
    v_expense := p_target;
  end if;

  if p_kind <> 'purchase' then
    if v_target_amount is null or v_org <> v_entry.organization_id or not coalesce(v_target_ok, false) then
      raise exception 'bad_target' using errcode = 'P0001';
    end if;
    if v_target_account is not null and v_target_account <> v_entry.bank_account_id then
      raise exception 'bad_account' using errcode = 'P0001';
    end if;
    select coalesce(sum(amount_cents), 0) into v_target_linked from public.bank_entry_links
    where payment_id is not distinct from v_payment and advance_id is not distinct from v_advance and expense_id is not distinct from v_expense;
    if v_target_linked + p_amount > v_target_amount then raise exception 'over_paid' using errcode = 'P0001'; end if;
    -- Un destino sin cuenta toma la del movimiento: así el pago sale de esa cuenta.
    if v_target_account is null then
      if v_payment is not null then update public.purchase_payments set bank_account_id = v_entry.bank_account_id where id = v_payment;
      elsif v_advance is not null then update public.supplier_advances set bank_account_id = v_entry.bank_account_id where id = v_advance;
      else update public.contract_expenses set bank_account_id = v_entry.bank_account_id where id = v_expense;
      end if;
    end if;
  end if;

  insert into public.bank_entry_links (organization_id, entry_id, payment_id, advance_id, expense_id, amount_cents)
  values (v_entry.organization_id, p_entry, v_payment, v_advance, v_expense, p_amount)
  returning id into v_id;
  perform public.bank_link_sync(v_payment, v_advance, v_expense, false);
  return v_id;
end;
$$;
revoke execute on function public.bank_link_add(uuid, text, uuid, bigint) from public, anon;
grant execute on function public.bank_link_add(uuid, text, uuid, bigint) to authenticated;

-- Quita un enlace.
create or replace function public.bank_link_remove(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bank_entry_links;
begin
  select * into v from public.bank_entry_links where id = p_id for update;
  if v.id is null or not public.has_role(v.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.bank_entry_links where id = p_id;
  perform public.bank_link_sync(v.payment_id, v.advance_id, v.expense_id, true);
end;
$$;
revoke execute on function public.bank_link_remove(uuid) from public, anon;
grant execute on function public.bank_link_remove(uuid) to authenticated;

-- Enlaza varios movimientos con un pago, anticipo o gasto ya creado: cada uno aporta lo que le queda libre, hasta completar el destino.
-- Lo usan los formularios de Compras, Pagos y Gastos al elegir movimientos del banco. Devuelve el total enlazado.
create or replace function public.bank_link_entries(p_kind text, p_target uuid, p_entries uuid[])
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry uuid;
  v_free bigint;
  v_room bigint;
  v_take bigint;
  v_total bigint := 0;
begin
  if p_kind is null or p_kind not in ('payment', 'advance', 'expense') then raise exception 'bad_kind' using errcode = '22023'; end if;
  if coalesce(cardinality(p_entries), 0) > 50 then raise exception 'bad_quantity' using errcode = '22023'; end if;
  foreach v_entry in array coalesce(p_entries, '{}') loop
    select n.amount_cents - coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.entry_id = n.id), 0) into v_free
    from public.bank_entries n where n.id = v_entry;
    select case p_kind
             when 'payment' then (select amount_cents from public.purchase_payments where id = p_target)
             when 'advance' then (select amount_cents from public.supplier_advances where id = p_target)
             else (select amount_cents from public.contract_expenses where id = p_target)
           end
         - coalesce((select sum(l.amount_cents) from public.bank_entry_links l
                     where (p_kind = 'payment' and l.payment_id = p_target) or (p_kind = 'advance' and l.advance_id = p_target)
                        or (p_kind = 'expense' and l.expense_id = p_target)), 0)
      into v_room;
    v_take := least(coalesce(v_free, 0), coalesce(v_room, 0));
    if v_take > 0 then
      perform public.bank_link_add(v_entry, p_kind, p_target, v_take);
      v_total := v_total + v_take;
    end if;
  end loop;
  return v_total;
end;
$$;
revoke execute on function public.bank_link_entries(text, uuid, uuid[]) from public, anon;
grant execute on function public.bank_link_entries(text, uuid, uuid[]) to authenticated;

-- Un movimiento enlazado no se elimina: primero se desenlaza.
create or replace function public.bank_entry_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bank_entries;
begin
  select * into v from public.bank_entries where id = p_id for update;
  if v.id is null or not public.has_role(v.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v.reconciled_at is not null then
    raise exception 'reconciled' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.bank_entry_links where entry_id = p_id) then
    raise exception 'linked' using errcode = 'P0001';
  end if;
  delete from public.bank_entries where id = p_id;
end;
$$;
revoke execute on function public.bank_entry_delete(uuid) from public, anon;
grant execute on function public.bank_entry_delete(uuid) to authenticated;

-- ——— Libro de la cuenta: el movimiento enlazado cuenta solo lo que le queda libre ———

create or replace function public.bank_account_ledger_lite(p_account_id uuid)
returns table (kind text, id uuid, on_date date, created_at timestamptz, reconciled_at timestamptz, delta_cents bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select 'payment'::text, pp.id, pp.moved_on, pp.created_at, pp.reconciled_at, (-pp.amount_cents)::bigint
  from public.purchase_payments pp where pp.kind = 'payment' and pp.bank_account_id = p_account_id
  union all
  select 'advance', a.id, a.paid_on, a.created_at, a.reconciled_at, (-a.amount_cents)::bigint
  from public.supplier_advances a where a.bank_account_id = p_account_id
  union all
  select 'expense', e.id, e.spent_on, e.created_at, e.reconciled_at, (-e.amount_cents)::bigint
  from public.contract_expenses e where e.bank_account_id = p_account_id
  union all
  select 'collection', k.id, k.collected_on, k.created_at, k.reconciled_at, k.amount_cents::bigint
  from public.contract_collections k where k.bank_account_id = p_account_id
  union all
  select 'transfer_out', t.id, t.moved_on, t.created_at, t.from_reconciled_at, (-t.amount_cents)::bigint
  from public.bank_transfers t where t.from_account_id = p_account_id
  union all
  select 'transfer_in', t.id, t.moved_on, t.created_at, t.to_reconciled_at, t.amount_cents::bigint
  from public.bank_transfers t where t.to_account_id = p_account_id
  union all
  select 'entry', n.id, n.moved_on, n.created_at, n.reconciled_at,
         (case when n.direction = 'in' then n.amount_cents
               else -(n.amount_cents - coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.entry_id = n.id), 0)) end)::bigint
  from public.bank_entries n where n.bank_account_id = p_account_id
$$;
revoke execute on function public.bank_account_ledger_lite(uuid) from public, anon;
grant execute on function public.bank_account_ledger_lite(uuid) to authenticated;

-- Cambia el tipo de la salida (dos columnas nuevas): se recrea junto con lo que la usa.
drop function if exists public.bank_account_movements(uuid, date, date, text, text, integer, integer);
drop function if exists public.bank_account_ledger_range(uuid, date, date);
drop function if exists public.bank_account_ledger(uuid, date, date);

-- link_cents: lo enlazado (en un movimiento propio, lo ya repartido; en un pago, anticipo o gasto, lo cubierto con movimientos del banco).
-- link_label: a qué está enlazado un movimiento propio (facturas, anticipos, gastos).
create function public.bank_account_ledger(p_account_id uuid, p_from date, p_to date)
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
         null::uuid, ''::text, ''::text, null::uuid, n.reconciled_at,
         (case when n.direction = 'in' then n.amount_cents else -(n.amount_cents - k.cents) end)::bigint, n.entry_type::text,
         k.cents::bigint, k.label::text
  from public.bank_entries n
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
revoke execute on function public.bank_account_ledger(uuid, date, date) from public, anon;
grant execute on function public.bank_account_ledger(uuid, date, date) to authenticated;

create function public.bank_account_movements(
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
  dated as (
    select d.*, (select v from opening) + sum(d.delta_cents) over (order by d.on_date, d.created_at, d.id) as balance_cents
    from public.bank_account_ledger(p_account_id, p_from, p_to) d
  ),
  da as (
    select count(*) as n,
           coalesce(sum(delta_cents), 0) as net,
           count(*) filter (where reconciled_at is null) as pend_n,
           coalesce(sum(delta_cents) filter (where reconciled_at is null), 0) as pend_c
    from dated
  ),
  hits as (
    select * from dated d
    where (coalesce(p_state, '') = ''
           or (p_state = 'pending' and d.reconciled_at is null)
           or (p_state = 'done' and d.reconciled_at is not null))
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
    'total_count', (select n from la),
    'last_reconciled_on', (select last_rec from la),
    'range_count', (select n from da),
    'pending_count', (select pend_n from da),
    'pending_cents', (select pend_c from da),
    'done_count', (select n - pend_n from da),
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

-- Lo que la importación compara con el estado de cuenta: el monto completo del movimiento (aunque ya esté enlazado), para que
-- importar otra vez el mismo archivo lo reconozca y no lo duplique.
create function public.bank_account_ledger_range(p_account_id uuid, p_from date, p_to date)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(r) order by r.on_date, r.created_at, r.id), '[]'::jsonb)
  from (
    select l.kind, l.id, l.on_date, l.created_at, l.concept, l.reference, l.reconciled_at,
           (case when l.kind = 'entry' then l.delta_cents - l.link_cents else l.delta_cents end)::bigint as delta_cents
    from public.bank_account_ledger(p_account_id, p_from, p_to) l
    order by l.on_date, l.created_at, l.id
    limit 3000
  ) r
$$;
revoke execute on function public.bank_account_ledger_range(uuid, date, date) from public, anon;
grant execute on function public.bank_account_ledger_range(uuid, date, date) to authenticated;

-- ——— Listas para elegir ———

-- Movimientos de salida con monto libre (sin enlazar del todo), para elegirlos desde Compras, Pagos y Gastos.
-- p_account: solo de esa cuenta (vacío = de todas). p_q busca concepto, contraparte, documento y monto.
create or replace function public.bank_entries_free(p_account uuid, p_q text, p_limit integer)
returns table (
  id uuid, bank_account_id uuid, account_label text, moved_on date, concept text, counterparty text, reference text,
  amount_cents bigint, free_cents bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select n.id, n.bank_account_id, (b.bank || ' · ' || b.account_number)::text, n.moved_on, n.concept::text, n.counterparty::text, n.reference::text,
         n.amount_cents::bigint, (n.amount_cents - k.cents)::bigint
  from public.bank_entries n
  join public.bank_accounts b on b.id = n.bank_account_id
  cross join lateral (select coalesce(sum(l.amount_cents), 0) as cents from public.bank_entry_links l where l.entry_id = n.id) k
  where n.direction = 'out' and n.amount_cents > k.cents
    and (p_account is null or n.bank_account_id = p_account)
    and (nullif(trim(coalesce(p_q, '')), '') is null
         or strpos(lower(n.concept || ' ' || n.counterparty || ' ' || n.reference), lower(trim(p_q))) > 0
         or strpos((n.amount_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0)
  order by n.moved_on desc, n.created_at desc, n.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;
revoke execute on function public.bank_entries_free(uuid, text, integer) from public, anon;
grant execute on function public.bank_entries_free(uuid, text, integer) to authenticated;

-- Lo que un movimiento de la cuenta puede pagar: pagos de factura, anticipos y gastos sin cuenta o de esta cuenta con monto por cubrir,
-- y facturas con saldo por registrar. kind = 'payment' | 'advance' | 'expense' | 'purchase'; remaining_cents = lo que falta por cubrir.
create or replace function public.bank_link_targets(p_account uuid, p_q text, p_limit integer)
returns table (
  kind text, id uuid, on_date date, label text, who text, contract_code text, amount_cents bigint, remaining_cents bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with acct as (select a.id, a.organization_id from public.bank_accounts a where a.id = p_account),
  t as (
    select 'payment'::text as kind, pp.id, pp.moved_on as on_date, ('Pago de factura ' || coalesce(p.number, ''))::text as label,
           coalesce(s.name, '')::text as who, c.code::text as contract_code, pp.amount_cents::bigint as amount_cents,
           (pp.amount_cents - coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.payment_id = pp.id), 0))::bigint as remaining_cents
    from public.purchase_payments pp
    join public.purchases p on p.id = pp.purchase_id
    join public.contracts c on c.id = p.contract_id
    left join public.suppliers s on s.id = p.supplier_id
    where pp.kind = 'payment' and pp.organization_id = (select organization_id from acct)
      and (pp.bank_account_id is null or pp.bank_account_id = p_account)
    union all
    select 'advance', a.id, a.paid_on, 'Anticipo a proveedor', coalesce(s.name, '')::text, c.code::text, a.amount_cents::bigint,
           (a.amount_cents - coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.advance_id = a.id), 0))::bigint
    from public.supplier_advances a
    join public.contracts c on c.id = a.contract_id
    left join public.suppliers s on s.id = a.supplier_id
    where a.organization_id = (select organization_id from acct)
      and (a.bank_account_id is null or a.bank_account_id = p_account)
    union all
    select 'expense', e.id, e.spent_on, ('Gasto: ' || e.concept)::text, e.payee::text, c.code::text, e.amount_cents::bigint,
           (e.amount_cents - coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.expense_id = e.id), 0))::bigint
    from public.contract_expenses e
    join public.contracts c on c.id = e.contract_id
    where e.organization_id = (select organization_id from acct)
      and (e.bank_account_id is null or e.bank_account_id = p_account)
    union all
    select 'purchase', p.id, p.purchased_on, ('Factura ' || coalesce(p.number, ''))::text, coalesce(s.name, '')::text, c.code::text,
           pt.payable_cents::bigint,
           (pt.payable_cents - coalesce((select sum(x.amount_cents) from public.purchase_payments x where x.purchase_id = p.id), 0))::bigint
    from public.purchases p
    join public.purchase_totals pt on pt.purchase_id = p.id
    join public.contracts c on c.id = p.contract_id
    left join public.suppliers s on s.id = p.supplier_id
    where p.status = 'complete' and p.organization_id = (select organization_id from acct)
  )
  select t.kind, t.id, t.on_date, t.label, t.who, t.contract_code, t.amount_cents, t.remaining_cents
  from t
  where t.remaining_cents > 0
    and (nullif(trim(coalesce(p_q, '')), '') is null
         or strpos(lower(t.label || ' ' || t.who || ' ' || t.contract_code), lower(trim(p_q))) > 0
         or strpos((t.remaining_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0
         or strpos((t.amount_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0)
  order by t.on_date desc nulls last, t.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;
revoke execute on function public.bank_link_targets(uuid, text, integer) from public, anon;
grant execute on function public.bank_link_targets(uuid, text, integer) to authenticated;
