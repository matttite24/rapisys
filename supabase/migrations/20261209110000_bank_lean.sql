-- Bancos: menos trabajo por llamada.
--  * bank_account_movements: las cifras de toda la historia (cuántos son, saldo actual, última conciliación, saldo de apertura) salen
--    de UNA sola pasada (antes eran seis recorridos separados), igual que las del rango y las del filtro. Se quitan all_pending_count y
--    all_pending_cents, que la pantalla no usa. El tope de filas por llamada sube a 5000 (la exportación pide de a 5000; la pantalla, 100).
--  * bank_statement_import: crea los movimientos con un solo INSERT y concilia con UNA llamada (antes, una por fila: hasta 1000 llamadas,
--    cada una con siete UPDATE).
-- Se puede repetir sin error.

do $$
begin
  if to_regproc('public.bank_account_ledger_lite') is null then
    raise exception 'Falta una migración anterior: corre primero 20261209100000_bank_scale.sql.' using errcode = 'P0001';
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
           or strpos(lower(d.concept || ' ' || d.who || ' ' || d.reference || ' ' || d.notes || ' ' || d.contract_code || ' ' || d.contract_name || ' ' || coalesce(d.method, '')),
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
    -- De toda la historia de la cuenta (no del rango): para el saldo actual.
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

-- Importar un estado de cuenta, por lotes: un INSERT para los movimientos nuevos y una sola llamada para conciliar.
create or replace function public.bank_statement_import(p_account uuid, p_entries jsonb, p_reconcile jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_created integer := 0;
  v_reconciled integer := 0;
  v_pay uuid[]; v_adv uuid[]; v_tout uuid[]; v_tin uuid[]; v_exp uuid[]; v_col uuid[]; v_ent uuid[];
begin
  select organization_id into v_org from public.bank_accounts where id = p_account;
  if v_org is null or not public.has_role(v_org, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if (p_entries is not null and jsonb_typeof(p_entries) <> 'array') or (p_reconcile is not null and jsonb_typeof(p_reconcile) <> 'array') then
    raise exception 'bad_lines' using errcode = '22023';
  end if;
  if coalesce(jsonb_array_length(p_entries), 0) > 1000 or coalesce(jsonb_array_length(p_reconcile), 0) > 1000 then
    raise exception 'bad_quantity' using errcode = '22023';
  end if;

  -- Si una fila es inválida no se guarda nada.
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) e
    where coalesce(trim(e->>'type'), '') = '' or char_length(e->>'type') > 40 or coalesce(e->>'direction', '') not in ('in', 'out')
       or (e->>'amount_cents') is null or (e->>'amount_cents')::bigint not between 1 and 10000000000 or (e->>'moved_on') is null
  ) then
    raise exception 'bad_lines' using errcode = '22023';
  end if;

  insert into public.bank_entries (organization_id, bank_account_id, entry_type, direction, amount_cents, moved_on, concept, reference, source, reconciled_at, reconciled_by)
  select v_org, p_account, trim(e->>'type'), e->>'direction', (e->>'amount_cents')::bigint, (e->>'moved_on')::date,
         left(coalesce(trim(e->>'concept'), ''), 200), left(coalesce(trim(e->>'reference'), ''), 100), 'statement', now(), auth.uid()
  from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) e;
  get diagnostics v_created = row_count;

  -- Lo que el sistema ya tenía y el banco confirma: una sola llamada, con los ids agrupados por tipo.
  select array_agg((x->>'id')::uuid) filter (where x->>'kind' = 'payment'),
         array_agg((x->>'id')::uuid) filter (where x->>'kind' = 'advance'),
         array_agg((x->>'id')::uuid) filter (where x->>'kind' = 'transfer_out'),
         array_agg((x->>'id')::uuid) filter (where x->>'kind' = 'transfer_in'),
         array_agg((x->>'id')::uuid) filter (where x->>'kind' = 'expense'),
         array_agg((x->>'id')::uuid) filter (where x->>'kind' = 'collection'),
         array_agg((x->>'id')::uuid) filter (where x->>'kind' = 'entry')
    into v_pay, v_adv, v_tout, v_tin, v_exp, v_col, v_ent
  from jsonb_array_elements(coalesce(p_reconcile, '[]'::jsonb)) x;
  if coalesce(cardinality(v_pay), 0) + coalesce(cardinality(v_adv), 0) + coalesce(cardinality(v_tout), 0) + coalesce(cardinality(v_tin), 0)
     + coalesce(cardinality(v_exp), 0) + coalesce(cardinality(v_col), 0) + coalesce(cardinality(v_ent), 0) > 0 then
    v_reconciled := public.bank_movements_set_reconciled(v_pay, v_adv, v_tout, v_tin, v_exp, v_col, v_ent, true);
  end if;
  return jsonb_build_object('created', v_created, 'reconciled', v_reconciled);
end;
$$;
revoke execute on function public.bank_statement_import(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.bank_statement_import(uuid, jsonb, jsonb) to authenticated;
