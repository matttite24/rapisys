-- Servicios: líneas de factura que no son mercadería (torno, reparaciones, tapizado…). No cargan el inventario de productos: al
-- completar la factura quedan disponibles en Bodega · Servicios (con su proveedor y costo), se agotan al asignarlos a una línea de una
-- lista y la factura sigue cuadrando con el pago. Un servicio es un item marcado como tal; la línea de la factura lo indica.
alter table public.items add column if not exists is_service boolean not null default false;
alter table public.purchase_lines add column if not exists is_service boolean not null default false;

-- Los productos de la bodega no incluyen servicios: la vista expone la marca para filtrar (una columna nueva va al final).
create or replace view public.items_with_stock with (security_invoker = true) as
select
  i.id, i.organization_id, i.sku, i.name, i.tdr_name, i.internal_code, i.barcode, i.line, i.category_id,
  i.part_numbers, i.margin_percent, i.is_active,
  coalesce(s.on_hand, 0) as on_hand,
  i.is_service
from public.items i
left join public.item_stock s on s.item_id = i.id;

-- Borrador: cada línea puede marcarse como servicio (p_lines: "is_service").
create or replace function public.purchase_save_draft(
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
  v_service boolean;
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
    v_service := not v_freight and coalesce((v_elem ->> 'is_service')::boolean, false);
    v_item := case when v_freight then null else (v_elem ->> 'item_id')::uuid end;
    v_qty := (v_elem ->> 'quantity')::numeric;
    v_cost := (v_elem ->> 'unit_cost_cents')::bigint;
    if v_qty is null or v_qty <= 0 or v_cost is null or v_cost < 0 then
      raise exception 'bad_quantity' using errcode = '22023';
    end if;
    if v_item is not null
       and not exists (select 1 from public.items where id = v_item and organization_id = v_contract.organization_id and is_service = v_service) then
      raise exception 'bad_item' using errcode = '22023';
    end if;
    insert into public.purchase_lines
      (organization_id, purchase_id, item_id, quantity, unit_cost_cents, line_total_cents, vat_rate, xml_code, xml_description, position,
       create_item, new_part_number, new_name, verified, is_freight, is_service, received_qty)
    values
      (v_contract.organization_id, v_id, v_item, v_qty, v_cost, (v_elem ->> 'line_total_cents')::bigint,
       coalesce((v_elem ->> 'vat_rate')::numeric, 15), v_elem ->> 'xml_code', v_elem ->> 'xml_description', v_pos,
       not v_freight and coalesce((v_elem ->> 'create_item')::boolean, false) and v_item is null,
       case when v_freight then null else nullif(trim(v_elem ->> 'new_part_number'), '') end,
       case when v_freight then null else nullif(trim(v_elem ->> 'new_name'), '') end,
       not v_freight and coalesce((v_elem ->> 'verified')::boolean, false),
       v_freight, v_service, case when v_freight then v_qty else 0 end);
  end loop;

  perform public.purchase_allocate_freight(v_id);
  return v_id;
end;
$$;

-- Completar: los servicios crean items de tipo servicio y quedan disponibles en la bodega de servicios.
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
  v_service_line record;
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
               or exists (select 1 from unnest(i.part_numbers) x where upper(x) = upper(v_line.new_part_number)))
          and i.is_service = v_line.is_service;
        if cardinality(v_matches) = 1 then
          v_item := v_matches[1];
        end if;
      end if;
    end if;

    if v_item is null then
      insert into public.items (organization_id, name, description, part_numbers, is_service)
      values (v_purchase.organization_id, v_name, nullif(trim(v_line.xml_description), ''),
              case when v_line.new_part_number is null then '{}' else array[v_line.new_part_number] end, v_line.is_service)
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

  -- Los servicios no se esperan ni se cuentan como mercadería: quedan disponibles en Servicios de la bodega al completar la factura.
  for v_service_line in
    select id, quantity from public.purchase_lines where purchase_id = p_purchase_id and is_service order by position
  loop
    perform public.purchase_receive(v_service_line.id, v_service_line.quantity);
  end loop;
end;
$$;

revoke execute on function public.purchase_save_draft(uuid, uuid, uuid, text, date, text, jsonb, jsonb, bigint, numeric) from public, anon;
grant execute on function public.purchase_save_draft(uuid, uuid, uuid, text, date, text, jsonb, jsonb, bigint, numeric) to authenticated;
revoke execute on function public.purchase_complete(uuid) from public, anon;
grant execute on function public.purchase_complete(uuid) to authenticated;
