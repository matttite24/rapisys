-- Proveedores: nombre comercial (opcional). El nombre sigue siendo la razón social.
alter table public.suppliers
  add column if not exists trade_name text check (trade_name is null or length(trim(trade_name)) > 0);
