-- Código secuencial de las facturas de compra, por organización (FC-0001, FC-0002…): sirve para identificarlas y nombrarlas rápido.
-- Se asigna solo al crear la factura (también los borradores), sin importar por qué función entre, y no se reutiliza si se borra una.
-- Las existentes se numeran por orden de creación. Se puede repetir sin error.
alter table public.purchases add column if not exists seq integer;

update public.purchases p
set seq = n.rn
from (select id, row_number() over (partition by organization_id order by created_at, id) as rn from public.purchases) n
where p.id = n.id and p.seq is null;

create or replace function public.purchases_assign_seq()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Una a la vez por organización: dos facturas creadas al mismo tiempo no repiten número.
  perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text, 0));
  select coalesce(max(seq), 0) + 1 into new.seq from public.purchases where organization_id = new.organization_id;
  return new;
end;
$$;
revoke execute on function public.purchases_assign_seq() from public, anon, authenticated;

drop trigger if exists purchases_assign_seq on public.purchases;
create trigger purchases_assign_seq before insert on public.purchases
  for each row when (new.seq is null) execute function public.purchases_assign_seq();

alter table public.purchases alter column seq set not null;
create unique index if not exists purchases_org_seq_idx on public.purchases (organization_id, seq);
