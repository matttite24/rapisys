-- Pestaña «Anticipos» de Pagos: búsqueda por proveedor, referencia, notas o fecha, igual que la de Gastos (cada palabra debe
-- aparecer, sin distinguir acentos ni mayúsculas). Devuelve lo mismo que contract_payments_view para los anticipos, más los totales
-- sin filtrar y el número de gastos (para el contador de la otra pestaña).
create or replace function public.contract_advances_view(p_contract_id uuid, p_q text, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with m as (
    select 'advance'::text as kind, a.id, a.paid_on as on_date, 'Anticipo'::text as concept, coalesce(s.name, '') as who, a.amount_cents,
           a.method, a.reference, null::uuid as purchase_id, null::date as due_on, a.notes
    from public.supplier_advances a
    left join public.suppliers s on s.id = a.supplier_id
    where a.contract_id = p_contract_id
  ),
  shown as (
    select * from m
    -- Cada palabra debe estar dentro de UN campo: supply_norm quita los espacios, así que unir los campos en un solo texto haría
    -- coincidir palabras armadas con el final de uno y el inicio del siguiente. La forma de pago se busca por su nombre en pantalla.
    where not exists (
      select 1 from unnest(regexp_split_to_array(coalesce(trim(p_q), ''), '\s+')) word
      where public.supply_norm(word) <> ''
        and not exists (
          select 1 from unnest(array[
            m.who, m.reference, m.notes, m.on_date::text, to_char(m.on_date, 'DD/MM/YYYY'),
            case m.method when 'transfer' then 'Transferencia' when 'cash' then 'Efectivo' when 'check' then 'Cheque'
                          when 'card' then 'Tarjeta' else 'Otro' end
          ]) field
          where public.supply_norm(field) like '%' || public.supply_norm(word) || '%'
        )
    )
  )
  select jsonb_build_object(
    'count', (select count(*) from shown),
    'total_cents', (select coalesce(sum(amount_cents), 0) from shown),
    'all_count', (select count(*) from m),
    'all_total_cents', (select coalesce(sum(amount_cents), 0) from m),
    'expense_count', (select count(*) from public.contract_expenses e where e.contract_id = p_contract_id),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(r) - 'notes' order by r.on_date desc, r.id)
      from (select * from shown order by on_date desc, id offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 25), 1), 200)) r
    ), '[]'::jsonb)
  )
$$;
revoke execute on function public.contract_advances_view(uuid, text, integer, integer) from public, anon;
grant execute on function public.contract_advances_view(uuid, text, integer, integer) to authenticated;
