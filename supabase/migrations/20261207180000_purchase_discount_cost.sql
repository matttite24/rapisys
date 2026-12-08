-- Costo final con descuento. Cuando una factura tiene un descuento al pagar, cada producto queda con un costo final (el de la factura
-- menos el descuento, repartido en proporción al valor de cada línea). Ese costo se guarda en la línea (net_unit_cost_cents) y se
-- escribe en los lotes de la bodega y en lo asignado a las líneas del proceso, así todo lo que ya lee esos costos (abastecimiento,
-- costos y utilidad) trabaja con el valor final sin recalcular. El valor de la factura (unit_cost_cents) no cambia nunca.
alter table public.purchase_lines
  add column if not exists net_unit_cost_cents bigint check (net_unit_cost_cents is null or net_unit_cost_cents >= 0);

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

  update public.purchase_lines
  set net_unit_cost_cents = case when v_factor > 0 then round(unit_cost_cents * (1 - v_factor))::bigint end
  where purchase_id = p_purchase_id and not is_freight;

  -- Lotes de la bodega de esta factura.
  update public.stock_lots sl
  set unit_cost_cents = coalesce(pl.net_unit_cost_cents, pl.unit_cost_cents)
  from public.purchase_lines pl
  where sl.purchase_line_id = pl.id and pl.purchase_id = p_purchase_id and not pl.is_freight;

  -- Lo asignado a líneas del proceso: lo que aún viene por llegar (de la línea de factura) y lo que ya salió de un lote.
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

create or replace function public.purchase_discount_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('INSERT', 'UPDATE') and new.kind = 'discount' then perform public.purchase_discount_sync(new.purchase_id); end if;
  if tg_op in ('UPDATE', 'DELETE') and old.kind = 'discount' and (tg_op = 'DELETE' or new.purchase_id is distinct from old.purchase_id or new.kind <> 'discount') then
    perform public.purchase_discount_sync(old.purchase_id);
  end if;
  return null;
end;
$$;
revoke execute on function public.purchase_discount_changed() from public, anon, authenticated;

drop trigger if exists purchase_payments_discount on public.purchase_payments;
create trigger purchase_payments_discount
  after insert or update or delete on public.purchase_payments
  for each row execute function public.purchase_discount_changed();

-- Lotes y asignaciones nuevos de una línea con descuento nacen con el costo final (recibir, asignar o reservar después del descuento).
create or replace function public.purchase_line_net_cost()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_net bigint;
begin
  if new.purchase_line_id is not null then
    select net_unit_cost_cents into v_net from public.purchase_lines where id = new.purchase_line_id;
    if v_net is not null then new.unit_cost_cents := v_net; end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.purchase_line_net_cost() from public, anon, authenticated;

drop trigger if exists stock_lots_net_cost on public.stock_lots;
create trigger stock_lots_net_cost before insert on public.stock_lots
  for each row execute function public.purchase_line_net_cost();
drop trigger if exists supply_sources_net_cost on public.supply_sources;
create trigger supply_sources_net_cost before insert on public.supply_sources
  for each row execute function public.purchase_line_net_cost();
