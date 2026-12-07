-- Descuento al pagar: una factura de 1000 que se paga con 10 % de descuento sale del banco por 900. El descuento se registra como un
-- movimiento más de la factura (kind = 'discount'): cuenta como pagado para que el pago y la factura cuadren, pero no es dinero que
-- sale de ninguna cuenta (no toca Bancos ni la lista de pagos). Cuenta contra el total de la factura como cualquier otro movimiento.
alter table public.purchase_payments drop constraint if exists purchase_payments_kind_check;
alter table public.purchase_payments
  add constraint purchase_payments_kind_check check (kind in ('payment', 'credit', 'advance', 'credit_note', 'discount'));

create or replace function public.purchase_movement_add(
  p_purchase_id uuid,
  p_kind text,
  p_amount_cents bigint,
  p_moved_on date,
  p_due_on date,
  p_method text,
  p_bank_account_id uuid,
  p_advance_id uuid,
  p_reference text,
  p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase public.purchases;
  v_total bigint;
  v_used bigint;
  v_adv public.supplier_advances;
  v_adv_used bigint;
  v_id uuid;
begin
  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if v_purchase.id is null or not public.has_role(v_purchase.organization_id, array['admin', 'operator']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_purchase.status <> 'complete' then raise exception 'purchase_draft' using errcode = 'P0001'; end if;
  if p_kind not in ('payment', 'credit', 'advance', 'discount') then raise exception 'bad_kind' using errcode = '22023'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'bad_amount' using errcode = '22023'; end if;

  -- Total de la compra (con IVA, y con el transporte aparte si lo hay) y lo ya registrado: pagos, créditos y anticipos aplicados no pasan del total.
  select coalesce(payable_cents, 0) into v_total from public.purchase_totals where purchase_id = p_purchase_id;
  select coalesce(sum(amount_cents), 0) into v_used from public.purchase_payments where purchase_id = p_purchase_id;
  if v_used + p_amount_cents > coalesce(v_total, 0) then raise exception 'over_paid' using errcode = 'P0001'; end if;

  if p_kind = 'advance' then
    select * into v_adv from public.supplier_advances where id = p_advance_id for update;
    if v_adv.id is null or v_adv.organization_id <> v_purchase.organization_id
       or v_adv.contract_id <> v_purchase.contract_id or v_adv.supplier_id <> v_purchase.supplier_id then
      raise exception 'bad_advance' using errcode = 'P0001';
    end if;
    select coalesce(sum(amount_cents), 0) into v_adv_used from public.purchase_payments where advance_id = v_adv.id;
    if v_adv_used + p_amount_cents > v_adv.amount_cents then raise exception 'over_advance' using errcode = 'P0001'; end if;
  end if;

  insert into public.purchase_payments
    (organization_id, purchase_id, kind, amount_cents, moved_on, due_on, method, bank_account_id, advance_id, reference, notes)
  values
    (v_purchase.organization_id, p_purchase_id, p_kind, p_amount_cents, p_moved_on,
     case when p_kind = 'credit' then p_due_on end,
     case when p_kind = 'payment' then p_method end,
     case when p_kind = 'payment' then p_bank_account_id end,
     case when p_kind = 'advance' then p_advance_id end,
     coalesce(trim(p_reference), ''), coalesce(trim(p_notes), ''))
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.purchase_movement_add(uuid, text, bigint, date, date, text, uuid, uuid, text, text) from public, anon;
grant execute on function public.purchase_movement_add(uuid, text, bigint, date, date, text, uuid, uuid, text, text) to authenticated;
