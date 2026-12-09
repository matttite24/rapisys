-- Reordenar los activos de una línea hace un `on conflict do update`: necesita permiso de UPDATE (sin él, RLS lo rechaza).
create policy "contract_item_assets: admin y operador editan" on public.contract_item_assets
  for update to authenticated
  using (public.has_role(organization_id, array['admin','operator']::public.org_role[]))
  with check (public.has_role(organization_id, array['admin','operator']::public.org_role[]));
