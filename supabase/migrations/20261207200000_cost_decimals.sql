-- Costos con decimales. El costo por unidad se guardaba en centavos enteros y, al repartir un descuento entre las líneas, el redondeo
-- se acumulaba (pagado 506,72 y los ítems sumaban 506,81). Ahora el costo de lotes, asignaciones y el costo final con descuento guardan
-- 4 decimales de centavo (igual que el flete por unidad), y el descuento se reparte exacto sobre el total con IVA de cada línea.
-- El valor de la factura (purchase_lines.unit_cost_cents) sigue en centavos enteros: es lo que dice el documento.

-- La vista de abastecimiento lee el costo de las asignaciones, así que se recrea alrededor del cambio de tipo.
drop view if exists public.contract_item_supply;

alter table public.stock_lots alter column unit_cost_cents type numeric(18, 4);
alter table public.supply_sources alter column unit_cost_cents type numeric(18, 4);
alter table public.purchase_lines alter column net_unit_cost_cents type numeric(18, 4);

create view public.contract_item_supply with (security_invoker = true) as
select
  ci.id, ci.organization_id, ci.contract_id, ci.list_id,
  row_number() over (partition by ci.contract_id, ci.list_id order by ci.created_at, ci.id) as n,
  ci.part_number, ci.description, ci.quantity, ci.unit, ci.cpc, ci.created_at,
  coalesce(s.reserved, 0) as reserved,
  s.cost_cents,
  case
    when coalesce(d.delivered, 0) >= ci.quantity then 'delivered'
    when coalesce(s.reserved, 0) >= ci.quantity then 'in_stock'
    when coalesce(s.reserved, 0) > 0 then 'partial'
    when coalesce(s.purchased, 0) > 0 then 'purchased'
    when exists (select 1 from public.line_quotations q where q.contract_item_id = ci.id) then 'quoted'
    else 'pending'
  end as state,
  coalesce(d.delivered, 0) as delivered,
  coalesce(s.purchased, 0) as purchased
from public.contract_items ci
left join lateral (
  select
    sum(ss.quantity) filter (where ss.kind = 'bodega') as reserved,
    sum(ss.quantity) filter (where ss.kind = 'compra') as purchased,
    case when count(*) filter (where ss.unit_cost_cents is null) = 0
      then round(sum(ss.quantity * ss.unit_cost_cents) / sum(ss.quantity)) end as cost_cents
  from public.supply_sources ss
  where ss.contract_item_id = ci.id
) s on true
left join lateral (
  select sum(dl.quantity) as delivered from public.delivery_lines dl where dl.contract_item_id = ci.id
) d on true;

-- Descuento exacto: el costo final por unidad (sin IVA) de cada línea es lo que le toca del total con IVA tras el descuento, dividido
-- entre sus unidades y el IVA. Sin redondear a centavos, la suma de los ítems cuadra con lo pagado.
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
begin
  select coalesce(sum(amount_cents), 0) into v_discount
  from public.purchase_payments where purchase_id = p_purchase_id and kind = 'discount';
  select coalesce(payable_cents, 0) into v_total from public.purchase_totals where purchase_id = p_purchase_id;
  if v_discount > 0 and v_total > 0 then v_factor := least(1, v_discount::numeric / v_total); end if;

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

create or replace function public.purchase_line_net_cost()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_net numeric;
begin
  if new.purchase_line_id is not null then
    select net_unit_cost_cents into v_net from public.purchase_lines where id = new.purchase_line_id;
    if v_net is not null then new.unit_cost_cents := v_net; end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.purchase_line_net_cost() from public, anon, authenticated;

-- Recalcula las facturas que ya tienen descuento con el reparto exacto.
do $$
declare
  v_id uuid;
begin
  for v_id in select distinct purchase_id from public.purchase_payments where kind = 'discount' loop
    perform public.purchase_discount_sync(v_id);
  end loop;
end;
$$;
