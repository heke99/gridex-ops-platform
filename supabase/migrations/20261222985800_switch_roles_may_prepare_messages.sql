-- Automatiska leverantörsbyten kräver communication.write av den som beställt bytet (supplierSwitchWorkerAuthority).
-- Behörigheten finns i katalogen men ingen roll hade den, så varje byte nekades med ediel_tenant_permission_forbidden.
-- Rollerna nedan får redan skicka meddelanden och göra byten; nu får de också förbereda dem. Inga andra roller ändras.
insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
from public.roles r
join public.permissions p on p.key = 'communication.write'
where r.key in ('owner', 'company_admin', 'operations_manager')
  and not exists (select 1 from public.role_permissions existing where existing.role_id = r.id and existing.permission_id = p.id);
