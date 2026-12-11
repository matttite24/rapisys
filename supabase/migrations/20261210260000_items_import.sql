-- Importación de items a la bodega (Bodega → Importar).
--
-- items_import_match: por cada fila del archivo, el item de la bodega que ya la tiene, si lo hay, y por qué se reconoció:
--   mismo SKU > mismo código interno > mismo código de barras > mismo n.º de parte > mismo nombre.
--   El código interno también se busca entre los números de parte: la importación anterior lo guardaba como n.º de parte 1.
--
-- import_items: guarda las filas elegidas, cada una por su cuenta (una fila con problema no frena a las demás) y devuelve el
--   resultado de cada una. Modos: create = item nuevo; fill = completa lo que el item tiene vacío; replace = pone los datos del
--   archivo (lo que la fila no trae no se borra). La categoría se busca por nombre y se crea si no existe.
--
-- Las dos funciones corren con los permisos de quien llama (security invoker): RLS limita a su organización, y solo admin y
-- operador pueden escribir.

create or replace function public.items_import_match(p_org uuid, p_rows jsonb)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with r as (
    select (x ->> 'i')::int as i,
           nullif(lower(trim(x ->> 'sku')), '') as sku,
           nullif(lower(trim(x ->> 'internal_code')), '') as code,
           nullif(trim(x ->> 'barcode'), '') as barcode,
           array(select lower(trim(p)) from jsonb_array_elements_text(coalesce(x -> 'parts', '[]'::jsonb)) p where trim(p) <> '') as parts,
           nullif(lower(trim(x ->> 'name')), '') as name
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x
  )
  select coalesce(jsonb_agg(jsonb_build_object('i', r.i, 'id', m.id, 'name', m.name, 'sku', m.sku, 'by', m.by) order by r.i), '[]'::jsonb)
  from r
  cross join lateral (
    select it.id, it.name, it.sku, c.by
    from public.items it
    cross join lateral (
      select case
        when r.sku is not null and lower(it.sku) = r.sku then 1
        when r.code is not null and (lower(it.internal_code) = r.code or r.code = any (array(select lower(p) from unnest(it.part_numbers) p))) then 2
        when r.barcode is not null and it.barcode = r.barcode then 3
        when cardinality(r.parts) > 0 and exists (select 1 from unnest(it.part_numbers) p where lower(p) = any (r.parts)) then 4
        when r.name is not null and lower(trim(it.name)) = r.name then 5
      end as rank
    ) k
    cross join lateral (
      select (array['sku', 'internal_code', 'barcode', 'part', 'name'])[k.rank] as by
    ) c
    where it.organization_id = p_org and k.rank is not null
    order by k.rank, it.created_at
    limit 1
  ) m
$$;
revoke execute on function public.items_import_match(uuid, jsonb) from public, anon;
grant execute on function public.items_import_match(uuid, jsonb) to authenticated;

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
    -- Números de parte de la fila: sin vacíos ni repetidos (sin distinguir mayúsculas), en el orden del archivo.
    v_parts := array(
      select q.p from (
        select trim(e.p) as p, e.n, row_number() over (partition by lower(trim(e.p)) order by e.n) as k
        from jsonb_array_elements_text(coalesce(x -> 'part_numbers', '[]'::jsonb)) with ordinality as e(p, n)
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
        v_out := v_out || jsonb_build_object('i', x -> 'i', 'status', 'created', 'id', v_id);

      elsif v_mode in ('fill', 'replace') then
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
        else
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
        v_out := v_out || jsonb_build_object('i', x -> 'i', 'status', 'updated', 'id', v_cur.id);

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
