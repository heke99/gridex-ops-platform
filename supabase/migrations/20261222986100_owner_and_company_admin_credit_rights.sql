-- Ägarbeslut 2026-12-22: ägare och bolagsadministratör, inga andra roller, får kreditera, fakturera om, registrera
-- betalningar och återbetalningar samt lägga till och godkänna manuella fakturarader. Rättigheten gäller i det egna bolaget.
-- Personliga behörigheter fungerar som förut. En manuell rad godkänns fortfarande av en annan person än den som lade till den.
begin;
set local search_path = public, pg_catalog;

insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
from (values ('owner'), ('company_admin')) wanted(role_key)
join public.roles r on r.key = wanted.role_key
join public.permissions p on p.key in ('billing_adjustment.full_credit_decide', 'billing_underlay.write')
where not exists (select 1 from public.role_permissions existing where existing.role_id = r.id and existing.permission_id = p.id);

-- Helkredit av samlingsfaktura godtar rollen i bolaget genom 20261222998710.

do $staff_profile$
declare
  definition text := pg_get_functiondef('public.gridex_staff_role_profile_v1(text)'::regprocedure);
  profiles jsonb;
begin
  profiles := substring(definition, $re$\('(\{.*\})'::jsonb\)$re$)::jsonb;
  if profiles is null or jsonb_typeof(profiles -> 'company_admin') is distinct from 'array' then
    raise exception 'staff_role_profile_definition_unrecognized';
  end if;
  profiles := jsonb_set(profiles, '{company_admin}', (
    select jsonb_agg(distinct permission order by permission)
    from jsonb_array_elements_text((profiles -> 'company_admin') || '["billing_adjustment.full_credit_decide","billing_underlay.write"]'::jsonb) permission));
  execute format($create$
create or replace function public.gridex_staff_role_profile_v1(p_role_key text) returns text[]
language sql immutable security invoker set search_path = pg_catalog as $profile$
select coalesce(array_agg(value order by value), array[]::text[])
from jsonb_array_elements_text(coalesce((%L::jsonb)->p_role_key, '[]'::jsonb)) as value;
$profile$$create$, profiles::text);
end
$staff_profile$;
revoke all on function public.gridex_staff_role_profile_v1(text) from public, anon, authenticated;
grant execute on function public.gridex_staff_role_profile_v1(text) to service_role;

commit;
