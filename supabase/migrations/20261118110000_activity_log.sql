-- Registro de cambios de items y procesos. Solo se inserta (no se edita ni se borra); lo escriben las acciones del servidor.
-- El proceso reúne también lo que pasa en sus listas y líneas. `detail` guarda solo los campos que cambiaron: {campo: [antes, después]}.
create table public.activity_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null default auth.uid(),
  user_label text,
  entity text not null check (entity in ('item', 'process')),
  entity_id uuid not null,
  entity_label text,
  action text not null,
  summary text not null check (length(summary) between 1 and 300),
  detail jsonb,
  created_at timestamptz not null default now()
);
create index activity_log_entity_idx on public.activity_log (organization_id, entity, entity_id, created_at desc);

alter table public.activity_log enable row level security;
create policy "activity_log: miembros leen" on public.activity_log
  for select to authenticated using (public.is_member(organization_id));
create policy "activity_log: miembros registran lo suyo" on public.activity_log
  for insert to authenticated
  with check (public.is_member(organization_id) and user_id = auth.uid());
