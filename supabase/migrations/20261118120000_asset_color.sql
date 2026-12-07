-- Activos: color (texto libre, p. ej. «Blanco»).
alter table public.assets add column if not exists color text;
