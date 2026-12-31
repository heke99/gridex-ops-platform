-- AVT-001, PROD-248, AVT-002. En juridisk version återanvänds bara när läge och versionsnamn också stämmer.
-- Den publiceras när det begärs. Samma text får finnas i flera moduler och komma tillbaka som ny version.
-- PROD-154. En granskning gäller bara den profil som granskaren såg.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.tenant_legal_overrides DROP CONSTRAINT tenant_legal_overrides_company_id_module_key_content_sha256_key;
CREATE INDEX tenant_legal_overrides_content_idx ON public.tenant_legal_overrides(company_id,module_key,content_sha256);
ALTER TABLE public.legal_template_versions DROP CONSTRAINT legal_template_versions_content_sha256_key;
CREATE INDEX legal_template_versions_content_idx ON public.legal_template_versions(legal_template_id,content_sha256);

CREATE OR REPLACE FUNCTION public.gridex_create_tenant_legal_override(p_company_id uuid,p_module_key text,p_legal_mode text,p_version_label text,p_title text,p_body text,p_publish boolean DEFAULT false,p_actor_user_id uuid DEFAULT NULL::uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','extensions','pg_temp' AS $$
declare
  v_id uuid; v_hash text; v_label text:=nullif(btrim(p_version_label),'');
  v_same public.tenant_legal_overrides%rowtype; v_effective uuid;
begin
  if p_company_id is null or nullif(btrim(p_module_key),'') is null or nullif(btrim(p_title),'') is null or nullif(btrim(p_body),'') is null then
    raise exception using errcode='22023',message='company_module_title_body_required';
  end if;
  if p_legal_mode is null or p_legal_mode not in('addendum','replacement') then
    raise exception using errcode='22023',message='invalid_tenant_legal_mode';
  end if;
  perform 1 from public.companies where id=p_company_id;
  if not found then
    raise exception using errcode='P0002',message='company_not_found';
  end if;
  if not exists(select 1 from public.legal_templates where module_key=p_module_key and status='active') then
    raise exception using errcode='P0002',message='canonical_legal_module_not_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tenant_legal_override:'||p_company_id||':'||p_module_key,0));
  v_hash:=encode(digest(btrim(p_title)||E'\n'||p_body,'sha256'),'hex');
  select * into v_same from public.tenant_legal_overrides
  where company_id=p_company_id and module_key=p_module_key and content_sha256=v_hash and legal_mode=p_legal_mode
    and (v_label is null or version_label=v_label) and status in('draft','submitted','approved','published')
  order by reviewed_at desc nulls last,created_at desc limit 1;
  if found then
    if not coalesce(p_publish,false) then return v_same.id; end if;
    if v_same.locked_at is null then
      return public.gridex_publish_tenant_legal_override(p_company_id,v_same.id,p_actor_user_id);
    end if;
    select tenant_override_id into v_effective from public.gridex_tenant_effective_legal_sources_v
    where company_id=p_company_id and module_key=p_module_key;
    if v_effective=v_same.id then return v_same.id; end if;
    -- En äldre text som publiceras på nytt blir en egen version, så att den gäller från nu.
  end if;
  insert into public.tenant_legal_overrides(
    company_id,module_key,legal_mode,version_label,title,body,content_sha256,status,submitted_at,
    reviewed_at,reviewed_by,locked_at,created_by
  ) values(
    p_company_id,p_module_key,p_legal_mode,
    coalesce(v_label,to_char(now() at time zone 'UTC','YYYY-MM-DD-HH24MISS')),
    btrim(p_title),p_body,v_hash,
    case when p_publish then 'published' else 'draft' end,
    case when p_publish then now() end,case when p_publish then now() end,
    case when p_publish then p_actor_user_id end,case when p_publish then now() end,p_actor_user_id
  ) returning id into v_id;
  return v_id;
end $$;

CREATE OR REPLACE FUNCTION public.gridex_create_legal_template_version(p_module_key text,p_version_label text,p_title text,p_body text,p_publish boolean DEFAULT false,p_actor_user_id uuid DEFAULT NULL::uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','extensions','pg_temp' AS $$
declare
  v_template_id uuid; v_version_id uuid; v_number integer; v_hash text; v_label text:=nullif(btrim(p_version_label),'');
  v_same public.legal_template_versions%rowtype; v_effective uuid;
  v_variables text[];
begin
  if nullif(btrim(p_module_key),'') is null or nullif(btrim(p_title),'') is null or nullif(btrim(p_body),'') is null then
    raise exception using errcode='22023',message='module_title_body_required';
  end if;
  select id into v_template_id from public.legal_templates
  where module_key=p_module_key and status='active' for update;
  if v_template_id is null then
    raise exception using errcode='P0002',message='canonical_legal_module_not_found';
  end if;

  v_hash:=encode(digest(btrim(p_title)||E'\n'||p_body,'sha256'),'hex');
  select * into v_same from public.legal_template_versions
  where legal_template_id=v_template_id and content_sha256=v_hash
    and (v_label is null or coalesce(version_label,version_number::text)=v_label) and status in('draft','review','published')
  order by version_number desc limit 1;
  if found then
    if not coalesce(p_publish,false) then return v_same.id; end if;
    if v_same.locked_at is null then return public.gridex_publish_legal_template_version(v_same.id,p_actor_user_id); end if;
    select id into v_effective from public.legal_template_versions
    where legal_template_id=v_template_id and status='published' and locked_at is not null
    order by version_number desc,published_at desc nulls last,created_at desc limit 1;
    if v_effective=v_same.id then return v_same.id; end if;
    -- En äldre text som publiceras på nytt blir en egen version, så att den gäller från nu.
  end if;

  select coalesce(max(version_number),0)+1 into v_number
  from public.legal_template_versions where legal_template_id=v_template_id;
  select coalesce(array_agg(distinct m[1] order by m[1]),'{}'::text[]) into v_variables
  from regexp_matches(p_title||E'\n'||p_body,'\{\{[[:space:]]*([a-zA-Z0-9_.-]+)[[:space:]]*\}\}','g') as m;

  insert into public.legal_template_versions(
    legal_template_id,version_number,version_label,title,body,variables,content_sha256,status,
    reviewed_by,reviewed_at,published_at,locked_at,created_by
  ) values(
    v_template_id,v_number,coalesce(v_label,v_number::text),btrim(p_title),p_body,
    v_variables,v_hash,case when p_publish then 'published' else 'draft' end,
    case when p_publish then p_actor_user_id end,case when p_publish then now() end,
    case when p_publish then now() end,case when p_publish then now() end,p_actor_user_id
  ) returning id into v_version_id;
  return v_version_id;
end $$;

CREATE FUNCTION public.gridex_review_company_legal_profile_v2(p_company_id uuid,p_actor_user_id uuid,p_seen_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
declare v_current text;
begin
  perform 1 from public.companies where id=p_company_id for update;
  if not found then raise exception using errcode='P0002',message='company_not_found'; end if;
  perform public.gridex_rebuild_company_legal_profile(p_company_id,p_actor_user_id,false);
  select source_company_snapshot_sha256 into v_current from public.tenant_legal_profiles where company_id=p_company_id;
  if p_seen_sha256 is null or v_current is distinct from p_seen_sha256 then
    -- Den nya profilen sparas så att granskaren kan läsa den. Den godkänns inte.
    return jsonb_build_object('company_id',p_company_id,'changed_since_review',true);
  end if;
  return public.gridex_review_company_legal_profile(p_company_id,p_actor_user_id);
end $$;
REVOKE ALL ON FUNCTION public.gridex_review_company_legal_profile_v2(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_review_company_legal_profile_v2(uuid,uuid,text) TO service_role;
COMMIT;
