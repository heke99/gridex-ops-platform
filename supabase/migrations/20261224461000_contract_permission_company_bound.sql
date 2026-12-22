-- H20 remainder: contract permissions are checked in the company of the handling.
--
-- gridex_contract_actor_has_permission(actor, permission) accepts a permission held in
-- ANY company (gridex_has_permission carries no tenant binding, see its F-18 comment).
-- A person with contracts.publish in company A and a plain membership in company B could
-- therefore publish, archive or delete contracts in B: the callers check only that the
-- actor can operate B, and the permission check passes on A's role.
--
-- This forward migration:
-- 1. adds company-bound overloads gridex_contract_actor_has_permission(actor, company,
--    permission) and gridex_assert_contract_permission(actor, company, permission). A
--    platform admin keeps the same access as before. Everyone else needs the permission
--    in that exact company (gridex_actor_has_company_permission, which also honours
--    company-scoped deny overrides) AND the existing global profile checks.
-- 2. rebinds every existing public function that has a p_company_id argument and calls
--    the two-argument assert with its actor (p_actor_user_id or p_actor_id), so the call
--    passes p_company_id. The function text is otherwise unchanged; CREATE OR REPLACE
--    keeps owner, grants and comments.
-- 3. fails the migration if any such function still calls the unbound form.
--
-- The two-argument functions stay for callers without a company argument (the import
-- trigger on new.created_by and the website snapshot writer). They are reported, not
-- changed here. A later migration that recreates one of the rebound functions must keep
-- the company argument.
begin;
set local search_path = public, pg_catalog;

create or replace function public.gridex_contract_actor_has_permission(
  p_actor_user_id uuid,
  p_company_id uuid,
  p_permission text
) returns boolean
language sql stable security definer
set search_path to 'public', 'auth', 'pg_temp'
as $$
  select p_actor_user_id is not null
    and p_company_id is not null
    and p_permission is not null
    and (coalesce(auth.role(),'')='service_role' or p_actor_user_id=auth.uid())
    and (
      exists(
        select 1 from public.admin_users au
        where au.user_id=p_actor_user_id
          and coalesce(au.is_active,true)
          and public.gridex_normalize_platform_role(au.role)
            in ('super_admin','platform_admin')
      )
      or exists(
        select 1
        from public.user_roles ur
        left join public.roles r on r.id=ur.role_id
        where ur.user_id=p_actor_user_id
          and ur.company_id is null
          and coalesce(ur.status,'active')='active'
          and coalesce(ur.is_active,true)
          and public.gridex_normalize_platform_role(
            coalesce(ur.role,r.key,r.name)
          ) in ('super_admin','platform_admin')
      )
      or (
        public.gridex_has_permission(p_actor_user_id,p_permission)
        and public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,p_permission)
      )
    )
$$;

comment on function public.gridex_contract_actor_has_permission(uuid, uuid, text) is
  'H20: contract permission gate bound to the company of the handling. Platform admins as before; everyone else needs the permission in p_company_id.';

revoke all on function public.gridex_contract_actor_has_permission(uuid, uuid, text) from public;
do $grants$ begin
  if exists (select from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.gridex_contract_actor_has_permission(uuid, uuid, text) from anon';
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.gridex_contract_actor_has_permission(uuid, uuid, text) from authenticated';
  end if;
end $grants$;
grant execute on function public.gridex_contract_actor_has_permission(uuid, uuid, text) to service_role;

create or replace function public.gridex_assert_contract_permission(
  p_actor_user_id uuid,
  p_company_id uuid,
  p_permission text
) returns void
language plpgsql security definer
set search_path to 'public', 'auth', 'pg_temp'
as $$
begin
  if not public.gridex_contract_actor_has_permission(p_actor_user_id,p_company_id,p_permission) then
    raise exception using errcode='42501',message='contract_permission_denied:'||coalesce(p_permission,'unknown');
  end if;
end $$;

comment on function public.gridex_assert_contract_permission(uuid, uuid, text) is
  'H20: raises contract_permission_denied unless the actor holds the permission in p_company_id.';

revoke all on function public.gridex_assert_contract_permission(uuid, uuid, text) from public;
do $grants$ begin
  if exists (select from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.gridex_assert_contract_permission(uuid, uuid, text) from anon';
  end if;
  if exists (select from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.gridex_assert_contract_permission(uuid, uuid, text) from authenticated';
  end if;
end $grants$;
grant execute on function public.gridex_assert_contract_permission(uuid, uuid, text) to service_role;

-- Rebind the callers that know the company.
do $rebind$
declare
  fn record;
  unbound constant text := 'gridex_assert_contract_permission\(\s*(p_actor_user_id|p_actor_id)\s*,(?!\s*p_company_id\s*,)';
  definition text;
  rebound text;
begin
  for fn in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and 'p_company_id' = any(coalesce(p.proargnames, array[]::text[]))
      and p.prosrc ~ unbound
  loop
    definition := pg_get_functiondef(fn.oid);
    rebound := regexp_replace(definition, unbound, 'gridex_assert_contract_permission(\1,p_company_id,', 'g');
    execute rebound;
  end loop;

  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and 'p_company_id' = any(coalesce(p.proargnames, array[]::text[]))
      and p.prosrc ~ unbound
  ) then
    raise exception 'contract_permission_rebind_incomplete';
  end if;
end $rebind$;

commit;
