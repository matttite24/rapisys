-- Movimientos libres filtrados por organización: sin cuenta elegida, la lista traía los de todas las organizaciones de las que el usuario es miembro.
-- Ahora la organización es obligatoria. Se puede repetir sin error.
do $$
begin
  if pg_get_functiondef(to_regproc('public.bank_entries_free')) not like '%p_from%' then
    raise exception 'Falta una migración anterior: corre primero 20261210140000_bank_entries_free_dates.sql.' using errcode = 'P0001';
  end if;
end $$;

drop function if exists public.bank_entries_free(uuid, text, date, date, integer);

create or replace function public.bank_entries_free(p_org uuid, p_account uuid, p_q text, p_from date, p_to date, p_limit integer)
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
  where b.organization_id = p_org
    and n.direction = 'out' and n.amount_cents > k.cents
    and (p_account is null or n.bank_account_id = p_account)
    and n.moved_on between coalesce(p_from, date '0001-01-01') and coalesce(p_to, date '9999-12-31')
    and (nullif(trim(coalesce(p_q, '')), '') is null
         or strpos(lower(n.concept || ' ' || n.counterparty || ' ' || n.reference), lower(trim(p_q))) > 0
         or strpos((n.amount_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0)
  order by n.moved_on desc, n.created_at desc, n.id desc
  limit least(greatest(coalesce(p_limit, 15), 1), 200)
$$;
revoke execute on function public.bank_entries_free(uuid, uuid, text, date, date, integer) from public, anon;
grant execute on function public.bank_entries_free(uuid, uuid, text, date, date, integer) to authenticated;
