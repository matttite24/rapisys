-- Proveedores: ciudad y dos contactos (de la empresa y del vendedor). El nombre pasa a ser la razón social.
alter table public.suppliers
  add column if not exists city text,
  add column if not exists company_contact text,
  add column if not exists seller_contact text;
