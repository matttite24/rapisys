-- Costo final con descuento, sin que los centavos se desvíen. El costo por unidad se guarda en centavos sin IVA; redondearlo línea
-- por línea acumulaba diferencias contra lo realmente pagado (p. ej. pagado 506,72 y los ítems sumaban 506,81). Ahora el descuento se
-- calcula sobre el total CON IVA de cada línea de la factura y el redondeo se reparte arrastrando lo que sobró o faltó a la línea
-- siguiente, de modo que la suma de los ítems siga al valor pagado con descuento (unos pocos centavos como máximo).
create or replace function public.purchase_discount_sync(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_discount bigint;
  v_total bigint;
  v_factor numeric := 0;
  v_line record;
  v_rate numeric;
  v_with numeric;       -- total con IVA de la línea en la factura
  v_target numeric;     -- lo que esa línea debería costar con IVA tras el descuento, más lo arrastrado
  v_carry numeric := 0; -- lo que falta (+) o sobra (-) de las líneas anteriores
  v_best bigint;
  v_cand bigint;
  v_got numeric;
  v_err numeric;
  v_best_err numeric;
  v_unit_target numeric;
begin
  select coalesce(sum(amount_cents), 0) into v_discount
  from public.purchase_payments where purchase_id = p_purchase_id and kind = 'discount';
  select coalesce(payable_cents, 0) into v_total from public.purchase_totals where purchase_id = p_purchase_id;
  if v_discount > 0 and v_total > 0 then v_factor := least(1, v_discount::numeric / v_total); end if;

  if v_factor <= 0 then
    update public.purchase_lines set net_unit_cost_cents = null where purchase_id = p_purchase_id and not is_freight;
  else
    for v_line in
      select id, quantity, unit_cost_cents, vat_rate,
             coalesce(line_total_cents, round(quantity * unit_cost_cents)) as subtotal
      from public.purchase_lines
      where purchase_id = p_purchase_id and not is_freight
      -- Primero las de más unidades (su redondeo es más grueso) y al final las de pocas, que absorben lo que sobre.
      order by quantity desc, position, id
    loop
      v_rate := 1 + v_line.vat_rate / 100;
      v_with := v_line.subtotal + round(v_line.subtotal * round(v_line.vat_rate * 100) / 10000);
      v_target := v_with * (1 - v_factor) + v_carry;
      if v_line.quantity > 0 then
        v_unit_target := v_target / v_line.quantity;
        -- Costo por unidad sin IVA cuyo total con IVA queda más cerca de lo que le toca a la línea.
        v_best := null;
        for v_cand in
          select g from generate_series(
            greatest(0, floor(v_unit_target / v_rate)::bigint - 2),
            greatest(0, floor(v_unit_target / v_rate)::bigint + 2)
          ) g
        loop
          v_got := v_line.quantity * round(v_cand * v_rate);
          v_err := abs(v_got - v_target);
          if v_best is null or v_err < v_best_err then v_best := v_cand; v_best_err := v_err; end if;
        end loop;
        update public.purchase_lines set net_unit_cost_cents = v_best where id = v_line.id;
        -- Lo que quedó sin cubrir (o de más) pasa a la línea siguiente.
        v_carry := v_target - v_line.quantity * round(v_best * v_rate);
      end if;
    end loop;
  end if;

  update public.stock_lots sl
  set unit_cost_cents = coalesce(pl.net_unit_cost_cents, pl.unit_cost_cents)
  from public.purchase_lines pl
  where sl.purchase_line_id = pl.id and pl.purchase_id = p_purchase_id and not pl.is_freight;

  update public.supply_sources ss
  set unit_cost_cents = coalesce(pl.net_unit_cost_cents, pl.unit_cost_cents)
  from public.purchase_lines pl
  where ss.purchase_line_id = pl.id and pl.purchase_id = p_purchase_id and not pl.is_freight;
  update public.supply_sources ss
  set unit_cost_cents = sl.unit_cost_cents
  from public.stock_lots sl
  join public.purchase_lines pl on pl.id = sl.purchase_line_id
  where ss.lot_id = sl.id and pl.purchase_id = p_purchase_id and not pl.is_freight;
end;
$$;
revoke execute on function public.purchase_discount_sync(uuid) from public, anon, authenticated;

-- Las facturas que ya tienen un descuento se recalculan con el reparto nuevo.
do $$
declare
  v_id uuid;
begin
  for v_id in select distinct purchase_id from public.purchase_payments where kind = 'discount' loop
    perform public.purchase_discount_sync(v_id);
  end loop;
end;
$$;
