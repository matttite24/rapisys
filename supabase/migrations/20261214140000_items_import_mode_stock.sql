-- Importación de items: modo 'stock' para un item que ya existe = no cambia sus datos y solo agrega un lote con la cantidad y el costo.
--  fill / replace siguen actualizando los datos; los tres, con cantidad, agregan el lote (la pantalla manda stock_add_existing = true).
--  El lote lleva en la nota el archivo; si el item ya tiene un lote con esa nota, no se vuelve a agregar.

create or replace function public.import_items(p_org uuid, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  x jsonb;
  v_out jsonb := '[]'::jsonb;
  v_id uuid;
  v_cat uuid;
  v_cat_name text;
  v_mode text;
  v_parts text[];
  v_cur public.items%rowtype;
  t text;
  v_qty numeric;
  v_cost bigint;
  v_warn text;
  v_note text;
  v_add boolean;
begin
  if not public.has_role(p_org, array['admin', 'operator']::public.org_role[]) then
    raise exception 'No tienes permiso para importar items' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'Envía hasta 500 filas por vez' using errcode = '22023';
  end if;

  for x in select * from jsonb_array_elements(p_rows) loop
    v_mode := coalesce(x ->> 'mode', 'create');
    v_id := null;
    v_cat := null;
    v_warn := null;
    v_add := coalesce((x ->> 'stock_add_existing')::boolean, false);
    v_note := left(coalesce(nullif(trim(x ->> 'stock_note'), ''), 'Inventario inicial (importación)'), 300);
    v_qty := nullif(x ->> 'stock_qty', '')::numeric;
    v_cost := round(nullif(x ->> 'stock_cost_cents', '')::numeric)::bigint;
    -- Números de parte de la fila: sin vacíos ni repetidos (sin distinguir mayúsculas), en el orden del archivo.
    v_parts := array(
      select q.p from (
        select trim(e.p) as p, e.n, row_number() over (partition by lower(trim(e.p)) order by e.n) as k
        from jsonb_array_elements_text(case when jsonb_typeof(x -> 'part_numbers') = 'array' then x -> 'part_numbers' else '[]'::jsonb end) with ordinality as e(p, n)
        where trim(e.p) <> ''
      ) q
      where q.k = 1
      order by q.n
    );
    begin
      v_cat_name := nullif(trim(x ->> 'category'), '');
      if v_cat_name is not null then
        insert into public.item_categories as ic (organization_id, name) values (p_org, v_cat_name)
        on conflict (organization_id, lower(name)) do update set name = ic.name
        returning ic.id into v_cat;
      end if;

      if v_mode = 'create' then
        if nullif(trim(x ->> 'name'), '') is null then
          raise exception 'Falta el nombre' using errcode = '23514';
        end if;
        insert into public.items (
          organization_id, name, tdr_name, sku, internal_code, barcode, part_numbers, description, unit, line, category_id,
          retail_price_cents, margin_percent
        ) values (
          p_org, trim(x ->> 'name'), nullif(trim(x ->> 'tdr_name'), ''), nullif(trim(x ->> 'sku'), ''), nullif(trim(x ->> 'internal_code'), ''),
          nullif(trim(x ->> 'barcode'), ''), coalesce(v_parts[1:3], '{}'), nullif(trim(x ->> 'description'), ''), nullif(trim(x ->> 'unit'), ''),
          nullif(trim(x ->> 'line'), ''), v_cat, nullif(x ->> 'retail_price_cents', '')::bigint,
          coalesce(nullif(x ->> 'margin_percent', '')::numeric, 40)
        )
        returning id into v_id;
        if v_qty is not null and v_qty > 0 then
          perform public.stock_add(v_id, null, v_cost, v_qty, v_note);
        end if;
        v_out := v_out || jsonb_build_object('i', x -> 'i', 'status', 'created', 'id', v_id);

      elsif v_mode in ('fill', 'replace', 'stock') then
        select * into v_cur from public.items where id = nullif(x ->> 'id', '')::uuid and organization_id = p_org for update;
        if not found then
          raise exception 'El item que coincidía ya no está en la bodega' using errcode = 'P0002';
        end if;
        if v_mode = 'fill' then
          -- Completar: solo lo que el item tiene vacío. El nombre y el margen no se tocan (siempre tienen valor).
          update public.items set
            tdr_name = coalesce(tdr_name, nullif(trim(x ->> 'tdr_name'), '')),
            sku = coalesce(sku, nullif(trim(x ->> 'sku'), '')),
            internal_code = coalesce(internal_code, nullif(trim(x ->> 'internal_code'), '')),
            barcode = coalesce(barcode, nullif(trim(x ->> 'barcode'), '')),
            part_numbers = case when cardinality(part_numbers) = 0 then coalesce(v_parts[1:3], '{}') else part_numbers end,
            description = coalesce(description, nullif(trim(x ->> 'description'), '')),
            unit = coalesce(unit, nullif(trim(x ->> 'unit'), '')),
            line = coalesce(line, nullif(trim(x ->> 'line'), '')),
            category_id = coalesce(category_id, v_cat),
            retail_price_cents = coalesce(retail_price_cents, nullif(x ->> 'retail_price_cents', '')::bigint),
            updated_at = now()
          where id = v_cur.id;
        elsif v_mode = 'replace' then
          -- Reemplazar: lo que trae la fila pisa lo del item; lo que no trae queda como estaba.
          update public.items set
            name = coalesce(nullif(trim(x ->> 'name'), ''), name),
            tdr_name = coalesce(nullif(trim(x ->> 'tdr_name'), ''), tdr_name),
            sku = coalesce(nullif(trim(x ->> 'sku'), ''), sku),
            internal_code = coalesce(nullif(trim(x ->> 'internal_code'), ''), internal_code),
            barcode = coalesce(nullif(trim(x ->> 'barcode'), ''), barcode),
            part_numbers = case when cardinality(v_parts) > 0 then v_parts[1:3] else part_numbers end,
            description = coalesce(nullif(trim(x ->> 'description'), ''), description),
            unit = coalesce(nullif(trim(x ->> 'unit'), ''), unit),
            line = coalesce(nullif(trim(x ->> 'line'), ''), line),
            category_id = coalesce(v_cat, category_id),
            retail_price_cents = coalesce(nullif(x ->> 'retail_price_cents', '')::bigint, retail_price_cents),
            margin_percent = coalesce(nullif(x ->> 'margin_percent', '')::numeric, margin_percent),
            updated_at = now()
          where id = v_cur.id;
        end if;
        -- Inventario: un item sin lotes recibe su lote inicial. Si ya tiene lotes, la cantidad solo se suma cuando la importación lo pide
        -- (stock_add_existing) y como un lote aparte; el lote lleva el nombre del archivo en la nota, y si ya hay uno con esa misma nota
        -- no se vuelve a sumar, para que repetir el mismo archivo no duplique las existencias.
        if v_qty is not null and v_qty > 0 then
          if not exists (select 1 from public.stock_lots where item_id = v_cur.id) then
            perform public.stock_add(v_cur.id, null, v_cost, v_qty, v_note);
          elsif not v_add then
            v_warn := 'El item ya tenía inventario: no se sumó la cantidad.';
          elsif exists (select 1 from public.stock_lots where item_id = v_cur.id and note = v_note) then
            v_warn := 'Este archivo ya había cargado inventario a este item: no se sumó de nuevo.';
          else
            perform public.stock_add(v_cur.id, null, v_cost, v_qty, v_note);
          end if;
        end if;
        v_out := v_out || jsonb_build_object('i', x -> 'i', 'status', 'updated', 'id', v_cur.id)
          || case when v_warn is not null then jsonb_build_object('warning', v_warn) else '{}'::jsonb end;

      else
        raise exception 'Acción desconocida: %', v_mode using errcode = '22023';
      end if;

    exception
      when unique_violation then
        v_out := v_out || jsonb_build_object('i', x -> 'i', 'status', 'error', 'error', 'Ya hay otro item con ese SKU.');
      when check_violation then
        get stacked diagnostics t = message_text;
        v_out := v_out || jsonb_build_object('i', x -> 'i', 'status', 'error',
          'error', case when t ilike '%name%' or t ilike '%nombre%' then 'Falta el nombre.' else 'Un dato no cumple el formato (largo o valor).' end);
      when insufficient_privilege then
        v_out := v_out || jsonb_build_object('i', x -> 'i', 'status', 'error', 'error', 'Sin permiso para guardar este item.');
      when others then
        get stacked diagnostics t = message_text;
        v_out := v_out || jsonb_build_object('i', x -> 'i', 'status', 'error', 'error', left(t, 200));
    end;
  end loop;
  return v_out;
end
$$;
revoke execute on function public.import_items(uuid, jsonb) from public, anon;
grant execute on function public.import_items(uuid, jsonb) to authenticated;
