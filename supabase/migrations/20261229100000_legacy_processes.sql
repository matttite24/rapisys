-- Procesos anteriores al sistema: solo un nombre, para clasificar movimientos del banco de esa época al conciliar.
-- Es una ETIQUETA del movimiento (bank_entries.legacy_process_id), no un enlace como bank_entry_links: el movimiento sigue contando
-- completo en el saldo, no hay pago ni factura detrás. Un movimiento etiquetado ya no se ofrece para pagar lo actual.
-- Se puede repetir sin error.

do $$
begin
  if to_regprocedure('public.bank_entries_free(uuid, uuid, text, date, date, integer)') is null then
    raise exception 'Falta una migración anterior: corre primero 20261210160000_bank_entries_free_org.sql.' using errcode = 'P0001';
  end if;
end $$;

create table if not exists public.legacy_processes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 200),
  created_at timestamptz not null default now()
);
create unique index if not exists legacy_processes_name_idx on public.legacy_processes (organization_id, lower(name));

alter table public.legacy_processes enable row level security;
drop policy if exists "legacy_processes: miembros leen" on public.legacy_processes;
create policy "legacy_processes: miembros leen" on public.legacy_processes
  for select to authenticated using (public.is_member(organization_id));
drop policy if exists "legacy_processes: operadores crean" on public.legacy_processes;
create policy "legacy_processes: operadores crean" on public.legacy_processes
  for insert to authenticated with check (public.has_role(organization_id, array['admin', 'operator']::public.org_role[]));
drop policy if exists "legacy_processes: operadores borran" on public.legacy_processes;
create policy "legacy_processes: operadores borran" on public.legacy_processes
  for delete to authenticated using (public.has_role(organization_id, array['admin', 'operator']::public.org_role[]));
grant select, insert, delete on public.legacy_processes to authenticated;

-- Sin "on delete": un proceso anterior con movimientos no se puede eliminar.
alter table public.bank_entries add column if not exists legacy_process_id uuid references public.legacy_processes (id);
create index if not exists bank_entries_legacy_idx on public.bank_entries (legacy_process_id) where legacy_process_id is not null;

-- Pone (o quita, con null) el proceso anterior de un movimiento. Sirve para entradas y salidas.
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
revoke execute on function public.bank_entry_set_legacy(uuid, uuid) from public, anon;
grant execute on function public.bank_entry_set_legacy(uuid, uuid) to authenticated;

-- Un movimiento de un proceso anterior no se enlaza con facturas ni pagos actuales (por cualquiera de los caminos de enlace).
create or replace function public.bank_entry_links_no_legacy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.bank_entries where id = new.entry_id and legacy_process_id is not null) then
    raise exception 'legacy_entry' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.bank_entry_links_no_legacy() from public, anon, authenticated;
drop trigger if exists bank_entry_links_no_legacy on public.bank_entry_links;
create trigger bank_entry_links_no_legacy before insert on public.bank_entry_links
  for each row execute function public.bank_entry_links_no_legacy();

-- Movimientos libres para pagar: sin los de procesos anteriores. Lo demás queda igual.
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
    and n.direction = 'out' and n.amount_cents > k.cents and n.legacy_process_id is null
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
