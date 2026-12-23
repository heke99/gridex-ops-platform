-- Ägaren har beslutat att ägare och bolagsadmin får besluta om krediter genom sin roll. Helkredit av en samlingsfaktura
-- krävde dessutom att samma behörighet var given till personen direkt, så en roll räckte för en enskild kreditnota men
-- aldrig för en samlingsfaktura. Behörigheten krävs fortfarande, i samma bolag, för en aktiv och bekräftad användare;
-- den får nu komma från rollen i bolaget eller från personen. Plattformsrollen räcker fortfarande inte i sig.
create or replace function gridex_invoice_groups.full_credit_finance_actor_v1(p_company uuid, p_actor uuid)
returns boolean
language sql
set search_path to pg_catalog
as $finance_actor$
  select exists (
    select from public.permissions scope
    join auth.users login on login.id = p_actor
    join public.user_profiles profile on profile.id = login.id
    join public.company_memberships member on (member.user_id, member.company_id) = (login.id, p_company)
    where scope.key = 'billing_adjustment.full_credit_decide' and scope.is_active
      and member.is_active and member.status = 'active'
      and login.deleted_at is null and login.email_confirmed_at is not null
      and (login.banned_until is null or login.banned_until <= clock_timestamp())
      and profile.user_status = 'active'
      and (
        exists (
          select from public.user_permissions assignment
          where (assignment.company_id, assignment.user_id, assignment.permission_id) = (p_company, p_actor, scope.id)
            and assignment.is_active and assignment.status = 'active' and assignment.effect = 'allow'
        )
        or exists (
          select from public.user_roles assigned
          join public.roles role on role.id = assigned.role_id and role.is_active
          join public.role_permissions granted on granted.role_id = role.id and granted.permission_id = scope.id and granted.effect = 'allow'
          where (assigned.company_id, assigned.user_id) = (p_company, p_actor)
            and assigned.is_active and assigned.status = 'active'
        )
      )
  ) and public.gridex_actor_has_company_permission(p_actor, p_company, 'billing_adjustment.full_credit_decide') is true
$finance_actor$;
