-- Servicios: no necesitan «Crear». Una línea marcada como servicio, sin item, se registra sola con su nombre al completar la factura
-- (y reutiliza el servicio con ese mismo nombre si ya existe).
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
    -- Un producto sin emparejar debe marcarse «Crear»; un servicio solo necesita su nombre.
    if (not v_line.create_item and not v_line.is_service) or v_name is null then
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

    -- Un servicio con el mismo nombre ya registrado se reutiliza: así se ve cuánto se usó de cada servicio y de qué proveedor.
    if v_item is null and v_line.is_service then
      select i.id into v_item from public.items i
      where i.organization_id = v_purchase.organization_id and i.is_service and i.is_active and lower(trim(i.name)) = lower(trim(v_name))
      order by i.created_at limit 1;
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

revoke execute on function public.purchase_complete(uuid) from public, anon;
grant execute on function public.purchase_complete(uuid) to authenticated;
