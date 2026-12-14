-- A legal company owns its number. A separately provisioned workspace has its
-- own tenant ID, slug, memberships and customers, never the owner's permissions.
begin;
set local lock_timeout = '3s';

alter table public.companies
  add column legal_company_id uuid,
  add constraint companies_workspace_identity check (
    legal_company_id is null or (legal_company_id <> id and normalized_org_number is not null)
  ),
  add constraint companies_id_org_key unique (id, normalized_org_number),
  add constraint companies_workspace_owner foreign key (legal_company_id, normalized_org_number)
    references public.companies (id, normalized_org_number);

create index companies_workspace_owner_idx on public.companies (legal_company_id)
  where legal_company_id is not null;

-- Build the replacement before retiring the old index in the same transaction.
create unique index companies_primary_org_key on public.companies (normalized_org_number)
  where normalized_org_number is not null and legal_company_id is null;
drop index public.ux_companies_normalized_org;
alter index public.companies_primary_org_key rename to ux_companies_normalized_org;

create function public.gridex_bind_company_workspace() returns trigger
language plpgsql set search_path = pg_catalog, public, pg_temp as $$
declare
  owner_row public.companies%rowtype;
  binding jsonb;
begin
  if tg_op = 'UPDATE' then
    if new.legal_company_id is distinct from old.legal_company_id then
      raise exception 'workspace_owner_immutable';
    end if;
    return new;
  end if;
  if new.legal_company_id is not null then
    raise exception 'workspace_requires_provisioning';
  end if;
  binding := nullif(current_setting('gridex.provision_workspace',true),'')::jsonb;
  if binding is null or binding->>'id' is distinct from new.id::text then return new; end if;
  -- A client-set custom setting alone must never authorize a workspace insert.
  if current_user <> pg_get_userbyid((select proowner from pg_proc
      where oid = 'public.canonical_provision_company_v1_unchecked(jsonb)'::regprocedure))
    or not coalesce(public.canonical_actor_is_platform_admin(new.created_by),false) then
    raise exception 'actor_not_authorized_for_tenant_provisioning';
  end if;
  select * into owner_row from public.companies
    where id = (binding->>'owner')::uuid and legal_company_id is null
      and status = 'active' and is_active and not is_paused
      and normalized_org_number = public.gridex_normalize_org_number(new.org_number)
    for share;
  if not found then raise exception 'workspace_owner_invalid'; end if;
  new.legal_company_id := owner_row.id;
  new.legal_name := coalesce(nullif(btrim(owner_row.legal_name),''),owner_row.name);
  return new;
end $$;
revoke all on function public.gridex_bind_company_workspace() from public, anon, authenticated;
create trigger gridex_workspace_binding before insert or update of legal_company_id on public.companies
  for each row execute function public.gridex_bind_company_workspace();

create function public.gridex_provision_company_workspace(p_command jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  actor uuid := (p_command->>'actor_user_id')::uuid;
  owner_id uuid := (p_command->>'legal_company_id')::uuid;
  workspace_id uuid := (p_command->>'company_id')::uuid;
  result jsonb;
  previous_binding text := current_setting('gridex.provision_workspace',true);
begin
  if not coalesce(public.canonical_actor_is_platform_admin(actor),false) then
    raise exception 'actor_not_authorized_for_tenant_provisioning';
  end if;
  if owner_id is null or workspace_id is null or owner_id = workspace_id then
    raise exception 'workspace_owner_invalid';
  end if;
  perform set_config('gridex.provision_workspace',
    jsonb_build_object('id',workspace_id,'owner',owner_id)::text,true);
  result := public.canonical_provision_company(p_command);
  perform set_config('gridex.provision_workspace',coalesce(previous_binding,''),true);
  if (result->>'company_id')::uuid is distinct from workspace_id or not exists (
    select 1 from public.companies where id = workspace_id and legal_company_id = owner_id
      and normalized_org_number = public.gridex_normalize_org_number(p_command->>'organization_number')
  ) then raise exception 'workspace_owner_invalid'; end if;
  return result;
end $$;
revoke all on function public.gridex_provision_company_workspace(jsonb) from public, anon, authenticated;
grant execute on function public.gridex_provision_company_workspace(jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
