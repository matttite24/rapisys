-- Anular la recepción de una factura (por ejemplo, se subió y se recibió por error): la mercadería que entró a la bodega se da de
-- baja, lo reservado para líneas del proceso se libera (y vuelve a quedar asignado «por recibir» a la factura) y, si se pide,
-- la factura se elimina. El historial de la bodega se conserva: los lotes quedan en 0 con sus movimientos, desvinculados de la factura.
create or replace function public.purchase_void_receipt(p_purchase_id uuid, p_delete boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_status public.contract_status;
  v_lots uuid[];
  v_lot public.stock_lots;
  v_src public.supply_sources;
  v_free numeric;
begin
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if v_purchase.id is null or not public.has_role(v_purchase.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select status into v_status from public.contracts where id = v_purchase.contract_id;
  if v_status <> 'in_progress' then
    raise exception 'not_in_progress' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.purchase_lines where purchase_id = p_purchase_id and received_qty > 0 and not is_freight) then
    raise exception 'nothing_received' using errcode = 'P0001';
  end if;
  -- Un pago real no se borra en silencio: se elimina primero desde Pagos.
  if p_delete and exists (select 1 from public.purchase_payments where purchase_id = p_purchase_id and kind = 'payment') then
    raise exception 'has_payments' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(sl.id), '{}') into v_lots
  from public.stock_lots sl
  join public.purchase_lines pl on pl.id = sl.purchase_line_id
  where pl.purchase_id = p_purchase_id;

  -- Lo que ya se entregó no se puede deshacer: tras liberar lo de esta factura, cada línea debe seguir cubriendo lo entregado.
  if exists (
    select 1
    from (
      select ss.contract_item_id,
             sum(ss.quantity) as total,
             sum(ss.quantity) filter (where ss.lot_id = any (v_lots)) as mine
      from public.supply_sources ss
      where ss.contract_item_id in (select contract_item_id from public.supply_sources where lot_id = any (v_lots))
      group by ss.contract_item_id
    ) x
    where x.total - x.mine < coalesce((select sum(dl.quantity) from public.delivery_lines dl where dl.contract_item_id = x.contract_item_id), 0)
  ) then
    raise exception 'already_delivered' using errcode = 'P0001';
  end if;

  -- Libera las reservas (vuelven a ser «por recibir» de esta factura).
  for v_src in select * from public.supply_sources where lot_id = any (v_lots) for update loop
    update public.stock_lots set remaining_qty = remaining_qty + v_src.quantity where id = v_src.lot_id;
    insert into public.stock_movements (organization_id, lot_id, item_id, quantity, kind, contract_item_id, note)
    values (v_src.organization_id, v_src.lot_id, v_src.item_id, v_src.quantity, 'liberacion', v_src.contract_item_id,
            'Recepción anulada: factura ' || v_purchase.number);
    insert into public.supply_sources
      (organization_id, contract_item_id, item_id, purchase_line_id, quantity, unit_cost_cents, supplier_id, kind)
    values
      (v_src.organization_id, v_src.contract_item_id, v_src.item_id, v_src.purchase_line_id, v_src.quantity,
       v_src.unit_cost_cents, v_src.supplier_id, 'compra');
    delete from public.supply_sources where id = v_src.id;
  end loop;

  -- Da de baja lo que quedó libre en cada lote y lo desvincula de la factura (los lotes y sus movimientos quedan como historial).
  for v_lot in select * from public.stock_lots where id = any (v_lots) for update loop
    v_free := v_lot.remaining_qty;
    if v_free > 0 then
      insert into public.stock_movements (organization_id, lot_id, item_id, quantity, kind, note)
      values (v_lot.organization_id, v_lot.id, v_lot.item_id, -v_free, 'ajuste', 'Recepción anulada: factura ' || v_purchase.number);
    end if;
    update public.stock_lots
    set remaining_qty = 0, purchase_line_id = null, note = left('Factura ' || v_purchase.number || ' (recepción anulada)', 300)
    where id = v_lot.id;
  end loop;

  update public.purchase_lines set received_qty = 0 where purchase_id = p_purchase_id and not is_freight;

  if p_delete then
    delete from public.supply_sources
    where purchase_line_id in (select id from public.purchase_lines where purchase_id = p_purchase_id);
    delete from public.purchases where id = p_purchase_id;
  end if;
end;
$$;

revoke execute on function public.purchase_void_receipt(uuid, boolean) from public, anon;
grant execute on function public.purchase_void_receipt(uuid, boolean) to authenticated;
