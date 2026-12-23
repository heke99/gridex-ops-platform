-- Keep historical hashes and document IDs intact. A text may recur in a new revision.
-- The old generated constraint name is truncated by PostgreSQL. Match by columns.
do $migration$
declare
  old_key name;
begin
  select conname into old_key from pg_constraint c
  where c.conrelid='public.tenant_legal_overrides'::regclass and c.contype='u'
    and (select array_agg(a.attname::text order by k.pos)
         from unnest(c.conkey) with ordinality as k(num,pos)
         join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.num)
         = array['company_id','module_key','content_sha256'];
  if old_key is not null then
    execute format('alter table public.tenant_legal_overrides drop constraint %I',old_key);
  end if;
  create unique index if not exists tenant_legal_override_revision_identity
    on public.tenant_legal_overrides(company_id,module_key,version_label,legal_mode,content_sha256);
end $migration$;

create or replace function public.gridex_create_tenant_legal_override(
  p_company_id uuid,p_module_key text,p_legal_mode text,p_version_label text,p_title text,p_body text,
  p_publish boolean default false,p_actor_user_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  v_id uuid;
  v_hash text;
  v_version text := nullif(btrim(p_version_label),'');
  v_existing public.tenant_legal_overrides%rowtype;
begin
  if p_company_id is null or nullif(btrim(p_module_key),'') is null or nullif(btrim(p_title),'') is null or nullif(btrim(p_body),'') is null then
    raise exception using errcode='22023',message='company_module_title_body_required';
  end if;
  if p_legal_mode is null or p_legal_mode not in('addendum','replacement') then
    raise exception using errcode='22023',message='invalid_tenant_legal_mode';
  end if;
  if not exists(select 1 from public.companies where id=p_company_id) then
    raise exception using errcode='P0002',message='company_not_found';
  end if;
  if not exists(select 1 from public.legal_templates where module_key=p_module_key and status='active') then
    raise exception using errcode='P0002',message='canonical_legal_module_not_found';
  end if;
  if v_version is null or p_publish is null then
    raise exception using errcode='22023',message='tenant_legal_version_required';
  end if;

  -- Serialize retries for the same company/module, including when there is no row yet.
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':' || p_module_key,0));
  select * into v_existing from public.tenant_legal_overrides
    where company_id=p_company_id and module_key=p_module_key
      and coalesce(version_label,to_char(created_at at time zone 'UTC','YYYY-MM-DD-HH24MISS'))=v_version
    order by created_at desc,id desc limit 1 for update;
  if found then
    if v_existing.title<>btrim(p_title) or v_existing.body<>p_body
       or v_existing.legal_mode<>p_legal_mode then
      raise exception using errcode='23505',message='tenant_legal_version_conflict';
    end if;
    if p_publish and v_existing.status='published' and v_existing.locked_at is not null then
      return v_existing.id;
    end if;
    if v_existing.status<>'draft' or v_existing.locked_at is not null then
      raise exception using errcode='55000',message='tenant_legal_version_not_reusable';
    end if;
    if p_publish then
      return public.gridex_publish_tenant_legal_override(p_company_id,v_existing.id,p_actor_user_id);
    end if;
    return v_existing.id;
  end if;
  v_hash:=encode(sha256(convert_to(btrim(p_title)||E'\n'||p_body,'UTF8')),'hex');
  insert into public.tenant_legal_overrides(
    company_id,module_key,legal_mode,version_label,title,body,content_sha256,status,submitted_at,
    reviewed_at,reviewed_by,locked_at,created_by
  ) values(
    p_company_id,p_module_key,p_legal_mode,
    v_version,
    btrim(p_title),p_body,v_hash,
    case when p_publish then 'published' else 'draft' end,
    case when p_publish then now() end,case when p_publish then now() end,
    case when p_publish then p_actor_user_id end,case when p_publish then now() end,p_actor_user_id
  ) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.gridex_create_tenant_legal_override(uuid,text,text,text,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.gridex_create_tenant_legal_override(uuid,text,text,text,text,text,boolean,uuid) to service_role;
