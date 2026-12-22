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

-- Helkredit av samlingsfaktura krävde en personlig rad i user_permissions. En roll i just det bolaget räcker nu också.
-- En plattformsroll (utan bolag) räcker fortfarande inte, och ett nekande vinner i gridex_actor_has_company_permission.
create or replace function gridex_invoice_groups.full_credit_finance_actor_v1(p_company uuid, p_actor uuid)
returns boolean language sql set search_path to 'pg_catalog' as $$
  SELECT EXISTS (
    SELECT FROM auth.users login
    JOIN public.user_profiles profile ON profile.id=login.id
    JOIN public.company_memberships member ON member.user_id=login.id AND member.company_id=p_company
    WHERE login.id=p_actor
      AND member.is_active AND member.status='active'
      AND login.deleted_at IS NULL AND login.email_confirmed_at IS NOT NULL
      AND (login.banned_until IS NULL OR login.banned_until<=clock_timestamp())
      AND profile.user_status='active'
      AND (EXISTS (
        SELECT FROM public.user_permissions assignment
        JOIN public.permissions scope ON scope.id=assignment.permission_id
        WHERE (assignment.company_id,assignment.user_id)=(p_company,p_actor)
          AND assignment.is_active AND assignment.status='active' AND assignment.effect='allow'
          AND scope.key='billing_adjustment.full_credit_decide' AND scope.is_active
      ) OR EXISTS (
        SELECT FROM public.user_roles held
        JOIN public.roles role ON role.id=held.role_id AND coalesce(role.is_active,true)
        JOIN public.role_permissions given ON given.role_id=role.id AND coalesce(given.effect,'allow')='allow'
        JOIN public.permissions scope ON scope.id=given.permission_id
        WHERE (held.company_id,held.user_id)=(p_company,p_actor)
          AND coalesce(held.is_active,true) AND coalesce(held.status,'active')='active'
          AND scope.key='billing_adjustment.full_credit_decide' AND scope.is_active
      ))
  ) AND public.gridex_actor_has_company_permission(p_actor,p_company,'billing_adjustment.full_credit_decide') IS TRUE
$$;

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
