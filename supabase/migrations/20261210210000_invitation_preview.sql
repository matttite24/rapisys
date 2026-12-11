-- Página de invitación: antes de aceptar, quien abre el enlace ve a qué organización lo invitan, con qué rol, para qué correo y
-- hasta cuándo vale. La tabla de invitaciones solo la leen los administradores (RLS), así que esto lo da una función que se
-- consulta por el token (un secreto que solo tiene quien recibió el enlace). Sin token válido no devuelve nada.
create or replace function public.invitation_preview(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'organization', o.name,
    'slug', o.slug,
    'email', i.email,
    'role', i.role,
    'expires_at', i.expires_at,
    'invited_by', coalesce(nullif(trim(p.full_name), ''), p.email),
    'state', case
      when exists (select 1 from public.memberships m where m.organization_id = i.organization_id and m.user_id = (select auth.uid())) then 'member'
      when i.accepted_at is not null then 'accepted'
      when i.expires_at <= now() then 'expired'
      else 'pending'
    end
  )
  from public.invitations i
  join public.organizations o on o.id = i.organization_id
  left join public.profiles p on p.id = i.invited_by
  where i.token = p_token
$$;
revoke execute on function public.invitation_preview(uuid) from public, anon;
grant execute on function public.invitation_preview(uuid) to authenticated;
