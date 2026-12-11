-- Aislamiento por organización: refuerzos.
--
-- 1. Tres tablas que se escriben directo (con RLS) apuntaban a su fila padre solo por id. La política revisa el organization_id
--    de la fila nueva, pero no que el padre sea de esa misma organización: quien conociera el id de una línea o entrega de otra
--    organización podía crear filas que la referencien (p. ej. ocupar el único ajuste de cobro de esa línea). Ahora la clave
--    foránea es compuesta (id, organization_id), como en el resto del esquema, y la base lo impide.
--    NOT VALID: rige para toda fila nueva o modificada; luego se intenta validar lo existente (si algo no cuadra, se avisa y la
--    restricción sigue vigente para lo nuevo).
-- 2. Nombres reservados de organización: la base ahora rechaza también "recuperar", "restablecer" y "signup" (rutas de la app),
--    igual que la validación del formulario.

alter table public.contract_items drop constraint if exists contract_items_id_org_key;
alter table public.contract_items add constraint contract_items_id_org_key unique (id, organization_id);
alter table public.line_quotations drop constraint if exists line_quotations_id_org_key;
alter table public.line_quotations add constraint line_quotations_id_org_key unique (id, organization_id);

alter table public.billing_adjustments drop constraint if exists billing_adjustments_delivery_org_fkey;
alter table public.billing_adjustments
  add constraint billing_adjustments_delivery_org_fkey
  foreign key (delivery_id, organization_id) references public.deliveries (id, organization_id) on delete cascade not valid;
alter table public.billing_adjustments drop constraint if exists billing_adjustments_item_org_fkey;
alter table public.billing_adjustments
  add constraint billing_adjustments_item_org_fkey
  foreign key (contract_item_id, organization_id) references public.contract_items (id, organization_id) on delete cascade not valid;

alter table public.contract_item_assets drop constraint if exists contract_item_assets_item_org_fkey;
alter table public.contract_item_assets
  add constraint contract_item_assets_item_org_fkey
  foreign key (contract_item_id, organization_id) references public.contract_items (id, organization_id) on delete cascade not valid;

alter table public.line_quotation_files drop constraint if exists line_quotation_files_quotation_org_fkey;
alter table public.line_quotation_files
  add constraint line_quotation_files_quotation_org_fkey
  foreign key (quotation_id, organization_id) references public.line_quotations (id, organization_id) on delete cascade not valid;

do $$
declare
  v record;
begin
  for v in
    select * from (values
      ('billing_adjustments', 'billing_adjustments_delivery_org_fkey'),
      ('billing_adjustments', 'billing_adjustments_item_org_fkey'),
      ('contract_item_assets', 'contract_item_assets_item_org_fkey'),
      ('line_quotation_files', 'line_quotation_files_quotation_org_fkey')
    ) as t(tbl, con)
  loop
    begin
      execute format('alter table public.%I validate constraint %I', v.tbl, v.con);
    exception when foreign_key_violation then
      raise warning 'Hay filas de % que apuntan a otra organización (%): revísalas', v.tbl, v.con;
    end;
  end loop;
end;
$$;

-- Nombres reservados: mismas rutas de primer nivel que src/lib/slug.ts.
create or replace function public.create_organization(p_name text, p_slug text)
returns public.organizations
language plpgsql security definer set search_path = ''
as $$
declare
  org public.organizations;
  v_slug text := lower(trim(p_slug));
begin
  if auth.uid() is null then
    raise exception 'No autenticado';
  end if;
  if not public.can_create_organization() then
    raise exception 'Necesitas una invitación para unirte a una organización';
  end if;
  -- Rutas de primer nivel de la aplicación: una organización no puede llamarse así.
  if v_slug in ('login', 'signup', 'recuperar', 'restablecer', 'auth', 'onboarding', 'invitacion', 'api') then
    raise exception 'Ese nombre está reservado';
  end if;

  insert into public.organizations (name, slug, created_by)
  values (trim(p_name), v_slug, auth.uid())
  returning * into org;

  insert into public.memberships (organization_id, user_id, role)
  values (org.id, auth.uid(), 'admin');

  insert into public.org_creators (user_id) values (auth.uid()) on conflict do nothing;

  return org;
end;
$$;
revoke execute on function public.create_organization(text, text) from public, anon;
grant execute on function public.create_organization(text, text) to authenticated;

-- Un administrador puede editar su organización directamente (RLS): el nombre reservado se exige también ahí.
alter table public.organizations drop constraint if exists organizations_slug_not_reserved;
alter table public.organizations
  add constraint organizations_slug_not_reserved
  check (slug not in ('login', 'signup', 'recuperar', 'restablecer', 'auth', 'onboarding', 'invitacion', 'api')) not valid;
