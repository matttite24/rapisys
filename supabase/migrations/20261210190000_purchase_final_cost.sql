-- Costo final de cada producto de una factura, en un solo cálculo, siempre sobre valores CON IVA:
--   costo final por unidad = (precio con IVA + transporte por unidad con IVA) × (1 − % de descuento)
-- Ej.: precio 100 + IVA 15 % = 115; transporte 11,50; descuento 10 %  →  (115 + 11,50) × 0,90 = 113,85.
-- Se guarda en dos partes: net_unit_cost_cents (precio con descuento expresado SIN IVA, porque así lo leen los lotes y la utilidad:
-- 115 × 0,90 / 1,15 = 90 → con IVA 103,50) y unit_freight_cents (transporte con IVA y con descuento: 10,35). 103,50 + 10,35 = 113,85.
--
-- Antes había dos funciones separadas: purchase_allocate_freight repartía el transporte y purchase_discount_sync aplicaba el
-- descuento solo al costo base. El factor de descuento se calcula sobre el total a pagar (que incluye el transporte), pero el
-- transporte repartido no se descontaba: con transporte y descuento, la suma de los costos finales quedaba por encima de lo
-- pagado. Además, cambiar el transporte aparte después de registrar un descuento no recalculaba el costo con descuento.
--
-- Ahora ambas funciones hacen lo mismo (purchase_cost_sync), así que cualquier cambio (guardar la factura, completarla,
-- cambiar el transporte aparte, registrar o quitar un descuento) deja todo cuadrado:
--   suma de (cantidad × costo final) de los productos = lo pagado por la factura (con transporte, menos el descuento).
-- El transporte se reparte entre las líneas de producto en proporción a su subtotal (una línea de 900 lleva 9 veces lo que
-- una de 100) y se guarda por unidad.
create or replace function public.purchase_cost_sync(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_discount bigint;
  v_total bigint;
  v_factor numeric := 0;
  v_freight numeric;
  v_base numeric;
begin
  select * into v_purchase from public.purchases where id = p_purchase_id;
  if v_purchase.id is null then
    return;
  end if;

  -- Descuento al pagar: qué parte del total a pagar (factura + transporte aparte) se descontó.
  select coalesce(sum(amount_cents), 0) into v_discount
  from public.purchase_payments where purchase_id = p_purchase_id and kind = 'discount';
  select coalesce(payable_cents, 0) into v_total from public.purchase_totals where purchase_id = p_purchase_id;
  if v_discount > 0 and v_total > 0 then v_factor := least(1, v_discount::numeric / v_total); end if;

  -- Costo base con descuento (sin IVA, con decimales): lo que le toca a la línea del total con IVA tras el descuento.
  if v_factor <= 0 then
    update public.purchase_lines set net_unit_cost_cents = null where purchase_id = p_purchase_id and not is_freight;
  else
    update public.purchase_lines pl
    set net_unit_cost_cents = round(
      (x.subtotal + round(x.subtotal * round(pl.vat_rate * 100) / 10000)) * (1 - v_factor)
      / (pl.quantity * (1 + pl.vat_rate / 100)), 4)
    from (
      select id, coalesce(line_total_cents, round(quantity * unit_cost_cents)) as subtotal
      from public.purchase_lines where purchase_id = p_purchase_id
    ) x
    where pl.id = x.id and pl.purchase_id = p_purchase_id and not pl.is_freight and pl.quantity > 0;
  end if;

  -- Transporte con IVA: las líneas de transporte de la factura más el transporte aparte, con el mismo descuento.
  select coalesce(sum(coalesce(line_total_cents, round(quantity * unit_cost_cents)) * (100 + vat_rate) / 100), 0)
  into v_freight
  from public.purchase_lines where purchase_id = p_purchase_id and is_freight;
  v_freight := (v_freight + v_purchase.freight_cents * (100 + v_purchase.freight_vat_rate) / 100) * (1 - v_factor);

  select coalesce(sum(coalesce(line_total_cents, round(quantity * unit_cost_cents))), 0)
  into v_base
  from public.purchase_lines where purchase_id = p_purchase_id and not is_freight;

  update public.purchase_lines
  set unit_freight_cents = case
    when is_freight or v_base <= 0 or quantity <= 0 then 0
    else round(v_freight * (coalesce(line_total_cents, round(quantity * unit_cost_cents)) / v_base) / quantity, 4)
  end
  where purchase_id = p_purchase_id;

  -- Lo que ya salió de las líneas: lotes de bodega y tramos asignados (por llegar o sacados de un lote).
  update public.stock_lots sl
  set unit_cost_cents = coalesce(pl.net_unit_cost_cents, pl.unit_cost_cents),
      unit_freight_cents = pl.unit_freight_cents
  from public.purchase_lines pl
  where sl.purchase_line_id = pl.id and pl.purchase_id = p_purchase_id and not pl.is_freight;

  update public.supply_sources ss
  set unit_cost_cents = coalesce(pl.net_unit_cost_cents, pl.unit_cost_cents),
      unit_freight_cents = pl.unit_freight_cents
  from public.purchase_lines pl
  where ss.purchase_line_id = pl.id and pl.purchase_id = p_purchase_id and not pl.is_freight;

  update public.supply_sources ss
  set unit_cost_cents = sl.unit_cost_cents,
      unit_freight_cents = sl.unit_freight_cents
  from public.stock_lots sl
  join public.purchase_lines pl on pl.id = sl.purchase_line_id
  where ss.lot_id = sl.id and pl.purchase_id = p_purchase_id and not pl.is_freight;
end;
$$;
revoke execute on function public.purchase_cost_sync(uuid) from public, anon, authenticated;

-- Quienes ya llaman a estas dos (guardar, completar, cambiar transporte, el disparador de descuentos) recalculan todo.
create or replace function public.purchase_allocate_freight(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.purchase_cost_sync(p_purchase_id);
end;
$$;
revoke execute on function public.purchase_allocate_freight(uuid) from public, anon, authenticated;

create or replace function public.purchase_discount_sync(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.purchase_cost_sync(p_purchase_id);
end;
$$;
revoke execute on function public.purchase_discount_sync(uuid) from public, anon, authenticated;

-- Recalcula las facturas que tienen transporte o descuento.
do $$
declare
  v_id uuid;
begin
  for v_id in
    select p.id from public.purchases p
    where p.freight_cents > 0
       or exists (select 1 from public.purchase_lines pl where pl.purchase_id = p.id and pl.is_freight)
       or exists (select 1 from public.purchase_payments pp where pp.purchase_id = p.id and pp.kind = 'discount')
  loop
    perform public.purchase_cost_sync(v_id);
  end loop;
end;
$$;
