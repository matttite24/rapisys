-- Corregir el costo unitario (sin IVA) de un lote que no viene de una factura (importación o entrada manual). El costo nuevo pasa también
-- a lo ya asignado desde ese lote, que había copiado el anterior. Los lotes de factura no se tocan: su costo sale de la factura.
create or replace function public.stock_set_cost(p_lot_id uuid, p_unit_cost_cents bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lot public.stock_lots;
begin
  select * into v_lot from public.stock_lots where id = p_lot_id for update;
  if v_lot.id is null or not public.has_role(v_lot.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_lot.purchase_line_id is not null then
    raise exception 'invoice_lot' using errcode = 'P0001';
  end if;
  if p_unit_cost_cents is null or p_unit_cost_cents < 0 or p_unit_cost_cents > 10000000000 then
    raise exception 'bad_cost' using errcode = '22023';
  end if;

  update public.stock_lots set unit_cost_cents = p_unit_cost_cents where id = p_lot_id;
  update public.supply_sources set unit_cost_cents = p_unit_cost_cents where lot_id = p_lot_id;
end;
$$;
revoke execute on function public.stock_set_cost(uuid, bigint) from public, anon;
grant execute on function public.stock_set_cost(uuid, bigint) to authenticated;
