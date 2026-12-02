-- Corregir los datos de una factura ya completa: número, fecha y notas. El proveedor y las líneas no se tocan (hay pagos, lotes y
-- asignaciones que dependen de ellos). Se puede repetir sin error.
create or replace function public.purchase_update_info(p_purchase_id uuid, p_number text, p_date date, p_notes text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_status public.contract_status;
  v_number text := nullif(trim(coalesce(p_number, '')), '');
begin
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if v_purchase.id is null or not public.has_role(v_purchase.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select status into v_status from public.contracts where id = v_purchase.contract_id;
  if v_status <> 'in_progress' then
    raise exception 'not_in_progress' using errcode = 'P0001';
  end if;
  if v_purchase.status <> 'complete' then
    raise exception 'purchase_draft' using errcode = 'P0001';
  end if;
  if v_number is null or char_length(v_number) > 60 or p_date is null or char_length(coalesce(p_notes, '')) > 500 then
    raise exception 'bad_invoice' using errcode = '22023';
  end if;
  -- El mismo proveedor no repite el número dentro del proceso (el índice único lo exige; se avisa con un mensaje propio).
  if exists (
    select 1 from public.purchases
    where contract_id = v_purchase.contract_id and supplier_id = v_purchase.supplier_id
      and lower(number) = lower(v_number) and id <> p_purchase_id
  ) then
    raise exception 'duplicate_invoice' using errcode = 'P0001';
  end if;
  update public.purchases
  set number = v_number, purchased_on = p_date, notes = nullif(trim(coalesce(p_notes, '')), '')
  where id = p_purchase_id;
end;
$$;
revoke execute on function public.purchase_update_info(uuid, text, date, text) from public, anon;
grant execute on function public.purchase_update_info(uuid, text, date, text) to authenticated;
