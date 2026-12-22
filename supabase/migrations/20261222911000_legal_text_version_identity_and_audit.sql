-- AVT-001, 002, 007, 008: ett sparat villkor är en bestämd version, inte "någon
-- rad med samma text".
--
-- Tidigare letade create-funktionerna upp en rad med samma innehållshash och
-- lämnade tillbaka den, även när raden var ett utkast och anropet gällde
-- publicering, eller hade ett annat sätt (tillägg/ersättning) eller en annan
-- etikett. Samma standardtext i två delar stoppades av en global unik hash.
-- Revisionsraden skrevs av appen efteråt och kunde utebli utan att det märktes.
--
-- Nu: versionen är bolag/avtalsdel + etikett, hashen är bara ett kvitto på
-- innehållet, publicering sker uttryckligen, och ändring och revision ligger i
-- samma transaktion. Redan sparade rader och låsta paket ändras inte.
--
-- Samma index, felkoder och meddelanden som i PR #1537 (20261217201500), så
-- filerna kan köras i valfri ordning. Körs #1537 efter den här måste den här
-- filens gridex_create_tenant_legal_override gälla, annars faller revisionen bort.
set lock_timeout = '5s';
set statement_timeout = '60s';

do $identity$
declare
  v_key name;
begin
  select c.conname into v_key from pg_constraint c
  where c.conrelid = 'public.tenant_legal_overrides'::regclass and c.contype = 'u'
    and (select array_agg(a.attname::text order by k.pos)
         from unnest(c.conkey) with ordinality as k(num, pos)
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num)
        = array['company_id', 'module_key', 'content_sha256'];
  if v_key is not null then
    execute format('alter table public.tenant_legal_overrides drop constraint %I', v_key);
  end if;

  v_key := null;
  select c.conname into v_key from pg_constraint c
  where c.conrelid = 'public.legal_template_versions'::regclass and c.contype = 'u'
    and (select array_agg(a.attname::text order by k.pos)
         from unnest(c.conkey) with ordinality as k(num, pos)
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num)
        = array['content_sha256'];
  if v_key is not null then
    execute format('alter table public.legal_template_versions drop constraint %I', v_key);
  end if;
end $identity$;

create unique index if not exists tenant_legal_override_revision_identity
  on public.tenant_legal_overrides (company_id, module_key, version_label, legal_mode, content_sha256);
create index if not exists legal_template_versions_content_sha256_idx
  on public.legal_template_versions (content_sha256);

-- One audit row per change, written by the same transaction as the change.
create or replace function public.gridex_legal_text_audit_v1(
  p_company_id uuid, p_resource_type text, p_resource_id uuid, p_action text, p_actor uuid,
  p_previous_status text, p_new_status text, p_metadata jsonb)
returns void language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
begin
  insert into public.audit_logs(company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_company_id, p_actor, case when p_actor is null then 'system' else 'user' end,
    case when p_actor is null then 'legal_text_versions' end,
    p_resource_type, p_resource_id::text, p_action,
    case when p_previous_status is null then null else jsonb_build_object('status', p_previous_status) end,
    jsonb_build_object('status', p_new_status) || coalesce(p_metadata, '{}'::jsonb),
    jsonb_build_object('source', 'legal_text_rpc'),
    gen_random_uuid()::text, p_resource_type || ':' || p_resource_id::text,
    p_resource_type, p_resource_id::text, p_previous_status, p_new_status);
end $$;
revoke all on function public.gridex_legal_text_audit_v1(uuid, text, uuid, text, uuid, text, text, jsonb)
  from public, anon, authenticated;

create or replace function public.gridex_publish_tenant_legal_override(
  p_company_id uuid, p_override_id uuid, p_actor_user_id uuid default null)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_row public.tenant_legal_overrides%rowtype;
begin
  select * into v_row from public.tenant_legal_overrides
  where id = p_override_id and company_id = p_company_id for update;
  if found and v_row.status = 'published' and v_row.locked_at is not null then
    return p_override_id;
  end if;
  if not found or v_row.locked_at is not null or v_row.status not in ('draft', 'submitted', 'approved') then
    raise exception using errcode = '55000', message = 'tenant_legal_override_not_publishable';
  end if;
  update public.tenant_legal_overrides
  set status = 'published', submitted_at = coalesce(submitted_at, now()), reviewed_at = now(),
      reviewed_by = p_actor_user_id, locked_at = now()
  where id = p_override_id;
  perform public.gridex_legal_text_audit_v1(p_company_id, 'tenant_legal_overrides', p_override_id,
    'TENANT_LEGAL_OVERRIDE_PUBLISHED', p_actor_user_id, v_row.status, 'published',
    jsonb_build_object('module_key', v_row.module_key, 'version_label', v_row.version_label,
      'legal_mode', v_row.legal_mode, 'content_sha256', v_row.content_sha256));
  return p_override_id;
end $$;

create or replace function public.gridex_create_tenant_legal_override(
  p_company_id uuid, p_module_key text, p_legal_mode text, p_version_label text, p_title text, p_body text,
  p_publish boolean default false, p_actor_user_id uuid default null)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_version text := nullif(btrim(p_version_label), '');
  v_hash text;
  v_existing public.tenant_legal_overrides%rowtype;
begin
  if p_company_id is null or nullif(btrim(p_module_key), '') is null
     or nullif(btrim(p_title), '') is null or nullif(btrim(p_body), '') is null then
    raise exception using errcode = '22023', message = 'company_module_title_body_required';
  end if;
  if p_legal_mode is null or p_legal_mode not in ('addendum', 'replacement') then
    raise exception using errcode = '22023', message = 'invalid_tenant_legal_mode';
  end if;
  if not exists (select 1 from public.companies where id = p_company_id) then
    raise exception using errcode = 'P0002', message = 'company_not_found';
  end if;
  if not exists (select 1 from public.legal_templates where module_key = p_module_key and status = 'active') then
    raise exception using errcode = 'P0002', message = 'canonical_legal_module_not_found';
  end if;
  if v_version is null or p_publish is null then
    raise exception using errcode = '22023', message = 'tenant_legal_version_required';
  end if;
  v_hash := encode(sha256(convert_to(btrim(p_title) || E'\n' || p_body, 'UTF8')), 'hex');

  -- Two simultaneous saves of the same company and module wait for each other.
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':' || p_module_key, 0));

  -- Same label: it is the same version (retry), or a conflict. Never another row.
  select * into v_existing from public.tenant_legal_overrides
  where company_id = p_company_id and module_key = p_module_key
    and coalesce(version_label, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD-HH24MISS')) = v_version
  order by (legal_mode = p_legal_mode and title = btrim(p_title) and body = p_body) desc, created_at desc, id desc
  limit 1 for update;
  if found then
    if v_existing.title <> btrim(p_title) or v_existing.body <> p_body or v_existing.legal_mode <> p_legal_mode then
      raise exception using errcode = '23505', message = 'tenant_legal_version_conflict';
    end if;
    if p_publish and v_existing.status = 'published' and v_existing.locked_at is not null then
      return v_existing.id;
    end if;
    if v_existing.status <> 'draft' or v_existing.locked_at is not null then
      raise exception using errcode = '55000', message = 'tenant_legal_version_not_reusable';
    end if;
    if p_publish then
      return public.gridex_publish_tenant_legal_override(p_company_id, v_existing.id, p_actor_user_id);
    end if;
    return v_existing.id;
  end if;

  insert into public.tenant_legal_overrides(
    company_id, module_key, legal_mode, version_label, title, body, content_sha256, status, created_by)
  values (p_company_id, p_module_key, p_legal_mode, v_version, btrim(p_title), p_body, v_hash, 'draft', p_actor_user_id)
  returning id into v_id;
  perform public.gridex_legal_text_audit_v1(p_company_id, 'tenant_legal_overrides', v_id,
    'TENANT_LEGAL_OVERRIDE_CREATED', p_actor_user_id, null, 'draft',
    jsonb_build_object('module_key', p_module_key, 'version_label', v_version, 'legal_mode', p_legal_mode,
      'content_sha256', v_hash));
  if p_publish then
    return public.gridex_publish_tenant_legal_override(p_company_id, v_id, p_actor_user_id);
  end if;
  return v_id;
end $$;

-- The archive functions had no actor, so the audit row could not say who did it.
drop function if exists public.gridex_archive_draft_tenant_legal_override(uuid, uuid);
create or replace function public.gridex_archive_draft_tenant_legal_override(
  p_company_id uuid, p_override_id uuid, p_actor_user_id uuid default null)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_row public.tenant_legal_overrides%rowtype;
begin
  select * into v_row from public.tenant_legal_overrides
  where id = p_override_id and company_id = p_company_id for update;
  if not found or v_row.locked_at is not null
     or v_row.status not in ('draft', 'submitted', 'approved', 'rejected') then
    raise exception using errcode = '55000', message = 'published_tenant_legal_override_is_immutable';
  end if;
  update public.tenant_legal_overrides set status = 'archived' where id = p_override_id;
  perform public.gridex_legal_text_audit_v1(p_company_id, 'tenant_legal_overrides', p_override_id,
    'TENANT_LEGAL_OVERRIDE_DRAFT_ARCHIVED', p_actor_user_id, v_row.status, 'archived',
    jsonb_build_object('module_key', v_row.module_key, 'version_label', v_row.version_label));
  return p_override_id;
end $$;

create or replace function public.gridex_publish_legal_template_version(
  p_version_id uuid, p_actor_user_id uuid default null)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_row public.legal_template_versions%rowtype;
begin
  select * into v_row from public.legal_template_versions where id = p_version_id for update;
  if found and v_row.status = 'published' and v_row.locked_at is not null then
    return p_version_id;
  end if;
  if not found or v_row.locked_at is not null or v_row.status not in ('draft', 'review') then
    raise exception using errcode = '55000', message = 'legal_template_version_not_publishable';
  end if;
  update public.legal_template_versions
  set status = 'published', reviewed_by = p_actor_user_id, reviewed_at = now(), published_at = now(), locked_at = now()
  where id = p_version_id;
  perform public.gridex_legal_text_audit_v1(null, 'legal_template_versions', p_version_id,
    'CANONICAL_LEGAL_TEMPLATE_PUBLISHED', p_actor_user_id, v_row.status, 'published',
    jsonb_build_object('legal_template_id', v_row.legal_template_id, 'version_number', v_row.version_number,
      'version_label', v_row.version_label, 'content_sha256', v_row.content_sha256));
  return p_version_id;
end $$;

create or replace function public.gridex_create_legal_template_version(
  p_module_key text, p_version_label text, p_title text, p_body text,
  p_publish boolean default false, p_actor_user_id uuid default null)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_template_id uuid;
  v_version_id uuid;
  v_number integer;
  v_label text := nullif(btrim(p_version_label), '');
  v_hash text;
  v_variables text[];
  v_existing public.legal_template_versions%rowtype;
begin
  if nullif(btrim(p_module_key), '') is null or nullif(btrim(p_title), '') is null or nullif(btrim(p_body), '') is null then
    raise exception using errcode = '22023', message = 'module_title_body_required';
  end if;
  select id into v_template_id from public.legal_templates where module_key = p_module_key and status = 'active';
  if v_template_id is null then
    raise exception using errcode = 'P0002', message = 'canonical_legal_module_not_found';
  end if;
  if p_publish is null then
    raise exception using errcode = '22023', message = 'legal_template_version_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('legal_template:' || v_template_id::text, 0));
  select coalesce(max(version_number), 0) + 1 into v_number
  from public.legal_template_versions where legal_template_id = v_template_id;
  v_label := coalesce(v_label, v_number::text);

  select * into v_existing from public.legal_template_versions
  where legal_template_id = v_template_id and coalesce(version_label, version_number::text) = v_label
  order by (title = btrim(p_title) and body = p_body) desc, version_number desc limit 1 for update;
  if found then
    if v_existing.title <> btrim(p_title) or v_existing.body <> p_body then
      raise exception using errcode = '23505', message = 'legal_template_version_conflict';
    end if;
    if p_publish and v_existing.status = 'published' and v_existing.locked_at is not null then
      return v_existing.id;
    end if;
    if v_existing.status not in ('draft', 'review') or v_existing.locked_at is not null then
      raise exception using errcode = '55000', message = 'legal_template_version_not_reusable';
    end if;
    if p_publish then
      return public.gridex_publish_legal_template_version(v_existing.id, p_actor_user_id);
    end if;
    return v_existing.id;
  end if;

  v_hash := encode(sha256(convert_to(btrim(p_title) || E'\n' || p_body, 'UTF8')), 'hex');
  select coalesce(array_agg(distinct m[1] order by m[1]), '{}'::text[]) into v_variables
  from regexp_matches(p_title || E'\n' || p_body, '\{\{[[:space:]]*([a-zA-Z0-9_.-]+)[[:space:]]*\}\}', 'g') as m;
  insert into public.legal_template_versions(
    legal_template_id, version_number, version_label, title, body, variables, content_sha256, status, created_by)
  values (v_template_id, v_number, v_label, btrim(p_title), p_body, v_variables, v_hash, 'draft', p_actor_user_id)
  returning id into v_version_id;
  perform public.gridex_legal_text_audit_v1(null, 'legal_template_versions', v_version_id,
    'CANONICAL_LEGAL_TEMPLATE_CREATED', p_actor_user_id, null, 'draft',
    jsonb_build_object('module_key', p_module_key, 'version_number', v_number, 'version_label', v_label,
      'content_sha256', v_hash));
  if p_publish then
    return public.gridex_publish_legal_template_version(v_version_id, p_actor_user_id);
  end if;
  return v_version_id;
end $$;

create or replace function public.gridex_update_draft_legal_template_version(
  p_version_id uuid, p_title text, p_body text, p_actor_user_id uuid default null)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_row public.legal_template_versions%rowtype;
  v_hash text;
  v_variables text[];
begin
  if nullif(btrim(p_title), '') is null or nullif(btrim(p_body), '') is null then
    raise exception using errcode = '22023', message = 'title_body_required';
  end if;
  select * into v_row from public.legal_template_versions where id = p_version_id for update;
  if not found or v_row.status <> 'draft' or v_row.locked_at is not null then
    raise exception using errcode = '55000', message = 'only_unlocked_draft_template_can_be_updated';
  end if;
  v_hash := encode(sha256(convert_to(btrim(p_title) || E'\n' || p_body, 'UTF8')), 'hex');
  select coalesce(array_agg(distinct m[1] order by m[1]), '{}'::text[]) into v_variables
  from regexp_matches(p_title || E'\n' || p_body, '\{\{[[:space:]]*([a-zA-Z0-9_.-]+)[[:space:]]*\}\}', 'g') as m;
  update public.legal_template_versions
  set title = btrim(p_title), body = p_body, variables = v_variables, content_sha256 = v_hash,
      reviewed_by = null, reviewed_at = null
  where id = p_version_id;
  perform public.gridex_legal_text_audit_v1(null, 'legal_template_versions', p_version_id,
    'CANONICAL_LEGAL_TEMPLATE_DRAFT_UPDATED', p_actor_user_id, 'draft', 'draft',
    jsonb_build_object('version_label', v_row.version_label, 'previous_content_sha256', v_row.content_sha256,
      'content_sha256', v_hash));
  return p_version_id;
end $$;

drop function if exists public.gridex_archive_draft_legal_template_version(uuid);
create or replace function public.gridex_archive_draft_legal_template_version(
  p_version_id uuid, p_actor_user_id uuid default null)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_row public.legal_template_versions%rowtype;
begin
  select * into v_row from public.legal_template_versions where id = p_version_id for update;
  if not found or v_row.locked_at is not null or v_row.status not in ('draft', 'review') then
    raise exception using errcode = '55000', message = 'published_legal_template_is_immutable';
  end if;
  update public.legal_template_versions set status = 'archived' where id = p_version_id;
  perform public.gridex_legal_text_audit_v1(null, 'legal_template_versions', p_version_id,
    'CANONICAL_LEGAL_TEMPLATE_DRAFT_ARCHIVED', p_actor_user_id, v_row.status, 'archived',
    jsonb_build_object('version_label', v_row.version_label));
  return p_version_id;
end $$;

do $grants$
declare
  f text;
begin
  foreach f in array array[
    'gridex_publish_tenant_legal_override(uuid,uuid,uuid)',
    'gridex_create_tenant_legal_override(uuid,text,text,text,text,text,boolean,uuid)',
    'gridex_archive_draft_tenant_legal_override(uuid,uuid,uuid)',
    'gridex_publish_legal_template_version(uuid,uuid)',
    'gridex_create_legal_template_version(text,text,text,text,boolean,uuid)',
    'gridex_update_draft_legal_template_version(uuid,text,text,uuid)',
    'gridex_archive_draft_legal_template_version(uuid,uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to service_role';
  end loop;
end $grants$;
