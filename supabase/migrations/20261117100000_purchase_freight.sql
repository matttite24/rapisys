-- Transporte / logística en las compras: el flete forma parte del costo de los productos.
--
-- Dos orígenes, un solo mecanismo:
--  * Una línea de la factura marcada como transporte (is_freight): no es un producto, no se asigna ni se recibe
--    (nace "recibida" para que ningún flujo la pida). Su valor, con su propio IVA, se reparte entre las demás líneas.
--  * Un monto aparte de la compra (purchases.freight_cents, con su IVA freight_vat_rate): transporte que no vino en la factura.
-- Se reparte entre las líneas de producto en proporción al subtotal de cada una y queda guardado POR UNIDAD, ya con IVA, en
-- purchase_lines.unit_freight_cents. Ese valor viaja con el costo: se copia a los lotes de bodega y a cada tramo asignado
-- (supply_sources), y la utilidad calcula  cantidad × (costo × (1 + IVA) + flete por unidad).

-- Esta migración se puede repetir sin error (if not exists / or replace / drop if exists).
alter table public.purchases
  add column if not exists freight_cents bigint not null default 0 check (freight_cents >= 0 and freight_cents <= 10000000000),
  add column if not exists freight_vat_rate numeric(5, 2) not null default 0 check (freight_vat_rate >= 0 and freight_vat_rate <= 100);

alter table public.purchase_lines
  add column if not exists is_freight boolean not null default false,
  add column if not exists unit_freight_cents numeric(16, 4) not null default 0 check (unit_freight_cents >= 0);
alter table public.purchase_lines drop constraint if exists purchase_lines_freight_shape;
alter table public.purchase_lines
  add constraint purchase_lines_freight_shape check (not is_freight or (item_id is null and not create_item and received_qty = quantity));

alter table public.stock_lots add column if not exists unit_freight_cents numeric(16, 4) not null default 0 check (unit_freight_cents >= 0);
alter table public.supply_sources add column if not exists unit_freight_cents numeric(16, 4) not null default 0 check (unit_freight_cents >= 0);

-- Todo lote y todo tramo nuevo toma el flete de su origen (la línea de factura o el lote), sin tocar las funciones que los crean.
create or replace function public.freight_fill()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.purchase_line_id is not null then
    select unit_freight_cents into new.unit_freight_cents from public.purchase_lines where id = new.purchase_line_id;
  elsif tg_table_name = 'supply_sources' then
    -- (anidado a propósito: stock_lots no tiene lot_id y plpgsql resolvería el campo al evaluar la condición)
    if new.lot_id is not null then
      select unit_freight_cents into new.unit_freight_cents from public.stock_lots where id = new.lot_id;
    end if;
  end if;
  new.unit_freight_cents := coalesce(new.unit_freight_cents, 0);
  return new;
end;
$$;
drop trigger if exists stock_lots_freight on public.stock_lots;
create trigger stock_lots_freight before insert on public.stock_lots
  for each row execute function public.freight_fill();
drop trigger if exists supply_sources_freight on public.supply_sources;
create trigger supply_sources_freight before insert on public.supply_sources
  for each row execute function public.freight_fill();

-- Reparte el flete de una compra (líneas de transporte + monto aparte, ya con IVA) entre sus líneas de producto, en proporción
-- a su subtotal, y lo propaga a lo que ya salió de esas líneas (lotes y tramos asignados). Solo la llaman otras funciones.
create or replace function public.purchase_allocate_freight(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_freight numeric;
  v_base numeric;
begin
  select * into v_purchase from public.purchases where id = p_purchase_id;
  if v_purchase.id is null then
    return;
  end if;
  select coalesce(sum(coalesce(line_total_cents, round(quantity * unit_cost_cents)) * (100 + vat_rate) / 100), 0)
  into v_freight
  from public.purchase_lines where purchase_id = p_purchase_id and is_freight;
  v_freight := v_freight + v_purchase.freight_cents * (100 + v_purchase.freight_vat_rate) / 100;

  select coalesce(sum(coalesce(line_total_cents, round(quantity * unit_cost_cents))), 0)
  into v_base
  from public.purchase_lines where purchase_id = p_purchase_id and not is_freight;

  update public.purchase_lines
  set unit_freight_cents = case
    when is_freight or v_base <= 0 then 0
    else v_freight * (coalesce(line_total_cents, round(quantity * unit_cost_cents)) / v_base) / quantity
  end
  where purchase_id = p_purchase_id;

  update public.stock_lots sl set unit_freight_cents = pl.unit_freight_cents
  from public.purchase_lines pl
  where pl.purchase_id = p_purchase_id and sl.purchase_line_id = pl.id;

  update public.supply_sources ss set unit_freight_cents = pl.unit_freight_cents
  from public.purchase_lines pl
  where pl.purchase_id = p_purchase_id
    and (ss.purchase_line_id = pl.id
         or ss.lot_id in (select sl.id from public.stock_lots sl where sl.purchase_line_id = pl.id));
end;
$$;
revoke execute on function public.purchase_allocate_freight(uuid) from public, anon, authenticated;

-- Cambia el transporte aparte de una compra (borrador o completa) y recalcula el costo de todo lo que salió de ella.
create or replace function public.purchase_set_freight(p_purchase_id uuid, p_cents bigint, p_vat numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_status public.contract_status;
begin
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if v_purchase.id is null or not public.has_role(v_purchase.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select status into v_status from public.contracts where id = v_purchase.contract_id;
  if v_status <> 'in_progress' then
    raise exception 'not_in_progress' using errcode = 'P0001';
  end if;
  if p_cents is null or p_cents < 0 or p_cents > 10000000000 or p_vat is null or p_vat < 0 or p_vat > 100 then
    raise exception 'bad_quantity' using errcode = '22023';
  end if;
  update public.purchases set freight_cents = p_cents, freight_vat_rate = p_vat where id = p_purchase_id;
  perform public.purchase_allocate_freight(p_purchase_id);
end;
$$;
revoke execute on function public.purchase_set_freight(uuid, bigint, numeric) from public, anon;
grant execute on function public.purchase_set_freight(uuid, bigint, numeric) to authenticated;

-- Borrador: gana el transporte aparte y la marca de línea de transporte. La función cambia de firma: se reemplaza la anterior.
-- p_lines: [{"item_id"?, "quantity", "unit_cost_cents", "line_total_cents"?, "vat_rate", "xml_code"?, "xml_description"?, "is_freight"?, ...}]
drop function if exists public.purchase_save_draft(uuid, uuid, uuid, text, date, text, jsonb, jsonb);
drop function if exists public.purchase_save_draft(uuid, uuid, uuid, text, date, text, jsonb, jsonb, bigint, numeric);

create function public.purchase_save_draft(
  p_contract_id uuid,
  p_id uuid,
  p_supplier_id uuid,
  p_number text,
  p_date date,
  p_notes text,
  p_lines jsonb,
  p_xml jsonb default null,
  p_freight_cents bigint default 0,
  p_freight_vat numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contract public.contracts;
  v_purchase public.purchases;
  v_id uuid;
  v_elem jsonb;
  v_pos integer;
  v_item uuid;
  v_qty numeric;
  v_cost bigint;
  v_freight boolean;
  v_number text := nullif(trim(coalesce(p_number, '')), '');
begin
  select * into v_contract from public.contracts where id = p_contract_id for update;
  if v_contract.id is null or not public.has_role(v_contract.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_contract.status <> 'in_progress' then
    raise exception 'not_in_progress' using errcode = 'P0001';
  end if;
  if p_supplier_id is not null
     and not exists (select 1 from public.suppliers where id = p_supplier_id and organization_id = v_contract.organization_id) then
    raise exception 'bad_supplier' using errcode = '22023';
  end if;
  if p_date is null then
    raise exception 'bad_invoice' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 1000 then
    raise exception 'no_lines' using errcode = '22023';
  end if;
  if p_freight_cents is null or p_freight_cents < 0 or p_freight_cents > 10000000000
     or p_freight_vat is null or p_freight_vat < 0 or p_freight_vat > 100 then
    raise exception 'bad_quantity' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.purchases (organization_id, contract_id, supplier_id, number, purchased_on, notes, status, xml_info, freight_cents, freight_vat_rate)
    values (v_contract.organization_id, p_contract_id, p_supplier_id, v_number, p_date, nullif(trim(p_notes), ''), 'draft', p_xml,
            p_freight_cents, p_freight_vat)
    returning id into v_id;
  else
    select * into v_purchase from public.purchases
    where id = p_id and contract_id = p_contract_id for update;
    if v_purchase.id is null then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if v_purchase.status <> 'draft' then
      raise exception 'not_draft' using errcode = 'P0001';
    end if;
    update public.purchases
    set supplier_id = p_supplier_id, number = v_number, purchased_on = p_date, notes = nullif(trim(p_notes), ''), xml_info = p_xml,
        freight_cents = p_freight_cents, freight_vat_rate = p_freight_vat
    where id = p_id;
    delete from public.purchase_lines where purchase_id = p_id;
    v_id := p_id;
  end if;

  for v_elem, v_pos in select value, ordinality from jsonb_array_elements(p_lines) with ordinality loop
    v_freight := coalesce((v_elem ->> 'is_freight')::boolean, false);
    v_item := case when v_freight then null else (v_elem ->> 'item_id')::uuid end;
    v_qty := (v_elem ->> 'quantity')::numeric;
    v_cost := (v_elem ->> 'unit_cost_cents')::bigint;
    if v_qty is null or v_qty <= 0 or v_cost is null or v_cost < 0 then
      raise exception 'bad_quantity' using errcode = '22023';
    end if;
    if v_item is not null
       and not exists (select 1 from public.items where id = v_item and organization_id = v_contract.organization_id) then
      raise exception 'bad_item' using errcode = '22023';
    end if;
    insert into public.purchase_lines
      (organization_id, purchase_id, item_id, quantity, unit_cost_cents, line_total_cents, vat_rate, xml_code, xml_description, position,
       create_item, new_part_number, new_name, verified, is_freight, received_qty)
    values
      (v_contract.organization_id, v_id, v_item, v_qty, v_cost, (v_elem ->> 'line_total_cents')::bigint,
       coalesce((v_elem ->> 'vat_rate')::numeric, 15), v_elem ->> 'xml_code', v_elem ->> 'xml_description', v_pos,
       not v_freight and coalesce((v_elem ->> 'create_item')::boolean, false) and v_item is null,
       case when v_freight then null else nullif(trim(v_elem ->> 'new_part_number'), '') end,
       case when v_freight then null else nullif(trim(v_elem ->> 'new_name'), '') end,
       not v_freight and coalesce((v_elem ->> 'verified')::boolean, false),
       v_freight, case when v_freight then v_qty else 0 end);
  end loop;

  perform public.purchase_allocate_freight(v_id);
  return v_id;
end;
$$;
revoke execute on function public.purchase_save_draft(uuid, uuid, uuid, text, date, text, jsonb, jsonb, bigint, numeric) from public, anon;
grant execute on function public.purchase_save_draft(uuid, uuid, uuid, text, date, text, jsonb, jsonb, bigint, numeric) to authenticated;

-- Completar: las líneas de transporte no piden producto. Se vuelve a repartir el flete por si cambió algo.
create or replace function public.purchase_complete(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_status public.contract_status;
  v_line public.purchase_lines;
  v_item uuid;
  v_name text;
  v_matches uuid[];
  v_made jsonb := '{}'::jsonb; -- número de parte (mayúsculas) -> producto creado en esta factura
begin
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if v_purchase.id is null or not public.has_role(v_purchase.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select status into v_status from public.contracts where id = v_purchase.contract_id;
  if v_status <> 'in_progress' then
    raise exception 'not_in_progress' using errcode = 'P0001';
  end if;
  if v_purchase.status <> 'draft' then
    raise exception 'not_draft' using errcode = 'P0001';
  end if;
  if v_purchase.supplier_id is null then
    raise exception 'bad_supplier' using errcode = '22023';
  end if;
  if v_purchase.number is null then
    raise exception 'bad_invoice' using errcode = '22023';
  end if;
  -- Una factura solo de transporte no tiene nada que abastecer.
  if not exists (select 1 from public.purchase_lines where purchase_id = p_purchase_id and not is_freight) then
    raise exception 'no_lines' using errcode = '22023';
  end if;

  for v_line in
    select * from public.purchase_lines
    where purchase_id = p_purchase_id and item_id is null and not is_freight
    order by position
  loop
    v_name := coalesce(nullif(trim(v_line.new_name), ''), nullif(trim(v_line.xml_description), ''));
    if not v_line.create_item or v_name is null then
      raise exception 'bad_item' using errcode = '22023';
    end if;

    v_item := null;
    if v_line.new_part_number is not null then
      -- Ya creado por otra línea de esta factura, o ya existente en la bodega con ese número de parte.
      v_item := (v_made ->> upper(v_line.new_part_number))::uuid;
      if v_item is null then
        select array_agg(i.id) into v_matches
        from public.items i
        where i.organization_id = v_purchase.organization_id and i.is_active
          and (upper(i.sku) = upper(v_line.new_part_number)
               or exists (select 1 from unnest(i.part_numbers) x where upper(x) = upper(v_line.new_part_number)));
        if cardinality(v_matches) = 1 then
          v_item := v_matches[1];
        end if;
      end if;
    end if;

    if v_item is null then
      insert into public.items (organization_id, name, description, part_numbers)
      values (v_purchase.organization_id, v_name, nullif(trim(v_line.xml_description), ''),
              case when v_line.new_part_number is null then '{}' else array[v_line.new_part_number] end)
      returning id into v_item;
      if v_line.new_part_number is not null then
        v_made := v_made || jsonb_build_object(upper(v_line.new_part_number), v_item);
      end if;
      insert into public.item_supplier_prices (organization_id, item_id, supplier_id, unit_cost_cents, vat_rate, supplier_sku)
      values (v_purchase.organization_id, v_item, v_purchase.supplier_id, v_line.unit_cost_cents, v_line.vat_rate, v_line.new_part_number)
      on conflict (item_id, supplier_id) do nothing;
    end if;

    update public.purchase_lines set item_id = v_item, create_item = false where id = v_line.id;
  end loop;

  update public.purchases set status = 'complete' where id = p_purchase_id;
  perform public.purchase_allocate_freight(p_purchase_id);
end;
$$;

-- Totales de la factura: el subtotal y el IVA siguen siendo los de TODA la factura (incluida la línea de transporte, que se paga
-- con ella); las líneas, unidades, pendientes de asignar y recibidas cuentan solo productos. payable_cents es lo que se paga en total.
create or replace view public.purchase_totals with (security_invoker = true) as
select
  p.id as purchase_id, p.organization_id, p.contract_id,
  count(pl.id) filter (where not pl.is_freight) as lines,
  coalesce(sum(pl.quantity) filter (where not pl.is_freight), 0) as units,
  coalesce(sum(a.subtotal), 0)::bigint as subtotal_cents,
  coalesce(sum(a.vat), 0)::bigint as vat_cents,
  coalesce(sum(pl.quantity - coalesce(s.assigned, 0)) filter (where not pl.is_freight), 0) as unassigned,
  coalesce(sum(pl.received_qty) filter (where not pl.is_freight), 0) as received,
  -- Lo que se paga por la compra: la factura (subtotal + IVA) más el transporte aparte con su IVA, cuando se paga junto con ella.
  (coalesce(sum(a.subtotal), 0) + coalesce(sum(a.vat), 0)
    + round(p.freight_cents * (100 + p.freight_vat_rate) / 100))::bigint as payable_cents
from public.purchases p
left join public.purchase_lines pl on pl.purchase_id = p.id
left join lateral (select coalesce(pl.line_total_cents, round(pl.quantity * pl.unit_cost_cents)) as subtotal) sub on true
left join lateral (
  select sub.subtotal, round(sub.subtotal * round(pl.vat_rate * 100) / 10000) as vat
) a on true
left join lateral (
  select sum(ss.quantity) as assigned from public.supply_sources ss where ss.purchase_line_id = pl.id
) s on true
group by p.id;

-- Eliminar una compra: las líneas de transporte nacen "recibidas" y no cuentan como mercadería recibida.
create or replace function public.purchase_delete(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_status public.contract_status;
begin
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if v_purchase.id is null or not public.has_role(v_purchase.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select status into v_status from public.contracts where id = v_purchase.contract_id;
  if v_status <> 'in_progress' then
    raise exception 'not_in_progress' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.purchase_lines where purchase_id = p_purchase_id and received_qty > 0 and not is_freight) then
    raise exception 'has_received' using errcode = 'P0001';
  end if;

  delete from public.supply_sources
  where purchase_line_id in (select id from public.purchase_lines where purchase_id = p_purchase_id);
  delete from public.purchases where id = p_purchase_id;
end;
$$;

-- Pagos: el tope es el total de la compra (factura + transporte aparte), para registrar una sola transferencia por todo.
create or replace function public.purchase_movement_add(
  p_purchase_id uuid,
  p_kind text,
  p_amount_cents bigint,
  p_moved_on date,
  p_due_on date,
  p_method text,
  p_bank_account_id uuid,
  p_advance_id uuid,
  p_reference text,
  p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_total bigint;
  v_used bigint;
  v_adv public.supplier_advances;
  v_adv_used bigint;
  v_id uuid;
begin
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if v_purchase.id is null or not public.has_role(v_purchase.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_purchase.status <> 'complete' then raise exception 'purchase_draft' using errcode = 'P0001'; end if;
  if p_kind not in ('payment', 'credit', 'advance') then raise exception 'bad_kind' using errcode = '22023'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'bad_amount' using errcode = '22023'; end if;

  -- Total de la compra (con IVA, y con el transporte aparte si lo hay) y lo ya registrado: pagos, créditos y anticipos aplicados no pasan del total.
  select coalesce(payable_cents, 0) into v_total from public.purchase_totals where purchase_id = p_purchase_id;
  select coalesce(sum(amount_cents), 0) into v_used from public.purchase_payments where purchase_id = p_purchase_id;
  if v_used + p_amount_cents > coalesce(v_total, 0) then raise exception 'over_paid' using errcode = 'P0001'; end if;

  if p_kind = 'advance' then
    select * into v_adv from public.supplier_advances where id = p_advance_id for update;
    if v_adv.id is null or v_adv.organization_id <> v_purchase.organization_id
       or v_adv.contract_id <> v_purchase.contract_id or v_adv.supplier_id <> v_purchase.supplier_id then
      raise exception 'bad_advance' using errcode = 'P0001';
    end if;
    select coalesce(sum(amount_cents), 0) into v_adv_used from public.purchase_payments where advance_id = v_adv.id;
    if v_adv_used + p_amount_cents > v_adv.amount_cents then raise exception 'over_advance' using errcode = 'P0001'; end if;
  end if;

  insert into public.purchase_payments
    (organization_id, purchase_id, kind, amount_cents, moved_on, due_on, method, bank_account_id, advance_id, reference, notes)
  values
    (v_purchase.organization_id, p_purchase_id, p_kind, p_amount_cents, p_moved_on,
     case when p_kind = 'credit' then p_due_on end,
     case when p_kind = 'payment' then p_method end,
     case when p_kind = 'payment' then p_bank_account_id end,
     case when p_kind = 'advance' then p_advance_id end,
     coalesce(trim(p_reference), ''), coalesce(trim(p_notes), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Utilidad y cobro: el costo de cada tramo suma su flete por unidad (que ya trae IVA).
-- Mismas funciones de antes; solo cambia la expresión del costo.
-- ---------------------------------------------------------------------------------------------------------------------

-- Revisión: la utilidad se calcula sobre lo realmente pagado, es decir el costo CON IVA de cada compra.
-- Cada tramo asignado a una línea toma el IVA de su línea de factura (por la compra o por el lote de bodega que viene de
-- una factura); si no se conoce (lote cargado a mano), se usa el 15 %. Solo cambia el costo; el precio ref. no se toca.
create or replace function public.contract_profit_summary(p_contract_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with ln as (
    select
      ci.id,
      ci.list_id,
      ci.reference_price_cents as ref,
      coalesce(round(sum(ss.quantity * (ss.unit_cost_cents * (100 + coalesce(pl.vat_rate, 15)) / 100 + ss.unit_freight_cents))), 0)::bigint as cost,
      count(ss.id) filter (where ss.unit_cost_cents is null) as unknown,
      count(ss.id) as sources
    from public.contract_items ci
    left join public.supply_sources ss on ss.contract_item_id = ci.id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
    where ci.contract_id = p_contract_id
    group by ci.id
  )
  select jsonb_build_object(
    'contract_cents', (select c.total_cents from public.contracts c where c.id = p_contract_id),
    'expenses_cents', (select coalesce(sum(e.amount_cents), 0) from public.contract_expenses e where e.contract_id = p_contract_id),
    'lists', coalesce((
      select jsonb_agg(x order by x.created_at)
      from (
        select
          cl.id,
          cl.name,
          cl.created_at,
          count(ln.id) as lines,
          coalesce(sum(ln.ref) filter (where ln.ref is not null and ln.sources > 0), 0)::bigint as reference_cents,
          coalesce(sum(ln.cost) filter (where ln.ref is not null and ln.sources > 0), 0)::bigint as cost_cents,
          count(ln.id) filter (where ln.ref is null) as no_price,
          count(ln.id) filter (where ln.ref is not null and ln.sources = 0) as pending,
          count(ln.id) filter (where ln.ref is not null and ln.sources > 0 and ln.unknown > 0) as partial
        from public.contract_lists cl
        left join ln on ln.list_id = cl.id
        where cl.contract_id = p_contract_id
        group by cl.id
      ) x
    ), '[]'::jsonb)
  )
$$;

revoke execute on function public.contract_profit_summary(uuid) from public, anon;
grant execute on function public.contract_profit_summary(uuid) to authenticated;

create or replace function public.contract_profit_lines(p_list_id uuid, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'total', (select count(*) from public.contract_items ci where ci.list_id = p_list_id),
    'lines', coalesce((
      select jsonb_agg(t order by t.created_at, t.id)
      from (
        select
          ci.id,
          ci.created_at,
          ci.part_number,
          ci.description,
          ci.quantity,
          ci.unit,
          ci.reference_price_cents as reference_cents,
          coalesce(round(sum(ss.quantity * (ss.unit_cost_cents * (100 + coalesce(pl.vat_rate, 15)) / 100 + ss.unit_freight_cents))), 0)::bigint as cost_cents,
          count(ss.id) filter (where ss.unit_cost_cents is null) as unknown,
          count(ss.id) as sources
        from public.contract_items ci
        left join public.supply_sources ss on ss.contract_item_id = ci.id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
        where ci.list_id = p_list_id
        group by ci.id
        order by ci.created_at, ci.id
        offset greatest(p_offset, 0)
        limit least(greatest(p_limit, 1), 200)
      ) t
    ), '[]'::jsonb)
  )
$$;

revoke execute on function public.contract_profit_lines(uuid, integer, integer) from public, anon;
grant execute on function public.contract_profit_lines(uuid, integer, integer) to authenticated;

create or replace function public.contract_profit_deliveries(p_contract_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with ln as (
    select
      ci.id,
      ci.reference_price_cents as ref,
      coalesce(round(sum(ss.quantity * (ss.unit_cost_cents * (100 + coalesce(pl.vat_rate, 15)) / 100 + ss.unit_freight_cents))), 0)::bigint as cost,
      count(ss.id) filter (where ss.unit_cost_cents is null) as unknown,
      count(ss.id) as sources
    from public.contract_items ci
    left join public.supply_sources ss on ss.contract_item_id = ci.id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
    where ci.contract_id = p_contract_id
    group by ci.id
  )
  select coalesce(jsonb_agg(x order by x.number), '[]'::jsonb)
  from (
    select
      d.id, d.number, d.delivered_on, d.list_id, cl.name as list_name,
      count(dl.id) as lines,
      coalesce(sum(ln.ref) filter (where ln.ref is not null and ln.sources > 0), 0)::bigint as reference_cents,
      coalesce(sum(ln.cost) filter (where ln.ref is not null and ln.sources > 0), 0)::bigint as cost_cents,
      count(dl.id) filter (where ln.ref is null) as no_price,
      count(dl.id) filter (where ln.ref is not null and ln.sources = 0) as pending,
      count(dl.id) filter (where ln.ref is not null and ln.sources > 0 and ln.unknown > 0) as partial
    from public.deliveries d
    join public.contract_lists cl on cl.id = d.list_id
    left join public.delivery_lines dl on dl.delivery_id = d.id
    left join ln on ln.id = dl.contract_item_id
    where d.contract_id = p_contract_id and d.voided_at is null
    group by d.id, cl.name
  ) x
$$;
revoke execute on function public.contract_profit_deliveries(uuid) from public, anon;
grant execute on function public.contract_profit_deliveries(uuid) to authenticated;

create or replace function public.contract_profit_delivery_lines(p_delivery_id uuid, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'total', (select count(*) from public.delivery_lines dl where dl.delivery_id = p_delivery_id),
    'lines', coalesce((
      select jsonb_agg(t order by t.created_at, t.id)
      from (
        select
          ci.id,
          ci.created_at,
          ci.part_number,
          ci.description,
          ci.quantity,
          ci.unit,
          ci.reference_price_cents as reference_cents,
          coalesce(round(sum(ss.quantity * (ss.unit_cost_cents * (100 + coalesce(pl.vat_rate, 15)) / 100 + ss.unit_freight_cents))), 0)::bigint as cost_cents,
          count(ss.id) filter (where ss.unit_cost_cents is null) as unknown,
          count(ss.id) as sources
        from public.delivery_lines dl
        join public.contract_items ci on ci.id = dl.contract_item_id
        left join public.supply_sources ss on ss.contract_item_id = ci.id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
        where dl.delivery_id = p_delivery_id
        group by ci.id
        order by ci.created_at, ci.id
        offset greatest(p_offset, 0)
        limit least(greatest(p_limit, 1), 200)
      ) t
    ), '[]'::jsonb)
  )
$$;
revoke execute on function public.contract_profit_delivery_lines(uuid, integer, integer) from public, anon;
grant execute on function public.contract_profit_delivery_lines(uuid, integer, integer) to authenticated;


-- Líneas de una entrega para el reporte de cobro: costo con IVA (lo realmente pagado), el ajuste de cada línea, su valor
-- final y los totales de TODAS las líneas incluidas (no solo de la página). Con margen ajustado, valor final = costo × (1 + margen).
create or replace function public.contract_billing_lines(p_delivery_id uuid, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with base as (
    select
      ci.id,
      ci.created_at,
      ci.part_number,
      ci.description,
      ci.quantity,
      ci.unit,
      ci.reference_price_cents as reference_cents,
      coalesce(round(sum(ss.quantity * (ss.unit_cost_cents * (100 + coalesce(pl.vat_rate, 15)) / 100 + ss.unit_freight_cents))), 0)::bigint as cost_cents,
      count(ss.id) filter (where ss.unit_cost_cents is null) as unknown,
      count(ss.id) as sources,
      ba.margin_percent as margin_override,
      coalesce(ba.excluded, false) as excluded
    from public.delivery_lines dl
    join public.contract_items ci on ci.id = dl.contract_item_id
    left join public.supply_sources ss on ss.contract_item_id = ci.id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
    left join public.billing_adjustments ba on ba.delivery_id = dl.delivery_id and ba.contract_item_id = ci.id
    where dl.delivery_id = p_delivery_id
    group by ci.id, ba.margin_percent, ba.excluded
  ),
  calc as (
    select b.*,
      case
        when b.margin_override is not null and b.sources > 0
          then round(b.cost_cents * (10000 + round(b.margin_override * 100)) / 10000)::bigint
        else b.reference_cents
      end as final_cents
    from base b
  )
  select jsonb_build_object(
    'total', (select count(*) from calc),
    'totals', (
      select jsonb_build_object(
        'cost_cents', coalesce(sum(cost_cents) filter (where ok), 0)::bigint,
        'final_cents', coalesce(sum(final_cents) filter (where ok), 0)::bigint,
        'included', count(*) filter (where not excluded),
        'excluded', count(*) filter (where excluded),
        'uncalculated', count(*) filter (where not excluded and not ok)
      )
      from (select *, (not excluded and sources > 0 and final_cents is not null) as ok from calc) c
    ),
    'lines', coalesce((
      select jsonb_agg(t order by t.created_at, t.id)
      from (
        select id, created_at, part_number, description, quantity, unit, reference_cents, cost_cents, unknown, sources,
               margin_override, excluded, final_cents
        from calc
        order by created_at, id
        offset greatest(p_offset, 0)
        limit least(greatest(p_limit, 1), 200)
      ) t
    ), '[]'::jsonb)
  )
$$;
revoke execute on function public.contract_billing_lines(uuid, integer, integer) from public, anon;
grant execute on function public.contract_billing_lines(uuid, integer, integer) to authenticated;

-- Revisión de un proceso a crédito: el valor final del contrato es la suma del valor final de cada entrega ya revisada
-- (precio ref. de la línea o, si se ajustó el margen en el reporte de cobro, costo × (1 + margen)), sin las líneas omitidas
-- ni las entregas anuladas. El costo es el de esas mismas líneas, con IVA.
create or replace function public.contract_billing_totals(p_contract_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with base as (
    select
      dl.id as dl_id,
      ci.reference_price_cents as ref,
      coalesce(round(sum(ss.quantity * (ss.unit_cost_cents * (100 + coalesce(pl.vat_rate, 15)) / 100 + ss.unit_freight_cents))), 0)::bigint as cost,
      count(ss.id) as sources,
      ba.margin_percent as margin_override,
      coalesce(ba.excluded, false) as excluded
    from public.deliveries d
    join public.delivery_lines dl on dl.delivery_id = d.id
    join public.contract_items ci on ci.id = dl.contract_item_id
    left join public.supply_sources ss on ss.contract_item_id = ci.id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
    left join public.billing_adjustments ba on ba.delivery_id = dl.delivery_id and ba.contract_item_id = ci.id
    where d.contract_id = p_contract_id and d.voided_at is null
    group by dl.id, ci.id, ba.margin_percent, ba.excluded
  ),
  calc as (
    select b.*,
      case
        when b.margin_override is not null and b.sources > 0
          then round(b.cost * (10000 + round(b.margin_override * 100)) / 10000)::bigint
        else b.ref
      end as final
    from base b
  ),
  flagged as (select *, (not excluded and sources > 0 and final is not null) as ok from calc)
  select jsonb_build_object(
    'cost_cents', coalesce(sum(cost) filter (where ok), 0)::bigint,
    'final_cents', coalesce(sum(final) filter (where ok), 0)::bigint,
    'included', count(*) filter (where not excluded),
    'excluded', count(*) filter (where excluded),
    'uncalculated', count(*) filter (where not excluded and not ok)
  )
  from flagged
$$;
revoke execute on function public.contract_billing_totals(uuid) from public, anon;
grant execute on function public.contract_billing_totals(uuid) to authenticated;

-- Consolidado de Revisión: una fila por entrega (sin las anuladas) con sus totales ya revisados. Mismas reglas que
-- contract_billing_totals (valor final = precio ref. o costo × (1 + margen ajustado); sin líneas omitidas), por entrega.
create or replace function public.contract_billing_deliveries(p_contract_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with base as (
    select
      d.id as delivery_id,
      dl.id as dl_id,
      ci.reference_price_cents as ref,
      coalesce(round(sum(ss.quantity * (ss.unit_cost_cents * (100 + coalesce(pl.vat_rate, 15)) / 100 + ss.unit_freight_cents))), 0)::bigint as cost,
      count(ss.id) as sources,
      ba.margin_percent as margin_override,
      coalesce(ba.excluded, false) as excluded
    from public.deliveries d
    join public.delivery_lines dl on dl.delivery_id = d.id
    join public.contract_items ci on ci.id = dl.contract_item_id
    left join public.supply_sources ss on ss.contract_item_id = ci.id
    left join public.stock_lots sl on sl.id = ss.lot_id
    left join public.purchase_lines pl on pl.id = coalesce(ss.purchase_line_id, sl.purchase_line_id)
    left join public.billing_adjustments ba on ba.delivery_id = dl.delivery_id and ba.contract_item_id = ci.id
    where d.contract_id = p_contract_id and d.voided_at is null
    group by d.id, dl.id, ci.id, ba.margin_percent, ba.excluded
  ),
  calc as (
    select b.*,
      case
        when b.margin_override is not null and b.sources > 0
          then round(b.cost * (10000 + round(b.margin_override * 100)) / 10000)::bigint
        else b.ref
      end as final
    from base b
  ),
  flagged as (select *, (not excluded and sources > 0 and final is not null) as ok from calc)
  select coalesce(jsonb_agg(x order by x.number), '[]'::jsonb)
  from (
    select
      d.id, d.number, d.delivered_on, cl.name as list_name,
      count(f.dl_id) as lines,
      count(f.dl_id) filter (where f.ok) as counted,
      count(f.dl_id) filter (where f.excluded) as excluded,
      count(f.dl_id) filter (where not f.excluded and not f.ok) as uncalculated,
      coalesce(sum(f.cost) filter (where f.ok), 0)::bigint as cost_cents,
      coalesce(sum(f.final) filter (where f.ok), 0)::bigint as final_cents
    from public.deliveries d
    join public.contract_lists cl on cl.id = d.list_id
    left join flagged f on f.delivery_id = d.id
    where d.contract_id = p_contract_id and d.voided_at is null
    group by d.id, cl.name
  ) x
$$;
revoke execute on function public.contract_billing_deliveries(uuid) from public, anon;
grant execute on function public.contract_billing_deliveries(uuid) to authenticated;
