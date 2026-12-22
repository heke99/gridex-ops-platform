-- Bolagets egna underlag för leverantörsbyten (Z03): mätmetod, balansansvarig och kundens uppgifter.
--
-- Ediel kräver att elhandlaren anger dem (P §2.6 fält 217, 227, 228 och 262). Det är bolagets egna uppgifter, inte ett
-- intyg från någon annan. Mottagningen av underlagen finns sedan tidigare, men ingen kunde registrera vem som får lämna
-- dem. Här tillkommer de stegen. Ingen kontroll ändras: mottagningen, granskningen av en annan person och prövningen
-- vid varje sändning är desamma.
--
--   * Behörig utfärdare: en namngiven person med ett uppladdat bemyndigande. En annan person godkänner. Först då skapas
--     bolagets egen nyckel. Den lämnar aldrig databasen och används bara när just den personen själv lämnar en uppgift.
--   * Nyckeln för nätregistret tas emot utifrån, tillsammans med nätägarens handling. Systemet tillverkar den aldrig och
--     signerar aldrig med den. Systemet kan inte se att det är nätägaren som har lämnat den: det intygas av två personer i
--     bolaget, den som registrerar och den som godkänner. Båda sparas.
--   * Balansavtalet och utdraget ur Ediels aktörsregister laddas upp. Utdraget godkänns av en annan person.
--   * Varje uppgift sparas med vem, när och källa, och blir giltig först när en annan person har granskat den.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local check_function_bodies = on;

create schema gridex_source_authority;
revoke all on schema gridex_source_authority from public, anon, authenticated, service_role;

create table gridex_source_authority.issuer_registrations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  environment text not null check (environment in ('test', 'production')),
  purpose text not null check (purpose in ('own_statements', 'network_registry')),
  representative_user_id uuid references auth.users(id),
  network_actor_id uuid references public.platform_market_actors(id),
  received_key bytea,
  received_registry_version text,
  authority_reference text not null check (length(btrim(authority_reference)) between 3 and 500),
  document_name text not null check (length(document_name) between 1 and 300),
  document bytea not null check (octet_length(document) between 5 and 10485760),
  document_sha256 text not null check (document_sha256 = encode(sha256(document), 'hex')),
  valid_from timestamptz not null,
  valid_to timestamptz not null check (valid_to > valid_from),
  registered_by uuid not null references auth.users(id),
  registered_at timestamptz not null default clock_timestamp(),
  check ((purpose = 'own_statements' and representative_user_id is not null and network_actor_id is null and received_key is null and received_registry_version is null)
      or (purpose = 'network_registry' and representative_user_id is null and network_actor_id is not null and octet_length(received_key) >= 32 and length(btrim(received_registry_version)) between 1 and 200))
);
create table gridex_source_authority.issuer_decisions (
  registration_id uuid primary key references gridex_source_authority.issuer_registrations(id),
  company_id uuid not null references public.companies(id),
  approved boolean not null,
  reason text not null check (length(btrim(reason)) between 3 and 4000),
  contract_key_id uuid references gridex_contract_source_intake.issuer_keys(id),
  brp_key_id uuid references gridex_brp_declaration_intake.issuer_keys(id),
  network_key_id uuid references gridex_network_registry_sources.issuer_keys(id),
  network_representation_id uuid references gridex_network_registry_sources.representations(id),
  decided_by uuid not null references auth.users(id),
  decided_at timestamptz not null default clock_timestamp()
);
create table gridex_source_authority.issuer_withdrawals (
  registration_id uuid primary key references gridex_source_authority.issuer_registrations(id),
  company_id uuid not null references public.companies(id),
  reason text not null check (length(btrim(reason)) between 3 and 4000),
  withdrawn_by uuid not null references auth.users(id),
  withdrawn_at timestamptz not null default clock_timestamp()
);
create table gridex_source_authority.balance_agreements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  environment text not null check (environment in ('test', 'production')),
  brp_ediel_id text not null check (brp_ediel_id ~ '^[0-9]{5}$'),
  reference text not null check (length(btrim(reference)) between 3 and 500),
  document_name text not null check (length(document_name) between 1 and 300),
  document bytea not null check (octet_length(document) between 5 and 10485760),
  document_sha256 text not null check (document_sha256 = encode(sha256(document), 'hex')),
  valid_from date not null,
  valid_to date check (valid_to is null or valid_to >= valid_from),
  registered_by uuid not null references auth.users(id),
  registered_at timestamptz not null default clock_timestamp()
);
create table gridex_source_authority.registry_extracts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  environment text not null check (environment in ('test', 'production')),
  brp_actor_id uuid not null references public.platform_market_actors(id),
  brp_ediel_id text not null check (brp_ediel_id ~ '^[0-9]{5}$'),
  networks jsonb not null check (jsonb_typeof(networks) = 'array' and jsonb_array_length(networks) between 1 and 500),
  registry_version text not null check (length(btrim(registry_version)) between 1 and 200),
  source_reference text not null check (length(btrim(source_reference)) between 3 and 500),
  document_name text not null check (length(document_name) between 1 and 300),
  document bytea not null check (octet_length(document) between 5 and 10485760),
  document_sha256 text not null check (document_sha256 = encode(sha256(document), 'hex')),
  registered_by uuid not null references auth.users(id),
  registered_at timestamptz not null default clock_timestamp()
);
create table gridex_source_authority.registry_extract_decisions (
  extract_id uuid primary key references gridex_source_authority.registry_extracts(id),
  company_id uuid not null references public.companies(id),
  approved boolean not null,
  reason text not null check (length(btrim(reason)) between 3 and 4000),
  decided_by uuid not null references auth.users(id),
  decided_at timestamptz not null default clock_timestamp()
);
-- Begäran att ersätta kundens tidigare uppgift. Den tidigare gäller tills en granskare har godkänt den nya.
create table gridex_source_authority.masterdata_replacements (
  artifact_id uuid primary key references gridex_contract_source_intake.artifacts(id),
  company_id uuid not null references public.companies(id),
  replaced_declaration_id uuid not null references gridex_customer_masterdata.signed_declarations(id),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default clock_timestamp()
);
create index issuer_registrations_company on gridex_source_authority.issuer_registrations(company_id, environment);
create index balance_agreements_company on gridex_source_authority.balance_agreements(company_id, environment);
create index registry_extracts_company on gridex_source_authority.registry_extracts(company_id, environment);

do $$
declare t text;
begin
  foreach t in array array['issuer_registrations', 'issuer_decisions', 'issuer_withdrawals', 'balance_agreements', 'registry_extracts', 'registry_extract_decisions', 'masterdata_replacements'] loop
    execute format('alter table gridex_source_authority.%I enable row level security', t);
    execute format('alter table gridex_source_authority.%I force row level security', t);
    execute format('revoke all on gridex_source_authority.%I from public, anon, authenticated, service_role', t);
    execute format('create trigger immutable before update or delete on gridex_source_authority.%I for each row execute function gridex_received_sources.reject_mutation()', t);
    execute format('create trigger no_truncate before truncate on gridex_source_authority.%I for each statement execute function gridex_received_sources.reject_mutation()', t);
  end loop;
end $$;

-- Den inloggade personen själv, aktiv i bolaget, med varje efterfrågad behörighet uttryckligen i det bolaget.
create function gridex_source_authority.require_actor_v1(p_company_id uuid, p_actor_user_id uuid, p_permissions text[]) returns void
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare v_permission text;
begin
  if auth.uid() is null or auth.uid() is distinct from p_actor_user_id
     or not exists (select from auth.users where id = p_actor_user_id and deleted_at is null and (banned_until is null or banned_until <= clock_timestamp()))
     or not exists (select from public.user_profiles where id = p_actor_user_id and user_status = 'active')
     or not exists (select from public.company_memberships where company_id = p_company_id and user_id = p_actor_user_id and status = 'active' and is_active and accepted_at is not null)
     or not exists (select from public.companies where id = p_company_id and status in ('onboarding', 'active')) then
    raise exception 'source_statement_member_required' using errcode = '42501';
  end if;
  foreach v_permission in array p_permissions loop
    if gridex_requested_changes.scoped_permission_v1(p_company_id, p_actor_user_id, v_permission) is not true then
      raise exception 'source_statement_permission_required:%', v_permission using errcode = '42501';
    end if;
  end loop;
end $$;

create function gridex_source_authority.document_v1(p jsonb) returns bytea
language plpgsql immutable set search_path = 'pg_catalog' as $$
declare v bytea;
begin
  begin v := decode(p->>'documentBase64', 'base64'); exception when others then v := null; end;
  if v is null or octet_length(v) not between 5 and 10485760 or substr(v, 1, 5) <> convert_to('%PDF-', 'UTF8') then
    raise exception 'source_statement_pdf_required' using errcode = '22023';
  end if;
  return v;
end $$;

/* Granskarens behörighet. Ingen roll har den, så den ges person för person av plattformens administratör, aldrig till
   administratören själv och aldrig automatiskt. */
create function public.gridex_set_source_reviewer_v1(p_company_id uuid, p_actor_user_id uuid, p_user_id uuid, p_permission text, p_grant boolean, p_reason text) returns void
language plpgsql security definer set search_path = 'pg_catalog' as $$
begin
  if auth.uid() is null or auth.uid() is distinct from p_actor_user_id or public.gridex_user_is_platform_admin() is not true then raise exception 'source_statement_platform_admin_required' using errcode = '42501'; end if;
  if p_user_id = p_actor_user_id then raise exception 'source_statement_other_person_required' using errcode = '42501'; end if;
  if (p_permission in ('ediel.source.review', 'ediel.network_registry.review')) is not true or p_grant is null or length(btrim(coalesce(p_reason, ''))) not between 3 and 4000 then raise exception 'source_statement_reason_required' using errcode = '22023'; end if;
  if not exists (select from public.company_memberships where company_id = p_company_id and user_id = p_user_id and status = 'active' and is_active and accepted_at is not null) then
    raise exception 'source_statement_reviewer_member_required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('source-reviewer:' || p_company_id || ':' || p_user_id, 0));
  if p_grant and not exists (select from public.user_permissions where user_id = p_user_id and company_id = p_company_id and permission_key = p_permission and effect = 'allow' and status = 'active' and is_active) then
    insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active)
    select p_user_id, p_company_id, id, key, 'allow', 'active', true from public.permissions where key = p_permission and is_active;
    if not found then raise exception 'source_statement_reason_required' using errcode = '22023'; end if;
  elsif not p_grant then
    update public.user_permissions set status = 'revoked', is_active = false, updated_at = clock_timestamp()
     where user_id = p_user_id and company_id = p_company_id and permission_key = p_permission and effect = 'allow' and is_active;
  end if;
  insert into public.audit_logs(actor_user_id, company_id, entity_type, entity_id, action, metadata)
  values (p_actor_user_id, p_company_id, 'source_reviewer', p_user_id, case when p_grant then 'source_reviewer.granted' else 'source_reviewer.withdrawn' end, jsonb_build_object('permission', p_permission, 'reason', btrim(p_reason)));
end $$;

-- Utgår från slutkroppen i 20261014004020; bara tillägget om granskare är nytt.
CREATE OR REPLACE FUNCTION public.canonical_authenticated_tenant_context_v1_scoped(p_selected_company_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_platform boolean := false;
  v_profile_active boolean := false;
  v_selected_company_id uuid;
  v_memberships jsonb := '[]'::jsonb;
  v_roles jsonb := '[]'::jsonb;
  v_permissions jsonb := '[]'::jsonb;
  v_active_permission_keys jsonb := '[]'::jsonb;
  v_denied_permissions jsonb := '[]'::jsonb;
  v_company jsonb;
  v_policy jsonb := '{}'::jsonb;
begin
  if v_user_id is null then
    return jsonb_build_object('authorized',false,'reason_code','authentication_required');
  end if;

  select exists(
    select 1 from auth.users u
    join public.user_profiles profile on profile.id=u.id
    where u.id=v_user_id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= clock_timestamp())
      and u.email_confirmed_at is not null
      and profile.user_status='active'
  ) into v_profile_active;
  if not v_profile_active then
    return jsonb_build_object('authorized',false,'reason_code','identity_not_active');
  end if;

  v_platform := public.canonical_actor_is_platform_admin(v_user_id);
  select u.email into v_user_email from auth.users u where u.id=v_user_id;

  if v_platform then
    select coalesce(jsonb_agg(jsonb_build_object(
      'membership_id',null,
      'company_id',company.id,
      'company_name',company.name,
      'company_slug',company.slug,
      'org_number',company.org_number,
      'membership_role','platform_admin',
      'role_key','platform_admin',
      'status',company.status
    ) order by company.name),'[]'::jsonb)
    into v_memberships
    from public.companies company
    where company.status <> 'deleted_test_only';

    if p_selected_company_id is not null and exists(
      select 1 from public.companies where id=p_selected_company_id and status <> 'deleted_test_only'
    ) then
      v_selected_company_id := p_selected_company_id;
    end if;
  else
    select coalesce(jsonb_agg(jsonb_build_object(
      'membership_id',membership.id,
      'company_id',company.id,
      'company_name',company.name,
      'company_slug',company.slug,
      'org_number',company.org_number,
      'membership_role',membership.membership_role,
      'role_key',role.key,
      'status',company.status
    ) order by (membership.membership_role='owner') desc, company.name),'[]'::jsonb)
    into v_memberships
    from public.company_memberships membership
    join public.companies company on company.id=membership.company_id
    join public.user_roles user_role
      on user_role.user_id=membership.user_id
     and user_role.company_id=membership.company_id
     and coalesce(user_role.status,'active')='active'
     and coalesce(user_role.is_active,true)
    join public.roles role on role.id=user_role.role_id and coalesce(role.is_active,true)
    where membership.user_id=v_user_id
      and membership.status='active'
      and coalesce(membership.is_active,true);

    select company_id into v_selected_company_id
    from public.company_memberships membership
    where membership.user_id=v_user_id
      and membership.status='active'
      and coalesce(membership.is_active,true)
      and (p_selected_company_id is null or membership.company_id=p_selected_company_id)
      and exists(
        select 1 from public.user_roles user_role
        where user_role.user_id=membership.user_id
          and user_role.company_id=membership.company_id
          and coalesce(user_role.status,'active')='active'
          and coalesce(user_role.is_active,true)
      )
    order by (membership.company_id=p_selected_company_id) desc,
             (membership.membership_role='owner') desc,
             membership.created_at
    limit 1;
  end if;

  select coalesce(jsonb_agg(distinct role.key),'[]'::jsonb)
  into v_roles
  from public.user_roles user_role
  join public.roles role on role.id=user_role.role_id and coalesce(role.is_active,true)
  where user_role.user_id=v_user_id
    and coalesce(user_role.status,'active')='active'
    and coalesce(user_role.is_active,true)
    and (user_role.company_id is null or user_role.company_id=v_selected_company_id);

  select coalesce(jsonb_agg(distinct permission.key),'[]'::jsonb)
  into v_permissions
  from public.user_roles user_role
  join public.roles role on role.id=user_role.role_id and coalesce(role.is_active,true)
  join public.role_permissions role_permission on role_permission.role_id=role.id
  join public.permissions permission on permission.id=role_permission.permission_id
  where user_role.user_id=v_user_id
    and coalesce(user_role.status,'active')='active'
    and coalesce(user_role.is_active,true)
    and (user_role.company_id is null or user_role.company_id=v_selected_company_id)
    and coalesce(role_permission.effect,'allow')='allow'
    -- Catalog and current DENY precedence match the canonical actor oracle.
    -- Keep this list's original grants and historical/lifecycle semantics;
    -- the operational actor oracle itself is not a history-read list filter.
    and permission.is_active
    and not exists(
      select 1 from public.user_permissions d left join public.permissions p on p.id=d.permission_id
      where d.user_id=v_user_id and (d.company_id is null or d.company_id=v_selected_company_id)
        and d.is_active and d.status='active' and d.effect='deny'
        and coalesce(nullif(d.permission_key,''),p.key)=permission.key
    )
    and not exists(
      select 1 from public.user_permission_overrides d
      where d.user_id=v_user_id and (d.company_id is null or d.company_id=v_selected_company_id)
        and d.is_active and d.effect='deny' and d.permission_key=permission.key
        and (d.valid_from is null or d.valid_from<=clock_timestamp())
        and (d.valid_to is null or clock_timestamp()<d.valid_to)
    );

  -- Platform authority remains implicit; explicit current DENY and catalog
  -- availability are projected separately for actual API requirement evaluation.
  select coalesce(jsonb_agg(permission.key order by permission.key),'[]'::jsonb)
  into v_active_permission_keys from public.permissions permission where permission.is_active;
  select coalesce(jsonb_agg(denied.permission_key order by denied.permission_key),'[]'::jsonb)
  into v_denied_permissions from (
    select coalesce(nullif(d.permission_key,''),p.key) as permission_key
    from public.user_permissions d left join public.permissions p on p.id=d.permission_id
    where d.user_id=v_user_id and (d.company_id is null or d.company_id=v_selected_company_id)
      and d.is_active and d.status='active' and d.effect='deny'
    union
    select d.permission_key from public.user_permission_overrides d
    where d.user_id=v_user_id and (d.company_id is null or d.company_id=v_selected_company_id)
      and d.is_active and d.effect='deny'
      and (d.valid_from is null or d.valid_from<=clock_timestamp())
      and (d.valid_to is null or clock_timestamp()<d.valid_to)
  ) denied where denied.permission_key is not null;

  -- En granskare utses person för person, och databasens granskning räknar redan den behörigheten. Utan den här raden
  -- nekade skärmarna samma person. Bara de två granskningsbehörigheterna, i det valda bolaget och med aktivt medlemskap.
  select v_permissions || coalesce(jsonb_agg(distinct p.key),'[]'::jsonb) into v_permissions
  from public.user_permissions direct
  join public.permissions p on p.id=direct.permission_id and p.is_active
  where direct.user_id=v_user_id and direct.company_id=v_selected_company_id
    and direct.effect='allow' and direct.status='active' and direct.is_active
    and p.key in ('ediel.source.review','ediel.network_registry.review')
    and not v_permissions ? p.key and not v_denied_permissions ? p.key
    and exists(select 1 from public.company_memberships membership
      where membership.company_id=direct.company_id and membership.user_id=v_user_id
        and membership.status='active' and coalesce(membership.is_active,true));

  if v_selected_company_id is not null then
    select jsonb_build_object(
      'id',company.id,
      'name',company.name,
      'slug',company.slug,
      'org_number',company.org_number,
      'status',company.status,
      'lifecycle_status',company.lifecycle_status,
      'lifecycle_state_version',company.lifecycle_state_version
    ) into v_company
    from public.companies company where company.id=v_selected_company_id;

    select coalesce(jsonb_object_agg(operation.operation, to_jsonb(decision)),'{}'::jsonb)
    into v_policy
    from unnest(array[
      'tenant.provisioning.execute','email.send','webhook.deliver',
      'customer_automation.execute','facility_lookup.execute',
      'contract_channel.sell','api_client.execute'
    ]::text[]) operation(operation)
    cross join lateral public.canonical_tenant_operation_decision(
      v_selected_company_id, operation.operation
    ) decision;
  end if;

  return jsonb_build_object(
    'authorized',true,
    'user_id',v_user_id,
    'user_email',v_user_email,
    'is_platform_admin',v_platform,
    'selected_company_id',v_selected_company_id,
    'memberships',v_memberships,
    'roles',v_roles,
    'permissions',v_permissions,
    'active_permission_keys',v_active_permission_keys,
    'denied_permissions',v_denied_permissions,
    'company',v_company,
    'operation_policy',v_policy,
    'access_invariant_ok',v_platform or v_selected_company_id is not null
  );
end
$function$;

create function public.gridex_register_source_issuer_v1(p_company_id uuid, p_actor_user_id uuid, p_registration jsonb) returns uuid
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare v_document bytea; v_id uuid; v_purpose text := p_registration->>'purpose'; v_representative uuid; v_network uuid; v_key bytea;
begin
  perform gridex_source_authority.require_actor_v1(p_company_id, p_actor_user_id, array['communication.write', 'customers.write', 'contracts.write']);
  v_document := gridex_source_authority.document_v1(p_registration);
  if (v_purpose in ('own_statements', 'network_registry')) is not true or (p_registration->>'environment' in ('test', 'production')) is not true
     or length(btrim(coalesce(p_registration->>'authorityReference', ''))) not between 3 and 500 or nullif(p_registration->>'documentName', '') is null
     or (p_registration->>'validFrom')::date is null or (p_registration->>'validTo')::date is null
     or (p_registration->>'validTo')::date < greatest((p_registration->>'validFrom')::date, current_date) then
    raise exception 'source_statement_issuer_incomplete' using errcode = '22023';
  end if;
  if v_purpose = 'own_statements' then
    v_representative := (p_registration->>'representativeUserId')::uuid;
    if not exists (select from public.company_memberships where company_id = p_company_id and user_id = v_representative and status = 'active' and is_active and accepted_at is not null) then
      raise exception 'source_statement_representative_required' using errcode = '22023';
    end if;
  else
    v_network := (p_registration->>'networkActorId')::uuid;
    if coalesce(p_registration->>'receivedKeyHex', '') !~ '^([a-fA-F0-9]{2}){32,128}$' or nullif(btrim(p_registration->>'receivedRegistryVersion'), '') is null
       or not exists (select from public.platform_market_actors a join public.platform_actor_roles r on r.actor_id = a.id where a.id = v_network and a.status = 'active' and a.match_status = 'verified' and r.actor_role = 'grid_owner' and r.is_active) then
      raise exception 'source_statement_network_key_required' using errcode = '22023';
    end if;
    v_key := decode(p_registration->>'receivedKeyHex', 'hex');
  end if;
  insert into gridex_source_authority.issuer_registrations(company_id, environment, purpose, representative_user_id, network_actor_id, received_key, received_registry_version,
    authority_reference, document_name, document, document_sha256, valid_from, valid_to, registered_by)
  values (p_company_id, p_registration->>'environment', v_purpose, v_representative, v_network, v_key, case when v_key is not null then btrim(p_registration->>'receivedRegistryVersion') end,
    btrim(p_registration->>'authorityReference'), left(p_registration->>'documentName', 300), v_document, encode(sha256(v_document), 'hex'),
    (p_registration->>'validFrom')::date::timestamp at time zone 'Europe/Stockholm', ((p_registration->>'validTo')::date + 1)::timestamp at time zone 'Europe/Stockholm', p_actor_user_id)
  returning id into v_id;
  insert into public.audit_logs(actor_user_id, company_id, entity_type, entity_id, action, metadata)
  values (p_actor_user_id, p_company_id, 'source_issuer_registration', v_id, 'source_issuer.registered',
    jsonb_build_object('purpose', v_purpose, 'environment', p_registration->>'environment', 'representativeUserId', v_representative, 'networkActorId', v_network, 'documentSha256', encode(sha256(v_document), 'hex')));
  return v_id;
end $$;

create function public.gridex_decide_source_issuer_v1(p_company_id uuid, p_actor_user_id uuid, p_registration_id uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare r gridex_source_authority.issuer_registrations%rowtype; v_supplier uuid; v_contract uuid; v_brp uuid; v_network uuid; v_representation uuid; v_reference text; v_kind text;
begin
  select * into r from gridex_source_authority.issuer_registrations where id = p_registration_id and company_id = p_company_id for update;
  perform gridex_source_authority.require_actor_v1(p_company_id, p_actor_user_id, array['communication.write', 'customers.write', 'contracts.write',
    case when r.purpose = 'network_registry' then 'ediel.network_registry.review' else 'ediel.source.review' end]);
  if r.id is null then raise exception 'source_statement_registration_missing' using errcode = 'P0002'; end if;
  if p_actor_user_id = r.registered_by or p_actor_user_id is not distinct from r.representative_user_id then raise exception 'source_statement_other_person_required' using errcode = '42501'; end if;
  if p_approve is null or length(btrim(coalesce(p_reason, ''))) not between 3 and 4000 then raise exception 'source_statement_reason_required' using errcode = '22023'; end if;
  if exists (select from gridex_source_authority.issuer_decisions where registration_id = r.id) then raise exception 'source_statement_already_decided' using errcode = '55000'; end if;
  if p_approve then
    if r.valid_to <= clock_timestamp() then raise exception 'source_statement_issuer_expired' using errcode = '55000'; end if;
    v_reference := r.authority_reference || ' (' || r.id || ')';
    if r.purpose = 'own_statements' then
      select (array_agg(distinct actor_id))[1] into v_supplier from public.tenant_actor_identifiers
       where company_id = p_company_id and environment = r.environment and identifier_type = 'EdielId' and valid_from <= clock_timestamp() and (valid_to is null or valid_to > clock_timestamp())
      having count(distinct (actor_id, identifier_value)) = 1;
      if v_supplier is null then raise exception 'source_statement_company_ediel_identity_required' using errcode = '55000'; end if;
      -- Bolagets egen nyckel: slumpad här, läsbar bara för databasens egna funktioner.
      insert into gridex_contract_source_intake.issuer_keys(company_id, environment, issuer_code, legal_authority_reference, legal_authority_source_hash, signing_key, valid_from, valid_to)
      values (p_company_id, r.environment, 'COMPANY-' || r.id, v_reference, r.document_sha256, sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())), r.valid_from, r.valid_to) returning id into v_contract;
      foreach v_kind in array array['contract_requested_method', 'masterdata_declaration'] loop
        insert into gridex_contract_source_intake.representations(company_id, environment, issuer_key_id, legal_actor_id, kind, legal_representation_reference, legal_authority_source_hash, valid_from, valid_to)
        values (p_company_id, r.environment, v_contract, v_supplier, v_kind, v_reference, r.document_sha256, r.valid_from, r.valid_to);
      end loop;
      insert into gridex_brp_declaration_intake.issuer_keys(company_id, environment, issuer_code, legal_source_reference, legal_source_sha256, signing_key, valid_from, valid_to)
      values (p_company_id, r.environment, 'COMPANY-' || r.id, v_reference, r.document_sha256, sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())), r.valid_from, r.valid_to) returning id into v_brp;
      insert into gridex_brp_declaration_intake.issuer_representations(company_id, environment, issuer_key_id, legal_actor_id, purpose, legal_source_reference, legal_source_sha256, valid_from, valid_to)
      values (p_company_id, r.environment, v_brp, v_supplier, 'signed_contract_brp_declaration', v_reference, r.document_sha256, r.valid_from, r.valid_to);
    else
      -- Nyckeln som två personer i bolaget intygar kommer från nätägaren. Den används bara för att kontrollera kvitton.
      insert into gridex_network_registry_sources.issuer_keys(company_id, environment, network_actor_id, registry_version, legal_authority_reference, legal_authority_hash, receipt_signing_key, valid_from, valid_to)
      values (p_company_id, r.environment, r.network_actor_id, r.received_registry_version, v_reference, r.document_sha256, r.received_key, r.valid_from, r.valid_to) returning id into v_network;
      insert into gridex_network_registry_sources.representations(company_id, environment, issuer_key_id, network_actor_id, legal_authority_reference, legal_authority_hash, valid_from, valid_to)
      values (p_company_id, r.environment, v_network, r.network_actor_id, v_reference, r.document_sha256, r.valid_from, r.valid_to) returning id into v_representation;
    end if;
  end if;
  insert into gridex_source_authority.issuer_decisions(registration_id, company_id, approved, reason, contract_key_id, brp_key_id, network_key_id, network_representation_id, decided_by)
  values (r.id, p_company_id, p_approve, btrim(p_reason), v_contract, v_brp, v_network, v_representation, p_actor_user_id);
  insert into public.audit_logs(actor_user_id, company_id, entity_type, entity_id, action, metadata)
  values (p_actor_user_id, p_company_id, 'source_issuer_registration', r.id, case when p_approve then 'source_issuer.approved' else 'source_issuer.rejected' end,
    jsonb_build_object('purpose', r.purpose, 'environment', r.environment, 'documentSha256', r.document_sha256, 'reason', btrim(p_reason))
      || case when p_approve and r.purpose = 'network_registry' then jsonb_build_object('basis', 'Intygat av två personer i bolaget utifrån nätägarens handling', 'attestedBy', jsonb_build_array(r.registered_by, p_actor_user_id)) else '{}'::jsonb end);
end $$;

-- Återkallelse: utfärdarens nyckel slutar gälla, och därmed också de uppgifter som lämnats med den.
create function public.gridex_withdraw_source_issuer_v1(p_company_id uuid, p_actor_user_id uuid, p_registration_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare d gridex_source_authority.issuer_decisions%rowtype; v_reference text; v_hash text;
begin
  perform gridex_source_authority.require_actor_v1(p_company_id, p_actor_user_id, array['communication.write', 'customers.write', 'contracts.write']);
  if length(btrim(coalesce(p_reason, ''))) not between 3 and 4000 then raise exception 'source_statement_reason_required' using errcode = '22023'; end if;
  select * into d from gridex_source_authority.issuer_decisions where registration_id = p_registration_id and company_id = p_company_id and approved for update;
  if d.registration_id is null then raise exception 'source_statement_registration_missing' using errcode = 'P0002'; end if;
  if exists (select from gridex_source_authority.issuer_withdrawals where registration_id = d.registration_id) then return; end if;
  insert into gridex_source_authority.issuer_withdrawals(registration_id, company_id, reason, withdrawn_by) values (d.registration_id, p_company_id, btrim(p_reason), p_actor_user_id);
  v_reference := 'source_issuer_withdrawal:' || d.registration_id; v_hash := encode(sha256(convert_to(btrim(p_reason), 'UTF8')), 'hex');
  if d.contract_key_id is not null then insert into gridex_contract_source_intake.revocations(target_kind, target_id, source_reference, source_hash, actor_user_id, revoked_at) values ('key', d.contract_key_id, v_reference, v_hash, p_actor_user_id, clock_timestamp()); end if;
  if d.brp_key_id is not null then insert into gridex_brp_declaration_intake.issuer_revocations(target_kind, target_id, legal_source_reference, legal_source_sha256, created_at) values ('key', d.brp_key_id, v_reference, v_hash, clock_timestamp()); end if;
  if d.network_key_id is not null then insert into gridex_network_registry_sources.revocations(target_kind, target_id, source_reference, source_hash, revoked_at) values ('key', d.network_key_id, v_reference, v_hash, clock_timestamp()); end if;
  insert into public.audit_logs(actor_user_id, company_id, entity_type, entity_id, action, metadata)
  values (p_actor_user_id, p_company_id, 'source_issuer_registration', d.registration_id, 'source_issuer.withdrawn', jsonb_build_object('reason', btrim(p_reason)));
end $$;

create function public.gridex_register_balance_agreement_v1(p_company_id uuid, p_actor_user_id uuid, p_agreement jsonb) returns uuid
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare v_document bytea; v_id uuid; v_from date := (p_agreement->>'validFrom')::date; v_to date := nullif(p_agreement->>'validTo', '')::date;
begin
  perform gridex_source_authority.require_actor_v1(p_company_id, p_actor_user_id, array['communication.write', 'customers.write', 'contracts.write']);
  v_document := gridex_source_authority.document_v1(p_agreement);
  if (p_agreement->>'environment' in ('test', 'production')) is not true or coalesce(p_agreement->>'brpEdielId', '') !~ '^[0-9]{5}$' or v_from is null or v_to < v_from
     or length(btrim(coalesce(p_agreement->>'reference', ''))) not between 3 and 500 or nullif(p_agreement->>'documentName', '') is null then
    raise exception 'source_statement_balance_agreement_incomplete' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('balance-agreement:' || p_company_id || ':' || (p_agreement->>'environment'), 0));
  if exists (select from gridex_source_authority.balance_agreements where company_id = p_company_id and environment = p_agreement->>'environment'
      and daterange(valid_from, valid_to, '[]') && daterange(v_from, v_to, '[]') and registered_at > clock_timestamp() - interval '1 minute' and document_sha256 = encode(sha256(v_document), 'hex')) then
    raise exception 'source_statement_balance_agreement_already_registered' using errcode = '23505';
  end if;
  insert into gridex_source_authority.balance_agreements(company_id, environment, brp_ediel_id, reference, document_name, document, document_sha256, valid_from, valid_to, registered_by)
  values (p_company_id, p_agreement->>'environment', p_agreement->>'brpEdielId', btrim(p_agreement->>'reference'), left(p_agreement->>'documentName', 300), v_document, encode(sha256(v_document), 'hex'), v_from, v_to, p_actor_user_id)
  returning id into v_id;
  insert into public.audit_logs(actor_user_id, company_id, entity_type, entity_id, action, metadata)
  values (p_actor_user_id, p_company_id, 'balance_agreement', v_id, 'balance_agreement.registered', jsonb_build_object('environment', p_agreement->>'environment', 'brpEdielId', p_agreement->>'brpEdielId', 'documentSha256', encode(sha256(v_document), 'hex')));
  return v_id;
end $$;

-- Utdraget ur Ediels aktörsregister. Aktörerna ska redan vara kontrollerade i plattformens register; saknas de stoppar det här.
create function public.gridex_register_balance_registry_extract_v1(p_company_id uuid, p_actor_user_id uuid, p_extract jsonb) returns uuid
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare v_document bytea; v_id uuid; v_brp uuid; v_networks jsonb;
begin
  perform gridex_source_authority.require_actor_v1(p_company_id, p_actor_user_id, array['communication.write', 'customers.write', 'contracts.write']);
  v_document := gridex_source_authority.document_v1(p_extract);
  if (p_extract->>'environment' in ('test', 'production')) is not true or nullif(btrim(p_extract->>'registryVersion'), '') is null
     or length(btrim(coalesce(p_extract->>'sourceReference', ''))) not between 3 and 500 or nullif(p_extract->>'documentName', '') is null
     or jsonb_typeof(p_extract->'gridAreas') is distinct from 'array' or jsonb_array_length(p_extract->'gridAreas') not between 1 and 500 then
    raise exception 'source_statement_registry_extract_incomplete' using errcode = '22023';
  end if;
  select (array_agg(distinct a.id))[1] into v_brp from public.platform_market_actors a
    join public.platform_actor_identifiers i on i.actor_id = a.id and i.identifier_type = 'EdielId' and i.is_verified and i.identifier_value = p_extract->>'brpEdielId'
    join public.platform_actor_roles r on r.actor_id = a.id and r.actor_role = 'balance_responsible' and r.is_active
   where a.status = 'active' and a.match_status = 'verified' having count(distinct a.id) = 1;
  if v_brp is null then raise exception 'source_statement_balance_actor_not_verified' using errcode = '55000'; end if;
  -- Nätområdet och nätägaren kommer från bolagets egna mätpunkter, aldrig från formuläret.
  select jsonb_agg(jsonb_build_object('gridAreaCode', area.code, 'edielId', area.ediel_id, 'actorId', area.actor_id) order by area.code) into v_networks from (
    select distinct p.grid_area_code code, p.grid_owner_ediel_id ediel_id, a.id actor_id
      from public.metering_points p
      join public.platform_actor_identifiers i on i.identifier_type = 'EdielId' and i.is_verified and i.identifier_value = p.grid_owner_ediel_id
      join public.platform_market_actors a on a.id = i.actor_id and a.status = 'active' and a.match_status = 'verified'
      join public.platform_actor_roles r on r.actor_id = a.id and r.actor_role = 'grid_owner' and r.is_active
     where p.company_id = p_company_id and p_extract->'gridAreas' ? p.grid_area_code) area;
  if v_networks is null or exists (select from jsonb_array_elements_text(p_extract->'gridAreas') wanted where (select count(*) from jsonb_array_elements(v_networks) n where n->>'gridAreaCode' = wanted) <> 1) then
    raise exception 'source_statement_grid_area_not_verified' using errcode = '55000';
  end if;
  insert into gridex_source_authority.registry_extracts(company_id, environment, brp_actor_id, brp_ediel_id, networks, registry_version, source_reference, document_name, document, document_sha256, registered_by)
  values (p_company_id, p_extract->>'environment', v_brp, p_extract->>'brpEdielId', v_networks, btrim(p_extract->>'registryVersion'), btrim(p_extract->>'sourceReference'), left(p_extract->>'documentName', 300), v_document, encode(sha256(v_document), 'hex'), p_actor_user_id)
  returning id into v_id;
  insert into public.audit_logs(actor_user_id, company_id, entity_type, entity_id, action, metadata)
  values (p_actor_user_id, p_company_id, 'balance_registry_extract', v_id, 'balance_registry_extract.registered', jsonb_build_object('environment', p_extract->>'environment', 'brpEdielId', p_extract->>'brpEdielId', 'networks', v_networks, 'documentSha256', encode(sha256(v_document), 'hex')));
  return v_id;
end $$;

create function public.gridex_decide_balance_registry_extract_v1(p_company_id uuid, p_actor_user_id uuid, p_extract_id uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare e gridex_source_authority.registry_extracts%rowtype; v_network jsonb; v_now timestamptz := statement_timestamp(); v_ground uuid;
begin
  perform gridex_source_authority.require_actor_v1(p_company_id, p_actor_user_id, array['communication.write', 'customers.write', 'contracts.write', 'ediel.source.review']);
  select * into e from gridex_source_authority.registry_extracts where id = p_extract_id and company_id = p_company_id for update;
  if e.id is null then raise exception 'source_statement_registration_missing' using errcode = 'P0002'; end if;
  if e.registered_by = p_actor_user_id then raise exception 'source_statement_other_person_required' using errcode = '42501'; end if;
  if p_approve is null or length(btrim(coalesce(p_reason, ''))) not between 3 and 4000 then raise exception 'source_statement_reason_required' using errcode = '22023'; end if;
  if exists (select from gridex_source_authority.registry_extract_decisions where extract_id = e.id) then raise exception 'source_statement_already_decided' using errcode = '55000'; end if;
  insert into gridex_source_authority.registry_extract_decisions(extract_id, company_id, approved, reason, decided_by) values (e.id, p_company_id, p_approve, btrim(p_reason), p_actor_user_id);
  if p_approve then
    for v_network in select value from jsonb_array_elements(e.networks) loop
      -- Ett nytt utdrag ersätter det tidigare för samma nätområde och balansansvarig. Tiden är beslutets, så att den
      -- ordinarie prövningen nedan ser det nya underlaget direkt.
      insert into gridex_brp_changes.revocations(target_kind, target_id, source_reference, source_sha256, actor_user_id, revoked_at)
      select 'registry', g.id, 'balance_registry_extract:' || e.id, e.document_sha256, p_actor_user_id, v_now from gridex_brp_changes.registry_grounds g
       where g.company_id = p_company_id and g.environment = e.environment and g.dso_ediel_id = v_network->>'edielId' and g.grid_area_code = v_network->>'gridAreaCode' and g.brp_ediel_id = e.brp_ediel_id
         and not exists (select from gridex_brp_changes.revocations r where r.target_kind = 'registry' and r.target_id = g.id);
      insert into gridex_brp_changes.registry_grounds(company_id, environment, dso_actor_id, brp_actor_id, dso_ediel_id, brp_ediel_id, grid_area_code, registry_version, source_reference, source_sha256, registry_snapshot, approved_by, approved_at, valid_from)
      values (p_company_id, e.environment, (v_network->>'actorId')::uuid, e.brp_actor_id, v_network->>'edielId', e.brp_ediel_id, v_network->>'gridAreaCode', e.registry_version || ' (' || e.id || ')', e.source_reference, e.document_sha256,
        gridex_brp_changes.registry_snapshot_v1((v_network->>'actorId')::uuid, e.brp_actor_id), p_actor_user_id, v_now, v_now) returning id into v_ground;
      if gridex_brp_sources.registry_basis_v1(p_company_id, e.environment, v_network->>'edielId', v_network->>'gridAreaCode', e.brp_ediel_id, v_now, v_ground) is null then
        raise exception 'source_statement_registry_actor_changed' using errcode = '55000';
      end if;
    end loop;
  end if;
  insert into public.audit_logs(actor_user_id, company_id, entity_type, entity_id, action, metadata)
  values (p_actor_user_id, p_company_id, 'balance_registry_extract', e.id, case when p_approve then 'balance_registry_extract.approved' else 'balance_registry_extract.rejected' end, jsonb_build_object('environment', e.environment, 'reason', btrim(p_reason)));
end $$;

-- Kundens identitet och enda registrerade adress i dag; null när något saknas eller inte går att skicka.
create function gridex_source_authority.registered_customer_v1(p_company_id uuid, p_customer_id uuid) returns jsonb
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare k public.customers%rowtype; a public.customer_addresses%rowtype; v_count integer; v_name text; v_identity jsonb; v_masterdata jsonb; v_day date := (clock_timestamp() at time zone 'Etc/GMT-1')::date;
begin
  select * into k from public.customers where id = p_customer_id and company_id = p_company_id for share;
  select count(*) into v_count from public.customer_addresses where company_id = p_company_id and customer_id = p_customer_id and type = 'registered' and is_active and (moved_in_at is null or moved_in_at <= v_day) and (moved_out_at is null or v_day < moved_out_at);
  if k.id is null or v_count <> 1 then return null; end if;
  select * into a from public.customer_addresses where company_id = p_company_id and customer_id = p_customer_id and type = 'registered' and is_active and (moved_in_at is null or moved_in_at <= v_day) and (moved_out_at is null or v_day < moved_out_at) for share;
  v_identity := case when nullif(k.org_number, '') is not null then jsonb_build_object('id', public.gridex_normalize_swedish_identity(k.org_number, 'organization', v_day), 'qualifier', 'SE1', 'agency', '260')
    when nullif(k.personal_number, '') is not null then jsonb_build_object('id', public.gridex_normalize_swedish_identity(k.personal_number, 'person', v_day), 'qualifier', 'SE2', 'agency', '260') end;
  v_name := coalesce(nullif(k.company_name, ''), nullif(k.full_name, ''), nullif(k.name, ''));
  v_masterdata := jsonb_build_object('nameParts', case when length(v_name) <= 35 then jsonb_build_array(v_name) when length(v_name) <= 70 then jsonb_build_array(substr(v_name, 1, 35), substr(v_name, 36)) else '[]'::jsonb end,
    'streetParts', case when nullif(a.street_2, '') is null then jsonb_build_array(coalesce(a.street_1, '')) else jsonb_build_array(coalesce(a.street_1, ''), a.street_2) end, 'postalCode', a.postal_code, 'city', a.city, 'country', a.country);
  if gridex_customer_masterdata.identity_v1(v_identity) is not true or gridex_customer_masterdata.literal_masterdata_v1(v_masterdata) is not true then return null; end if;
  return jsonb_build_object('customerIdentity', v_identity, 'endUserMasterdata', v_masterdata);
end $$;

/* Kundens tidigare uppgift upphör i samma stund som granskaren godkänner ersättaren. Avslås ersättaren gäller den tidigare.
   Triggern körs före den ordinarie överlappskontrollen, som är oförändrad: en senare lämnad uppgift ersätts aldrig av en äldre. */
create function gridex_source_authority.replace_masterdata_on_approval_v1() returns trigger
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare v_request gridex_source_authority.masterdata_replacements%rowtype;
begin
  select m.* into v_request from gridex_source_authority.masterdata_replacements m join gridex_contract_source_intake.artifacts a on a.id = m.artifact_id and a.company_id = m.company_id
   where a.target_id = new.id and m.company_id = new.company_id;
  if v_request.artifact_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('customer-masterdata:' || new.company_id || ':' || new.customer_id, 0));
  with replaced as (
    insert into gridex_customer_masterdata.revocations(declaration_id, source_reference, source_sha256, actor_user_id, revoked_at)
    select d.id, 'replaced_by_company_statement:' || new.id, new.source_sha256, new.approved_by, new.approved_at from gridex_customer_masterdata.signed_declarations d
     where d.company_id = new.company_id and d.customer_id = new.customer_id and d.environment = new.environment and d.valid_from <= new.valid_from
       and not exists (select from gridex_customer_masterdata.revocations x where x.declaration_id = d.id)
    returning declaration_id)
  insert into public.audit_logs(actor_user_id, company_id, entity_type, entity_id, action, metadata)
  select new.approved_by, new.company_id, 'customer_masterdata_declaration', declaration_id, 'company_source_statement.replaced', jsonb_build_object('replacedBy', new.id, 'requestedBy', v_request.requested_by, 'environment', new.environment) from replaced;
  return new;
end $$;
create trigger customer_masterdata_a_replace_previous before insert on gridex_customer_masterdata.signed_declarations for each row execute function gridex_source_authority.replace_masterdata_on_approval_v1();

/* Den behöriga personen lämnar en uppgift för ett avtal. Uppgiften arkiveras i den vanliga mottagningen och gäller först
   när en annan person har granskat den där. */
create function public.gridex_submit_own_source_statement_v1(p_company_id uuid, p_actor_user_id uuid, p_contract_id uuid, p_environment text, p_statement jsonb) returns jsonb
language plpgsql security definer set search_path = 'pg_catalog' as $$
declare
  v_kind text := p_statement->>'kind'; v_intake_kind text; v_contract public.customer_contracts%rowtype; v_issuer record; v_scope jsonb; v_claims jsonb; v_basis jsonb; v_packet bytea; v_signature text;
  v_at timestamptz; v_receipt_id uuid := gen_random_uuid(); v_previous uuid; v_representation uuid; v_agreement gridex_source_authority.balance_agreements%rowtype; v_ground uuid; v_count integer; v_selector jsonb; v_start date; v_old gridex_customer_masterdata.signed_declarations%rowtype;
begin
  perform gridex_source_authority.require_actor_v1(p_company_id, p_actor_user_id, array['communication.write', 'customers.write', 'contracts.write']);
  if (p_environment in ('test', 'production')) is not true or (v_kind in ('requested_method', 'customer_masterdata', 'balance_responsible')) is not true then raise exception 'source_statement_kind_required' using errcode = '22023'; end if;
  select * into v_contract from public.customer_contracts where id = p_contract_id and company_id = p_company_id for share;
  if v_contract.id is null then raise exception 'source_statement_contract_missing' using errcode = 'P0002'; end if;
  -- Bara den namngivna personens eget, godkända och gällande bemyndigande räknas.
  select r.*, d.contract_key_id, d.brp_key_id into v_issuer from gridex_source_authority.issuer_registrations r join gridex_source_authority.issuer_decisions d on d.registration_id = r.id and d.approved
   where r.company_id = p_company_id and r.environment = p_environment and r.purpose = 'own_statements' and r.representative_user_id = p_actor_user_id
     and r.valid_from <= clock_timestamp() and r.valid_to > clock_timestamp() and not exists (select from gridex_source_authority.issuer_withdrawals w where w.registration_id = r.id)
   order by r.valid_to desc, r.id limit 1;
  if v_issuer.id is null then raise exception 'source_statement_issuer_required' using errcode = '42501'; end if;

  if v_kind = 'balance_responsible' then
    v_start := coalesce(nullif(p_statement->>'startDate', '')::date, (clock_timestamp() at time zone 'Europe/Stockholm')::date);
    -- Det senast registrerade avtalet som gäller startdagen.
    select * into v_agreement from gridex_source_authority.balance_agreements where company_id = p_company_id and environment = p_environment and valid_from <= v_start and (valid_to is null or valid_to >= v_start) order by registered_at desc, id limit 1;
    if v_agreement.id is null then raise exception 'source_statement_balance_agreement_required' using errcode = '55000'; end if;
    select count(*), (array_agg(g.id))[1] into v_count, v_ground from gridex_brp_changes.registry_grounds g join public.metering_points p on p.id = v_contract.metering_point_id and p.company_id = p_company_id
     where g.company_id = p_company_id and g.environment = p_environment and g.dso_ediel_id = p.grid_owner_ediel_id and g.grid_area_code = p.grid_area_code and g.brp_ediel_id = v_agreement.brp_ediel_id
       and g.valid_from <= clock_timestamp() and (g.valid_to is null or g.valid_to > clock_timestamp()) and not exists (select from gridex_brp_changes.revocations x where x.target_kind = 'registry' and x.target_id = g.id);
    if v_count <> 1 then raise exception 'source_statement_registry_extract_required' using errcode = '55000'; end if;
    v_selector := jsonb_build_object('environment', p_environment, 'contractId', p_contract_id, 'registryGroundId', v_ground, 'identityAgency', '9');
    v_scope := public.ediel_signed_brp_declaration_scope_v1(p_company_id, p_actor_user_id, v_selector || jsonb_build_object('agreementHash', v_contract.document_sha256));
    if v_scope->>'status' is distinct from 'scope_available' then raise exception 'source_statement_contract_not_ready' using errcode = '55000'; end if;
    v_at := clock_timestamp();
    v_packet := convert_to(jsonb_build_object('format', 'ediel_signed_brp_declaration_receipt_v1', 'purpose', 'signed_contract_brp_declaration', 'companyId', p_company_id, 'environment', p_environment,
      'issuerCode', 'COMPANY-' || v_issuer.id, 'receiptId', v_receipt_id, 'issuerLegalReference', v_issuer.authority_reference || ' (' || v_issuer.id || ')', 'representationLegalReference', v_issuer.authority_reference || ' (' || v_issuer.id || ')',
      'claimsHash', v_scope->>'claimsHash', 'agreementHash', v_contract.document_sha256, 'sourceHash', v_agreement.document_sha256, 'sourceReference', v_agreement.reference || ' (' || v_agreement.id || ')', 'sourceVersion', v_receipt_id::text,
      'issuedAt', v_at, 'expiresAt', v_issuer.valid_to)::text, 'UTF8');
    select encode(gridex_requested_changes.receipt_hmac_sha256_v1(v_packet, k.signing_key), 'hex') into strict v_signature from gridex_brp_declaration_intake.issuer_keys k where k.id = v_issuer.brp_key_id;
    select id into strict v_representation from gridex_brp_declaration_intake.issuer_representations where issuer_key_id = v_issuer.brp_key_id and purpose = 'signed_contract_brp_declaration';
    v_basis := public.ediel_archive_signed_brp_declaration_v1(p_company_id, p_actor_user_id, v_selector || jsonb_build_object('agreementBase64', p_statement->>'agreementBase64', 'sourceBase64', replace(encode(v_agreement.document, 'base64'), E'\n', ''),
      'sourceReference', v_agreement.reference || ' (' || v_agreement.id || ')', 'sourceVersion', v_receipt_id::text,
      'issuerReceipt', jsonb_build_object('keyId', v_issuer.brp_key_id, 'representationId', v_representation, 'payloadBase64', replace(encode(v_packet, 'base64'), E'\n', ''), 'signatureHex', v_signature)));
    if (v_basis->>'issuerQualified')::boolean is not true then raise exception 'source_statement_not_accepted' using errcode = '55000'; end if;
  else
    v_intake_kind := case v_kind when 'requested_method' then 'contract_requested_method' else 'masterdata_declaration' end;
    if v_kind = 'requested_method' then
      if gridex_metering_method_changes.requested_method_supported_v1(p_statement->>'requestedMethod') is not true then raise exception 'source_statement_method_required' using errcode = '22023'; end if;
      select d.id into v_previous from gridex_metering_method_changes.contract_request_declarations d where d.company_id = p_company_id and d.environment = p_environment and d.contract_id = p_contract_id
        and not exists (select from gridex_metering_method_changes.contract_request_declarations child where child.previous_declaration_id = d.id) order by d.approved_at desc limit 1;
      v_claims := jsonb_build_object('previousDeclarationId', v_previous, 'requestedMethod', p_statement->>'requestedMethod');
    else
      -- Uppgifterna läses ur kundregistret som de är i dag, aldrig ur formuläret, med samma form som meddelandet kräver.
      -- Ändringar som nätägaren senare bekräftar läggs på av den ordinarie läsningen.
      v_basis := gridex_source_authority.registered_customer_v1(p_company_id, v_contract.customer_id);
      if v_basis is null then raise exception 'source_statement_customer_address_required' using errcode = '55000'; end if;
      select d.* into v_old from gridex_customer_masterdata.signed_declarations d where d.company_id = p_company_id and d.customer_id = v_contract.customer_id and d.environment = p_environment
        and (d.valid_to is null or d.valid_to > clock_timestamp()) and not exists (select from gridex_customer_masterdata.revocations x where x.declaration_id = d.id) order by d.approved_at desc limit 1;
      if v_old.id is not null then
        if v_old.customer_identity = v_basis->'customerIdentity' and v_old.end_user_masterdata = v_basis->'endUserMasterdata' and gridex_contract_source_intake.current_v1(p_company_id, 'masterdata_declaration', v_old.id) is true then raise exception 'source_statement_customer_already_current' using errcode = '55000'; end if;
        -- Den äldre upphör bara när personen uttryckligen ersätter den, och först när en granskare har godkänt den nya.
        if (p_statement->>'replacePrevious')::boolean is not true then raise exception 'source_statement_customer_replace_required' using errcode = '55000'; end if;
      end if;
      v_claims := jsonb_build_object('customerIdentity', v_basis->'customerIdentity', 'endUserMasterdata', v_basis->'endUserMasterdata', 'validFrom', clock_timestamp(), 'validTo', null);
    end if;
    v_claims := v_claims || jsonb_build_object('sourceReference', 'Bolagets uppgift ' || v_receipt_id || ', avtal ' || coalesce(nullif(v_contract.contract_number, ''), v_contract.id::text), 'sourceVersion', '1');
    begin
      v_scope := gridex_contract_source_intake.scope_v1(p_company_id, p_contract_id, p_environment, v_intake_kind);
    exception when raise_exception then
      if sqlerrm = 'contract_intake_current_company_network_source_required' then raise exception 'source_statement_network_registry_required' using errcode = '55000'; end if;
      raise exception 'source_statement_contract_not_ready' using errcode = '55000', detail = sqlerrm;
    end;
    v_at := clock_timestamp();
    select id into strict v_representation from gridex_contract_source_intake.representations where issuer_key_id = v_issuer.contract_key_id and kind = v_intake_kind;
    v_packet := convert_to(jsonb_build_object('agreementHash', v_scope->>'agreementHash', 'claims', v_claims, 'expiresAt', v_issuer.valid_to, 'format', 'ediel_contract_original_source_v1', 'issuedAt', v_at, 'issuerCode', 'COMPANY-' || v_issuer.id,
      'legalAuthorityReference', v_issuer.authority_reference || ' (' || v_issuer.id || ')', 'nativeScope', v_scope, 'purpose', (select purpose from gridex_contract_source_intake.kinds where kind = v_intake_kind), 'receiptId', v_receipt_id,
      'representationReference', v_issuer.authority_reference || ' (' || v_issuer.id || ')')::text, 'UTF8');
    select encode(gridex_requested_changes.receipt_hmac_sha256_v1(v_packet, k.signing_key), 'hex') into strict v_signature from gridex_contract_source_intake.issuer_keys k where k.id = v_issuer.contract_key_id;
    v_basis := public.ediel_archive_contract_original_source_v1(p_company_id, p_actor_user_id, p_contract_id, p_environment, v_intake_kind, jsonb_build_object('agreementBase64', p_statement->>'agreementBase64', 'issuerKeyId', v_issuer.contract_key_id,
      'representationId', v_representation, 'signatureHex', v_signature, 'sourceBase64', replace(encode(v_packet, 'base64'), E'\n', '')));
    if v_basis->'missing' is distinct from '["independent_current_source_review"]'::jsonb then raise exception 'source_statement_not_accepted' using errcode = '55000', detail = (v_basis->'missing')::text; end if;
    if v_old.id is not null then
      insert into gridex_source_authority.masterdata_replacements(artifact_id, company_id, replaced_declaration_id, requested_by) values ((v_basis->>'artifactId')::uuid, p_company_id, v_old.id, p_actor_user_id);
    end if;
  end if;
  insert into public.audit_logs(actor_user_id, company_id, entity_type, entity_id, action, metadata)
  values (p_actor_user_id, p_company_id, 'company_source_statement', (v_basis->>'artifactId')::uuid, 'company_source_statement.submitted',
    jsonb_build_object('kind', v_kind, 'environment', p_environment, 'contractId', p_contract_id, 'issuerRegistrationId', v_issuer.id, 'requestedMethod', p_statement->>'requestedMethod', 'balanceAgreementId', v_agreement.id, 'replacesDeclarationId', v_old.id));
  return jsonb_build_object('artifactId', v_basis->>'artifactId', 'kind', v_kind);
end $$;

-- Läget för sidan: registreringar, dokument och de avtal som väntar på byte. Inga nycklar och inga kunduppgifter utöver nummer.
create function public.gridex_source_statement_overview_v1(p_company_id uuid, p_environment text) returns jsonb
language sql volatile security definer set search_path = 'pg_catalog' as $$
  select jsonb_build_object(
    'reviewers', coalesce((select jsonb_agg(distinct jsonb_build_object('userId', u.user_id, 'permission', u.permission_key)) from public.user_permissions u
      where u.company_id = p_company_id and u.permission_key in ('ediel.source.review', 'ediel.network_registry.review') and u.effect = 'allow' and u.status = 'active' and u.is_active), '[]'),
    'networks', coalesce((select jsonb_agg(distinct jsonb_build_object('actorId', a.id, 'name', a.name, 'edielId', p.grid_owner_ediel_id, 'gridAreaCode', p.grid_area_code,
        'registrySourceCurrent', gridex_network_registry_sources.network_for_company_v1(p_company_id, p.grid_owner_ediel_id, p_environment)->>'status' is not distinct from 'authorized')) from public.metering_points p
      join public.platform_actor_identifiers i on i.identifier_type = 'EdielId' and i.is_verified and i.identifier_value = p.grid_owner_ediel_id
      join public.platform_market_actors a on a.id = i.actor_id and a.status = 'active' and a.match_status = 'verified'
      where p.company_id = p_company_id and p.grid_area_code is not null), '[]'),
    'issuers', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'purpose', r.purpose, 'representativeUserId', r.representative_user_id, 'networkName', a.name, 'authorityReference', r.authority_reference, 'documentName', r.document_name,
        'validFrom', r.valid_from, 'validTo', r.valid_to, 'registeredBy', r.registered_by, 'registeredAt', r.registered_at, 'approved', d.approved, 'decidedBy', d.decided_by, 'decidedAt', d.decided_at, 'reason', d.reason,
        'networkKeyId', d.network_key_id, 'networkRepresentationId', d.network_representation_id, 'withdrawnAt', w.withdrawn_at) order by r.registered_at desc)
      from gridex_source_authority.issuer_registrations r left join gridex_source_authority.issuer_decisions d on d.registration_id = r.id left join gridex_source_authority.issuer_withdrawals w on w.registration_id = r.id
      left join public.platform_market_actors a on a.id = r.network_actor_id where r.company_id = p_company_id and r.environment = p_environment), '[]'),
    'balanceAgreements', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'brpEdielId', b.brp_ediel_id, 'reference', b.reference, 'documentName', b.document_name, 'validFrom', b.valid_from, 'validTo', b.valid_to, 'registeredBy', b.registered_by, 'registeredAt', b.registered_at) order by b.registered_at desc)
      from gridex_source_authority.balance_agreements b where b.company_id = p_company_id and b.environment = p_environment), '[]'),
    'registryExtracts', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'brpEdielId', e.brp_ediel_id, 'networks', e.networks, 'registryVersion', e.registry_version, 'sourceReference', e.source_reference, 'documentName', e.document_name, 'registeredBy', e.registered_by, 'registeredAt', e.registered_at,
        'approved', d.approved, 'decidedBy', d.decided_by, 'decidedAt', d.decided_at) order by e.registered_at desc)
      from gridex_source_authority.registry_extracts e left join gridex_source_authority.registry_extract_decisions d on d.extract_id = e.id where e.company_id = p_company_id and e.environment = p_environment), '[]'),
    'contracts', coalesce((select jsonb_agg(row.item order by row.start_date nulls last, row.id) from (
      select distinct on (c.id) c.id, s.requested_start_date start_date, jsonb_build_object('contractId', c.id, 'contractNumber', c.contract_number, 'customerId', c.customer_id, 'customerNumber', k.customer_number, 'startDate', s.requested_start_date,
        'gridAreaCode', p.grid_area_code, 'gridOwnerEdielId', p.grid_owner_ediel_id,
        'requestedMethod', case when exists (select from gridex_metering_method_changes.contract_request_declarations d where d.company_id = c.company_id and d.environment = p_environment and d.contract_id = c.id and gridex_contract_source_intake.current_v1(p_company_id, 'contract_requested_method', d.id)) then 'reviewed'
          when own.method is not null then 'waiting' else 'missing' end, 'requestedMethodArtifactId', own.method,
        'customerMasterdata', case when exists (select from gridex_customer_masterdata.signed_declarations d where d.company_id = c.company_id and d.environment = p_environment and d.customer_id = c.customer_id and not exists (select from gridex_customer_masterdata.revocations x where x.declaration_id = d.id) and gridex_contract_source_intake.current_v1(p_company_id, 'masterdata_declaration', d.id)) then 'reviewed'
          when own.masterdata is not null then 'waiting' else 'missing' end, 'customerMasterdataArtifactId', own.masterdata,
        'balanceResponsible', case when exists (select from gridex_brp_sources.contract_declarations d where d.company_id = c.company_id and d.environment = p_environment and d.contract_id = c.id and not exists (select from gridex_brp_sources.contract_revocations x where x.declaration_id = d.id) and gridex_brp_declaration_intake.origin_current_v1(p_company_id, d.id)) then 'reviewed'
          when own.brp is not null then 'waiting' else 'missing' end, 'balanceResponsibleArtifactId', own.brp) item
      from public.supplier_switch_requests s
      join public.customer_contracts c on c.company_id = s.company_id and c.id = coalesce(s.customer_contract_id, s.contract_id) and c.status in ('signed', 'active')
      join public.customers k on k.id = c.customer_id and k.company_id = c.company_id
      left join public.metering_points p on p.id = c.metering_point_id and p.company_id = c.company_id
      left join lateral (select
        (select a.id from gridex_contract_source_intake.artifacts a where a.company_id = c.company_id and a.environment = p_environment and a.contract_id = c.id and a.kind = 'contract_requested_method' and not exists (select from gridex_contract_source_intake.reviews v where v.artifact_id = a.id and v.outcome in ('approved', 'rejected')) order by a.captured_at desc limit 1) method,
        (select a.id from gridex_contract_source_intake.artifacts a join public.customer_contracts own_contract on own_contract.id = a.contract_id where a.company_id = c.company_id and a.environment = p_environment and own_contract.customer_id = c.customer_id and a.kind = 'masterdata_declaration' and not exists (select from gridex_contract_source_intake.reviews v where v.artifact_id = a.id and v.outcome in ('approved', 'rejected')) order by a.captured_at desc limit 1) masterdata,
        (select a.id from gridex_brp_declaration_intake.artifacts a where a.company_id = c.company_id and a.environment = p_environment and a.contract_id = c.id and not exists (select from gridex_brp_declaration_intake.reviews v where v.artifact_id = a.id and v.decision in ('approved', 'rejected')) and not exists (select from gridex_brp_declaration_intake.artifact_revocations x where x.artifact_id = a.id) order by a.id desc limit 1) brp) own on true
      where s.company_id = p_company_id and s.submitted_at is null and s.status not in ('completed', 'rejected', 'failed', 'cancellation_requested', 'cancellation_sent', 'cancelled_before_start')
      order by c.id, s.requested_start_date) row), '[]'))
$$;

create function public.gridex_read_source_authority_document_v1(p_company_id uuid, p_document_id uuid) returns jsonb
language sql stable security definer set search_path = 'pg_catalog' as $$
  select jsonb_build_object('name', document_name, 'base64', replace(encode(document, 'base64'), E'\n', '')) from (
    select document_name, document from gridex_source_authority.issuer_registrations where id = p_document_id and company_id = p_company_id
    union all select document_name, document from gridex_source_authority.balance_agreements where id = p_document_id and company_id = p_company_id
    union all select document_name, document from gridex_source_authority.registry_extracts where id = p_document_id and company_id = p_company_id) d
$$;

revoke all on all functions in schema gridex_source_authority from public, anon, authenticated, service_role;
do $$
declare f regprocedure;
begin
  foreach f in array array[
    'public.gridex_set_source_reviewer_v1(uuid,uuid,uuid,text,boolean,text)', 'public.gridex_register_source_issuer_v1(uuid,uuid,jsonb)', 'public.gridex_decide_source_issuer_v1(uuid,uuid,uuid,boolean,text)', 'public.gridex_withdraw_source_issuer_v1(uuid,uuid,uuid,text)',
    'public.gridex_register_balance_agreement_v1(uuid,uuid,jsonb)', 'public.gridex_register_balance_registry_extract_v1(uuid,uuid,jsonb)', 'public.gridex_decide_balance_registry_extract_v1(uuid,uuid,uuid,boolean,text)',
    'public.gridex_submit_own_source_statement_v1(uuid,uuid,uuid,text,jsonb)']::regprocedure[] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.gridex_source_statement_overview_v1(uuid,text)', 'public.gridex_read_source_authority_document_v1(uuid,uuid)']::regprocedure[] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

commit;
