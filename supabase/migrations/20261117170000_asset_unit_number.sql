-- Número de unidad de un activo (el número con que la empresa identifica internamente cada vehículo o máquina, por ejemplo «U-014»).
-- Opcional y de texto libre. Se puede repetir sin error.
alter table public.assets
  add column if not exists unit_number text check (unit_number is null or char_length(unit_number) <= 100);
