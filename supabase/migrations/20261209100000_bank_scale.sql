-- Bancos para el paso de los años: la lista de movimientos ya no reconstruye con joins TODA la historia de la cuenta cada vez.
--  * bank_account_ledger_lite: solo lo necesario para sumar y contar (fecha, signo, conciliado), sin unir con facturas, procesos ni
--    proveedores. De ahí salen el saldo actual, los pendientes y la última conciliación de toda la historia.
--  * bank_account_ledger(cuenta, desde, hasta): el detalle completo (con joins) pero solo del rango pedido, con las fechas empujadas
--    a cada tabla para que use sus índices (cuenta, fecha).
--  * El saldo corrido de cada fila parte del saldo de apertura del rango (lo anterior se suma sin detalle), así la ventana de
--    suma corre solo sobre el rango.
--  * El tope de filas por llamada sube a 1000 (la pantalla pide 100; la exportación a Excel pide de a 1000).
-- Se puede repetir sin error.

do $$
begin
  if to_regproc('public.bank_account_ledger') is null then
    raise exception 'Falta una migración anterior: corre primero 20261208100000_bank_entries.sql.' using errcode = 'P0001';
  end if;
end $$;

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
         (case when n.direction = 'in' then n.amount_cents else -n.amount_cents end)::bigint
  from public.bank_entries n where n.bank_account_id = p_account_id
$$;
revoke execute on function public.bank_account_ledger_lite(uuid) from public, anon;
grant execute on function public.bank_account_ledger_lite(uuid) to authenticated;

create or replace function public.bank_account_ledger(p_account_id uuid, p_from date, p_to date)
returns table (
  kind text, id uuid, on_date date, created_at timestamptz, concept text, who text, amount_cents bigint, method text,
  reference text, notes text, contract_id uuid, contract_code text, contract_name text, purchase_id uuid,
  reconciled_at timestamptz, delta_cents bigint, entry_type text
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
         (-pp.amount_cents)::bigint, null::text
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
         (-a.amount_cents)::bigint, null::text
  from public.supplier_advances a
  join public.contracts c on c.id = a.contract_id
  left join public.suppliers s on s.id = a.supplier_id
  where a.bank_account_id = p_account_id
    and a.paid_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'expense', e.id, e.spent_on, e.created_at, e.concept::text, e.payee::text,
         e.amount_cents::bigint, e.payment_method::text, e.document_ref::text, e.notes::text,
         c.id, c.code::text, c.name::text, null::uuid, e.reconciled_at,
         (-e.amount_cents)::bigint, null::text
  from public.contract_expenses e
  join public.contracts c on c.id = e.contract_id
  where e.bank_account_id = p_account_id
    and e.spent_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'collection', k.id, k.collected_on, k.created_at, 'Cobro del proceso', coalesce(cl.name, '')::text,
         k.amount_cents::bigint, k.method::text, k.reference::text, k.notes::text,
         c.id, c.code::text, c.name::text, null::uuid, k.reconciled_at,
         k.amount_cents::bigint, null::text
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
         (-t.amount_cents)::bigint, null::text
  from public.bank_transfers t
  join public.bank_accounts b on b.id = t.to_account_id
  where t.from_account_id = p_account_id
    and t.moved_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'transfer_in', t.id, t.moved_on, t.created_at,
         ('Transferencia desde ' || b.bank || ' · ' || b.account_number)::text, ''::text,
         t.amount_cents::bigint, 'transfer'::text, t.reference::text, t.notes::text,
         null::uuid, ''::text, ''::text, null::uuid, t.to_reconciled_at,
         t.amount_cents::bigint, null::text
  from public.bank_transfers t
  join public.bank_accounts b on b.id = t.from_account_id
  where t.to_account_id = p_account_id
    and t.moved_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
  union all
  select 'entry', n.id, n.moved_on, n.created_at, n.concept::text, n.counterparty::text,
         n.amount_cents::bigint, null::text, n.reference::text, n.notes::text,
         null::uuid, ''::text, ''::text, null::uuid, n.reconciled_at,
         (case when n.direction = 'in' then n.amount_cents else -n.amount_cents end)::bigint, n.entry_type::text
  from public.bank_entries n
  where n.bank_account_id = p_account_id
    and n.moved_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
$$;
revoke execute on function public.bank_account_ledger(uuid, date, date) from public, anon;
grant execute on function public.bank_account_ledger(uuid, date, date) to authenticated;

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
  -- Toda la historia, liviana: para las cifras de la cuenta y el saldo de apertura del rango.
  l as (
    select * from public.bank_account_ledger_lite(p_account_id)
  ),
  opening as (
    select (select initial_cents from acct) + coalesce(sum(l.delta_cents) filter (where p_from is not null and l.on_date < p_from), 0) as v
    from l
  ),
  -- Solo el rango, con detalle y saldo corrido desde la apertura.
  dated as (
    select d.*, (select v from opening) + sum(d.delta_cents) over (order by d.on_date, d.created_at, d.id) as balance_cents
    from public.bank_account_ledger(p_account_id, p_from, p_to) d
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
  )
  select case when not exists (select 1 from acct) then null else jsonb_build_object(
    'opening_cents', (select v from opening),
    'closing_cents', (select v from opening) + (select coalesce(sum(delta_cents), 0) from dated),
    -- De toda la historia de la cuenta (no del rango): para la tarjeta de la cuenta.
    'current_cents', (select initial_cents from acct) + (select coalesce(sum(delta_cents), 0) from l),
    'total_count', (select count(*) from l),
    'all_pending_count', (select count(*) from l where reconciled_at is null),
    'all_pending_cents', (select coalesce(sum(delta_cents), 0) from l where reconciled_at is null),
    'last_reconciled_on', (select max(on_date) from l where reconciled_at is not null),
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
        limit least(greatest(p_limit, 1), 1000)
      ) r
    ), '[]'::jsonb)
  ) end
$$;
revoke execute on function public.bank_account_movements(uuid, date, date, text, text, integer, integer) from public, anon;
grant execute on function public.bank_account_movements(uuid, date, date, text, text, integer, integer) to authenticated;

-- Lo que la importación compara con el estado de cuenta (ahora pide solo ese rango al detalle).
create or replace function public.bank_account_ledger_range(p_account_id uuid, p_from date, p_to date)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(r) order by r.on_date, r.created_at, r.id), '[]'::jsonb)
  from (
    select l.kind, l.id, l.on_date, l.created_at, l.concept, l.reference, l.reconciled_at, l.delta_cents
    from public.bank_account_ledger(p_account_id, p_from, p_to) l
    order by l.on_date, l.created_at, l.id
    limit 3000
  ) r
$$;
revoke execute on function public.bank_account_ledger_range(uuid, date, date) from public, anon;
grant execute on function public.bank_account_ledger_range(uuid, date, date) to authenticated;

-- La versión sin fechas ya no la usa nadie.
drop function if exists public.bank_account_ledger(uuid);
