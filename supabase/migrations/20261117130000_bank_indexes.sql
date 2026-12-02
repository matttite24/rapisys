-- Índices para Bancos: los movimientos de una cuenta se buscan por bank_account_id, que no tenía índice y obligaba a recorrer
-- todos los pagos y anticipos de la organización cada vez que se abría o filtraba una cuenta.
create index if not exists purchase_payments_bank_idx
  on public.purchase_payments (bank_account_id, moved_on)
  where bank_account_id is not null and kind = 'payment';
create index if not exists supplier_advances_bank_idx
  on public.supplier_advances (bank_account_id, paid_on)
  where bank_account_id is not null;
