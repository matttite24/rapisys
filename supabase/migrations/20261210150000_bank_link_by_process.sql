-- Enlazar desde Bancos por proceso: primero se elige el proceso y luego sus facturas, pagos, anticipos y gastos por cubrir; o se busca
-- en todos los procesos a la vez. Se puede repetir sin error.
--  * bank_link_candidates: todo lo que un movimiento de la cuenta puede pagar, con su proceso (interna de las dos siguientes).
--  * bank_link_processes: procesos con algo por cubrir, con cuántos y cuánto.
--  * bank_link_targets: lo que se puede cubrir, de un proceso o de todos, con búsqueda.
do $$
begin
  if to_regproc('public.bank_link_targets') is null then
    raise exception 'Falta una migración anterior: corre primero 20261210130000_bank_entry_links.sql.' using errcode = 'P0001';
  end if;
end $$;

drop function if exists public.bank_link_targets(uuid, text, integer);

create or replace function public.bank_link_candidates(p_account uuid)
returns table (
  kind text, id uuid, on_date date, label text, who text, contract_id uuid, contract_code text, contract_name text,
  amount_cents bigint, remaining_cents bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with acct as (select a.id, a.organization_id from public.bank_accounts a where a.id = p_account),
  t as (
    select 'payment'::text as kind, pp.id, pp.moved_on as on_date, ('Pago de factura ' || coalesce(p.number, ''))::text as label,
           coalesce(s.name, '')::text as who, c.id as contract_id, c.code::text as contract_code, c.name::text as contract_name,
           pp.amount_cents::bigint as amount_cents,
           (pp.amount_cents - coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.payment_id = pp.id), 0))::bigint as remaining_cents
    from public.purchase_payments pp
    join public.purchases p on p.id = pp.purchase_id
    join public.contracts c on c.id = p.contract_id
    left join public.suppliers s on s.id = p.supplier_id
    where pp.kind = 'payment' and pp.organization_id = (select organization_id from acct)
      and (pp.bank_account_id is null or pp.bank_account_id = p_account)
    union all
    select 'advance', a.id, a.paid_on, 'Anticipo a proveedor', coalesce(s.name, '')::text, c.id, c.code::text, c.name::text, a.amount_cents::bigint,
           (a.amount_cents - coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.advance_id = a.id), 0))::bigint
    from public.supplier_advances a
    join public.contracts c on c.id = a.contract_id
    left join public.suppliers s on s.id = a.supplier_id
    where a.organization_id = (select organization_id from acct)
      and (a.bank_account_id is null or a.bank_account_id = p_account)
    union all
    select 'expense', e.id, e.spent_on, ('Gasto: ' || e.concept)::text, e.payee::text, c.id, c.code::text, c.name::text, e.amount_cents::bigint,
           (e.amount_cents - coalesce((select sum(l.amount_cents) from public.bank_entry_links l where l.expense_id = e.id), 0))::bigint
    from public.contract_expenses e
    join public.contracts c on c.id = e.contract_id
    where e.organization_id = (select organization_id from acct)
      and (e.bank_account_id is null or e.bank_account_id = p_account)
    union all
    select 'purchase', p.id, p.purchased_on, ('Factura ' || coalesce(p.number, ''))::text, coalesce(s.name, '')::text, c.id, c.code::text, c.name::text,
           pt.payable_cents::bigint,
           (pt.payable_cents - coalesce((select sum(x.amount_cents) from public.purchase_payments x where x.purchase_id = p.id), 0))::bigint
    from public.purchases p
    join public.purchase_totals pt on pt.purchase_id = p.id
    join public.contracts c on c.id = p.contract_id
    left join public.suppliers s on s.id = p.supplier_id
    where p.status = 'complete' and p.organization_id = (select organization_id from acct)
  )
  select t.kind, t.id, t.on_date, t.label, t.who, t.contract_id, t.contract_code, t.contract_name, t.amount_cents, t.remaining_cents
  from t where t.remaining_cents > 0
$$;
revoke execute on function public.bank_link_candidates(uuid) from public, anon;
grant execute on function public.bank_link_candidates(uuid) to authenticated;

create or replace function public.bank_link_processes(p_account uuid, p_q text, p_limit integer)
returns table (contract_id uuid, contract_code text, contract_name text, pending_count bigint, remaining_cents bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select k.contract_id, k.contract_code, k.contract_name, count(*)::bigint, sum(k.remaining_cents)::bigint
  from public.bank_link_candidates(p_account) k
  where nullif(trim(coalesce(p_q, '')), '') is null
     or strpos(lower(k.contract_code || ' ' || k.contract_name), lower(trim(p_q))) > 0
  group by k.contract_id, k.contract_code, k.contract_name
  order by k.contract_code desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;
revoke execute on function public.bank_link_processes(uuid, text, integer) from public, anon;
grant execute on function public.bank_link_processes(uuid, text, integer) to authenticated;

create or replace function public.bank_link_targets(p_account uuid, p_contract uuid, p_q text, p_limit integer)
returns table (
  kind text, id uuid, on_date date, label text, who text, contract_code text, contract_name text, amount_cents bigint, remaining_cents bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select k.kind, k.id, k.on_date, k.label, k.who, k.contract_code, k.contract_name, k.amount_cents, k.remaining_cents
  from public.bank_link_candidates(p_account) k
  where (p_contract is null or k.contract_id = p_contract)
    and (nullif(trim(coalesce(p_q, '')), '') is null
         or strpos(lower(k.label || ' ' || k.who || ' ' || k.contract_code || ' ' || k.contract_name), lower(trim(p_q))) > 0
         or strpos((k.remaining_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0
         or strpos((k.amount_cents / 100.0)::numeric(14, 2)::text, replace(trim(p_q), ',', '.')) > 0)
  order by k.on_date desc nulls last, k.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;
revoke execute on function public.bank_link_targets(uuid, uuid, text, integer) from public, anon;
grant execute on function public.bank_link_targets(uuid, uuid, text, integer) to authenticated;
