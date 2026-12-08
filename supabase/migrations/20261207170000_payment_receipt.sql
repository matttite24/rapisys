-- Comprobante de pago: el archivo (captura o PDF de la transferencia) que respalda un movimiento de la factura. Es un archivo
-- más del proceso (contract_files, origen «compra»); aquí solo se enlaza al movimiento. Si el archivo se borra, el movimiento queda igual.
alter table public.purchase_payments
  add column if not exists receipt_file_id uuid references public.contract_files (id) on delete set null;
create index if not exists purchase_payments_receipt_idx on public.purchase_payments (receipt_file_id) where receipt_file_id is not null;
