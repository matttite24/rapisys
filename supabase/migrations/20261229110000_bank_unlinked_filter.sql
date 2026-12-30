-- Pestaña «Sin vincular» en los movimientos de una cuenta: los movimientos propios (importados o registrados a mano) que todavía
-- tienen dinero sin enlazar con facturas, anticipos o gastos y que no se clasificaron como de un proceso anterior.
-- Misma función de 20261210130000_bank_entry_links.sql, con el estado 'unlinked' y su conteo. Se puede repetir sin error.

do $$
begin
  if to_regclass('public.legacy_processes') is null then
    raise exception 'Falta una migración anterior: corre primero 20261229100000_legacy_processes.sql.' using errcode = 'P0001';
  end if;
end $$;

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
             and not exists (select 1 from public.bank_entries e where e.id = d.id and e.legacy_process_id is not null)) as unlinked
    from public.bank_account_ledger(p_account_id, p_from, p_to) d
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
    select * from dated d
    where (coalesce(p_state, '') = ''
           or (p_state = 'pending' and d.reconciled_at is null)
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
    'total_count', (select n from la),
    'last_reconciled_on', (select last_rec from la),
    'range_count', (select n from da),
    'pending_count', (select pend_n from da),
    'pending_cents', (select pend_c from da),
    'done_count', (select n - pend_n from da),
    'unlinked_count', (select unlinked_n from da),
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
