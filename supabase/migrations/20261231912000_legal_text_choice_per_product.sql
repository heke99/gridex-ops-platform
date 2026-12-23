-- AVT-003, 004, 006, 040, 042, 052: ett bolag väljer uttryckligen vilken text
-- som gäller per avtalsdel och, när det behövs, per produkt och kundslag.
--
-- * tenant_legal_module_choices: standard, standard med tillägg eller egen text.
--   Raderna läggs bara till; tillbaka till standard är en ny daterad rad, så
--   historiken finns kvar. Ett tillägg pekar på den standardversion det skrevs till.
-- * gridex_pick_legal_source_v1: den enda regeln för vilken text som gäller.
--   Villkorspaketet, publiceringskontrollen och listan över erbjudanden som
--   behöver publiceras om använder samma funktion. Finns inget val gäller det
--   som gällt hittills: senaste publicerade egna texten, annars standard.
-- * En text som sparas för vissa produkter (choice_only) väljs aldrig av den
--   gamla regeln, så övriga produkter och andra bolag påverkas inte.
-- * tenant_legal_originals: bolagets original med avsändare, datum, fil och
--   kontrollsumma, kopplat till den text som godkändes.
-- * Rubriken "tenanttillägg" ersätts av läsbar text i nya paket.
-- Låsta paket, publicerade erbjudanden och tecknade avtal ändras inte.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table public.tenant_legal_originals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  module_key text not null check (btrim(module_key) <> ''),
  file_name text not null check (char_length(btrim(file_name)) between 1 and 255),
  mime_type text not null check (char_length(mime_type) between 3 and 120),
  byte_size integer not null check (byte_size between 1 and 10485760),
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  content bytea not null,
  sender text not null check (char_length(btrim(sender)) between 2 and 200),
  received_on date not null,
  mandate text not null check (char_length(btrim(mandate)) between 2 and 500),
  uploaded_by uuid,
  created_at timestamptz not null default now(),
  constraint tenant_legal_originals_content_check
    check (octet_length(content) = byte_size and encode(sha256(content), 'hex') = content_sha256),
  unique (company_id, id)
);
comment on table public.tenant_legal_originals is
  'Elbolagets eget originalvillkor som det togs emot: avsändare, datum, fil och kontrollsumma. Ändras aldrig.';
create index tenant_legal_originals_company_idx on public.tenant_legal_originals (company_id, module_key, created_at desc);

alter table public.tenant_legal_overrides add column if not exists choice_only boolean not null default false;
alter table public.tenant_legal_overrides add column if not exists original_id uuid;
do $fk$
begin
  if not exists (select 1 from pg_constraint where conname = 'tenant_legal_overrides_original_fkey') then
    alter table public.tenant_legal_overrides add constraint tenant_legal_overrides_original_fkey
      foreign key (company_id, original_id) references public.tenant_legal_originals (company_id, id);
  end if;
end $fk$;
comment on column public.tenant_legal_overrides.choice_only is
  'Texten gäller bara där bolaget uttryckligen har valt den (tenant_legal_module_choices).';

create table public.tenant_legal_module_choices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  module_key text not null references public.legal_templates(module_key),
  contract_product_id uuid references public.contract_products(id) on delete cascade,
  customer_type text check (customer_type in ('private', 'business')),
  choice text not null check (choice in ('standard', 'standard_with_addendum', 'own_replacement')),
  tenant_legal_override_id uuid references public.tenant_legal_overrides(id),
  legal_template_version_id uuid references public.legal_template_versions(id),
  valid_from timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  constraint tenant_legal_module_choices_text_check check (
    (choice = 'standard' and tenant_legal_override_id is null and legal_template_version_id is null)
    or (choice = 'standard_with_addendum' and tenant_legal_override_id is not null and legal_template_version_id is not null)
    or (choice = 'own_replacement' and tenant_legal_override_id is not null and legal_template_version_id is null))
);
comment on table public.tenant_legal_module_choices is
  'Vilken text ett bolag använder per avtalsdel: för alla produkter, en produkt och/eller ett kundslag. Senaste gällande raden i den snävaste träffen gäller. Läggs bara till.';
create index tenant_legal_module_choices_lookup_idx
  on public.tenant_legal_module_choices (company_id, module_key, valid_from desc, created_at desc);
create index tenant_legal_module_choices_product_idx on public.tenant_legal_module_choices (contract_product_id)
  where contract_product_id is not null;
create index tenant_legal_module_choices_override_idx on public.tenant_legal_module_choices (tenant_legal_override_id)
  where tenant_legal_override_id is not null;

create or replace function public.gridex_reject_legal_choice_mutation_v1()
returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  -- A removed company takes its rows with it; nothing else changes a saved row.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  raise exception using errcode = '55000', message = 'legal_choice_history_is_append_only';
end $$;
create trigger tenant_legal_module_choices_append_only before update or delete on public.tenant_legal_module_choices
  for each row execute function public.gridex_reject_legal_choice_mutation_v1();
create trigger tenant_legal_originals_append_only before update or delete on public.tenant_legal_originals
  for each row execute function public.gridex_reject_legal_choice_mutation_v1();

alter table public.tenant_legal_originals enable row level security;
alter table public.tenant_legal_originals force row level security;
create policy tenant_legal_originals_company_read on public.tenant_legal_originals
  for select to authenticated using (public.gridex_can_read_company(company_id));
create policy tenant_legal_originals_company_guard on public.tenant_legal_originals
  as restrictive for all to authenticated
  using (public.gridex_can_read_company(company_id)) with check (false);
create policy tenant_legal_originals_service_read on public.tenant_legal_originals
  for select to service_role using (true);
revoke all on public.tenant_legal_originals from public, anon, authenticated, service_role;
grant select on public.tenant_legal_originals to authenticated, service_role;
alter table public.tenant_legal_module_choices enable row level security;
alter table public.tenant_legal_module_choices force row level security;
create policy tenant_legal_module_choices_company_read on public.tenant_legal_module_choices
  for select to authenticated using (public.gridex_can_read_company(company_id));
create policy tenant_legal_module_choices_company_guard on public.tenant_legal_module_choices
  as restrictive for all to authenticated
  using (public.gridex_can_read_company(company_id)) with check (false);
create policy tenant_legal_module_choices_service_read on public.tenant_legal_module_choices
  for select to service_role using (true);
revoke all on public.tenant_legal_module_choices from public, anon, authenticated, service_role;
grant select on public.tenant_legal_module_choices to authenticated, service_role;

insert into public.platform_table_classification(table_name, kind, rationale, null_company_meaning, classified_by)
values
  ('tenant_legal_originals', 'tenant', 'One company''s own original terms as received', null, '20261231912000'),
  ('tenant_legal_module_choices', 'tenant', 'Which legal text one company uses per contract part, product and customer type', null, '20261231912000')
on conflict (table_name) do nothing;

-- The only rule for which text a contract part gets. problem is null when there is a text.
create or replace function public.gridex_pick_legal_source_v1(
  p_company_id uuid, p_contract_product_version_id uuid, p_module_key text)
returns table (
  origin text, title text, body text, legal_template_version_id uuid, tenant_legal_override_id uuid,
  template_version text, choice_id uuid, problem text)
language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_product_id uuid;
  v_customer_type text;
  v_choice public.tenant_legal_module_choices%rowtype;
  v_override public.tenant_legal_overrides%rowtype;
  v_base public.legal_template_versions%rowtype;
begin
  select cpv.contract_product_id, cpv.customer_type into v_product_id, v_customer_type
  from public.contract_product_versions cpv where cpv.id = p_contract_product_version_id;

  select c.* into v_choice
  from public.tenant_legal_module_choices c
  where c.company_id = p_company_id and c.module_key = p_module_key and c.valid_from <= now()
    and (c.contract_product_id is null or c.contract_product_id = v_product_id)
    and (c.customer_type is null or c.customer_type = v_customer_type)
  order by (c.contract_product_id is not null) desc, (c.customer_type is not null) desc,
    c.valid_from desc, c.created_at desc, c.id desc
  limit 1;

  if v_choice.id is null then
    select o.* into v_override from public.tenant_legal_overrides o
    where o.company_id = p_company_id and o.module_key = p_module_key and not o.choice_only
      and o.status in ('approved', 'published') and o.locked_at is not null
    order by o.reviewed_at desc nulls last, o.created_at desc limit 1;
  elsif v_choice.choice <> 'standard' then
    select o.* into v_override from public.tenant_legal_overrides o
    where o.id = v_choice.tenant_legal_override_id and o.company_id = p_company_id and o.module_key = p_module_key
      and o.legal_mode = case v_choice.choice when 'own_replacement' then 'replacement' else 'addendum' end
      and o.status in ('approved', 'published') and o.locked_at is not null;
    if v_override.id is null then
      return query select null::text, null::text, null::text, null::uuid, v_choice.tenant_legal_override_id,
        null::text, v_choice.id, 'own_text_missing'::text;
      return;
    end if;
  end if;

  if v_override.id is not null and v_override.legal_mode = 'replacement' then
    return query select 'tenant_replacement'::text, v_override.title, v_override.body, null::uuid, v_override.id,
      'tenant:' || v_override.id::text, v_choice.id, null::text;
    return;
  end if;

  if v_choice.choice = 'standard_with_addendum' then
    -- The addendum was written for, and approved with, exactly this version.
    select v.* into v_base from public.legal_template_versions v
    join public.legal_templates t on t.id = v.legal_template_id
    where v.id = v_choice.legal_template_version_id and t.module_key = p_module_key
      and v.status in ('published', 'replaced') and v.locked_at is not null;
  else
    select v.* into v_base from public.legal_template_versions v
    join public.legal_templates t on t.id = v.legal_template_id
    where t.module_key = p_module_key and t.status = 'active' and v.status = 'published' and v.locked_at is not null
    order by v.version_number desc, v.published_at desc nulls last limit 1;
  end if;

  if v_base.id is null then
    return query select null::text, null::text, null::text, null::uuid, v_override.id, null::text, v_choice.id,
      case when v_override.id is not null then 'addendum_without_standard' else 'standard_missing' end;
  elsif v_override.id is not null then
    return query select 'platform_template_with_tenant_addendum'::text,
      v_base.title || ' – med tillägg från {{legal_name}}',
      v_base.body || E'\n\nTillägg från {{legal_name}}\n' || v_override.body,
      v_base.id, v_override.id, v_base.version_number::text, v_choice.id, null::text;
  else
    return query select 'platform_template'::text, v_base.title, v_base.body, v_base.id, null::uuid,
      v_base.version_number::text, v_choice.id, null::text;
  end if;
end $$;

create or replace function public.gridex_materialize_legal_bundle_version(p_company_id uuid, p_contract_product_version_id uuid, p_legacy_legal_bundle_id uuid, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare
  v_required text[];
  v_source record;
  v_module text;
  v_profile public.tenant_legal_profiles%rowtype;
  v_company jsonb;
  v_profile_snapshot jsonb;
  v_profile_hash text;
  v_template_version_id uuid;
  v_override_id uuid;
  v_title text;
  v_source_body text;
  v_rendered text;
  v_doc_unresolved text[];
  v_unresolved text[] := array[]::text[];
  v_docs jsonb := '[]'::jsonb;
  v_bundle_id uuid;
  v_number integer;
  v_hash text;
  v_mode text := 'ops_standard';
  v_origin text;
  v_template_version text;
  v_doc jsonb;
begin
  select required_legal_modules
    into v_required
  from public.contract_product_versions
  where id = p_contract_product_version_id;
  if not found then
    raise exception using errcode='P0002', message='contract_product_version_not_found';
  end if;

  select *
    into v_profile
  from public.tenant_legal_profiles
  where company_id = p_company_id;
  if not found then
    raise exception using errcode='23514', message='tenant_legal_profile_missing';
  end if;

  select to_jsonb(c)
    into v_company
  from public.companies c
  where c.id = p_company_id;
  if v_company is null then
    raise exception using errcode='P0002', message='company_not_found';
  end if;

  v_profile_snapshot := to_jsonb(v_profile) - 'verified_by';
  v_profile_hash := encode(digest(v_profile_snapshot::text,'sha256'),'hex');

  foreach v_module in array coalesce(v_required,'{}'::text[]) loop
    v_template_version_id := null;
    v_override_id := null;
    v_title := null;
    v_source_body := null;
    v_origin := null;
    v_template_version := null;

    -- One rule for which text applies; readiness and the status list use the same.
    select * into v_source
    from public.gridex_pick_legal_source_v1(p_company_id, p_contract_product_version_id, v_module);
    if v_source.problem is not null then
      v_unresolved := array_append(v_unresolved,'missing_document:' || v_module);
      continue;
    end if;
    v_template_version_id := v_source.legal_template_version_id;
    v_override_id := v_source.tenant_legal_override_id;
    v_title := v_source.title;
    v_source_body := v_source.body;
    v_origin := v_source.origin;
    v_template_version := v_source.template_version;
    if v_origin = 'tenant_replacement' then
      v_mode := 'tenant_legal';
    elsif v_origin = 'platform_template_with_tenant_addendum' and v_mode <> 'tenant_legal' then
      v_mode := 'ops_standard_with_addendum';
    end if;

    v_title := public.gridex_render_legal_document(v_title,v_profile_snapshot,v_company);
    v_rendered := public.gridex_render_legal_document(v_source_body,v_profile_snapshot,v_company);

    select coalesce(array_agg(distinct match[1] order by match[1]),'{}'::text[])
      into v_doc_unresolved
    from regexp_matches(
      v_title || E'\n' || v_rendered,
      '\{\{[[:space:]]*([a-zA-Z0-9_.-]+)[[:space:]]*\}\}',
      'g'
    ) as match;

    if cardinality(v_doc_unresolved) > 0 then
      v_unresolved := v_unresolved || array(
        select 'unresolved_placeholder:' || v_module || ':' || placeholder
        from unnest(v_doc_unresolved) as placeholder
      );
    end if;

    v_docs := v_docs || jsonb_build_array(jsonb_build_object(
      'module_key',v_module,
      'title',v_title,
      'rendered_body',v_rendered,
      'origin',v_origin,
      'legal_template_version_id',v_template_version_id,
      'tenant_legal_override_id',v_override_id,
      'template_version',v_template_version,
      'tenant_customized',v_override_id is not null,
      'unresolved_variables',to_jsonb(v_doc_unresolved),
      'rendered_sha256',encode(digest(v_title || E'\n' || v_rendered,'sha256'),'hex'),
      'sort_order',coalesce(array_position(v_required,v_module),100) * 10
    ));
  end loop;

  select coalesce(array_agg(distinct item order by item),'{}'::text[])
    into v_unresolved
  from unnest(v_unresolved) as item;

  v_hash := encode(digest(jsonb_build_object(
    'schema','gridex_legal_bundle_v5',
    'company_id',p_company_id,
    'contract_product_version_id',p_contract_product_version_id,
    'profile_sha256',v_profile_hash,
    'required_modules',v_required,
    'documents',v_docs
  )::text,'sha256'),'hex');

  select id
    into v_bundle_id
  from public.legal_bundle_versions
  where company_id = p_company_id
    and contract_product_version_id = p_contract_product_version_id
    and content_sha256 = v_hash
  limit 1;
  if v_bundle_id is not null then
    return v_bundle_id;
  end if;

  select coalesce(max(version_number),0) + 1
    into v_number
  from public.legal_bundle_versions
  where company_id = p_company_id
    and contract_product_version_id = p_contract_product_version_id;

  insert into public.legal_bundle_versions(
    company_id,contract_product_version_id,legacy_legal_bundle_id,version_number,legal_mode,
    rendered_snapshot,unresolved_variables,content_sha256,status,created_by,
    tenant_legal_profile_snapshot,tenant_legal_profile_sha256
  ) values(
    p_company_id,p_contract_product_version_id,null,v_number,v_mode,
    jsonb_build_object(
      'schema','gridex_legal_bundle_v5',
      'required_modules',v_required,
      'tenant_legal_profile',v_profile_snapshot,
      'tenant_legal_profile_sha256',v_profile_hash,
      'documents',v_docs
    ),v_unresolved,v_hash,'draft',p_actor_user_id,v_profile_snapshot,v_profile_hash
  ) returning id into v_bundle_id;

  for v_doc in select value from jsonb_array_elements(v_docs) loop
    insert into public.legal_bundle_version_documents(
      legal_bundle_version_id,module_key,legal_template_version_id,tenant_legal_override_id,
      legacy_legal_text_version_id,title,rendered_body,content_sha256,sort_order,
      origin,template_key,template_version,tenant_customized,unresolved_variables
    ) values(
      v_bundle_id,
      v_doc->>'module_key',
      nullif(v_doc->>'legal_template_version_id','')::uuid,
      nullif(v_doc->>'tenant_legal_override_id','')::uuid,
      null,
      v_doc->>'title',
      v_doc->>'rendered_body',
      v_doc->>'rendered_sha256',
      coalesce((v_doc->>'sort_order')::integer,100),
      v_doc->>'origin',
      v_doc->>'module_key',
      v_doc->>'template_version',
      coalesce((v_doc->>'tenant_customized')::boolean,false),
      coalesce(array(select jsonb_array_elements_text(v_doc->'unresolved_variables')),'{}'::text[])
    );
  end loop;

  return v_bundle_id;
end $$;

-- The publishing check shows the same text the bundle gets. Only its selection block is replaced.
do $readiness$
declare
  v_def text := pg_get_functiondef('public.gridex_validate_contract_readiness_v2(uuid,uuid,text,text)'::regprocedure);
  v_from integer := position('      select ltv.id,ltv.title,ltv.body' in v_def);
  v_to integer := position('      if v_profile is not null then' in v_def);
begin
  if v_from = 0 or v_to <= v_from then
    raise exception 'gridex_validate_contract_readiness_v2 has an unexpected text selection block';
  end if;
  v_def := substr(v_def, 1, v_from - 1) || $block$      select picked.title,picked.body,picked.problem
      into v_source_title,v_source_body,v_template_title
      from public.gridex_pick_legal_source_v1(p_company_id,o.contract_product_version_id,v_module) picked;
      if v_template_title is not null then
        select lt.name into v_override_title from public.legal_templates lt where lt.module_key=v_module;
        v_override_title:=coalesce(v_override_title,v_module);
        v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
          'required_legal_module_missing','legal_sources.'||v_module,
          case v_template_title
            when 'own_text_missing' then 'Avtalsdelen "'||v_override_title||'" ska ha bolagets egen text, men den är inte publicerad. Välj en publicerad text eller standardtexten.'
            when 'addendum_without_standard' then 'Avtalsdelen "'||v_override_title||'" har ett tillägg men ingen publicerad standardtext att lägga det till. Publicera standardtexten eller välj en egen hel text.'
            else 'Avtalsdelen "'||v_override_title||'" saknar publicerad text.' end,null,
          'contract_product_version',o.contract_product_version_id,
          jsonb_build_object('module_key',v_module,'reason',v_template_title)
        ));
        continue;
      end if;

$block$ || substr(v_def, v_to);
  execute v_def;
end $readiness$;

-- Company-wide status: the choice for all products, otherwise the earlier rule.
create or replace view public.gridex_tenant_effective_legal_sources_v with (security_invoker = 'true') as
with latest_platform as (
  select distinct on (t.module_key) t.module_key, v.id as platform_template_version_id,
    coalesce(v.version_label, v.version_number::text) as platform_version, v.title as platform_title,
    v.content_sha256 as platform_sha256
  from public.legal_templates t join public.legal_template_versions v on v.legal_template_id = t.id
  where t.status = 'active' and v.status = 'published' and v.locked_at is not null
  order by t.module_key, v.version_number desc, v.published_at desc nulls last, v.created_at desc
), company_choice as (
  select distinct on (c.company_id, c.module_key) c.company_id, c.module_key, c.choice, c.tenant_legal_override_id
  from public.tenant_legal_module_choices c
  where c.contract_product_id is null and c.customer_type is null and c.valid_from <= now()
  order by c.company_id, c.module_key, c.valid_from desc, c.created_at desc, c.id desc
), latest_override as (
  select distinct on (o.company_id, o.module_key) o.company_id, o.module_key, o.id as tenant_override_id,
    coalesce(o.version_label, to_char(o.created_at at time zone 'UTC', 'YYYY-MM-DD-HH24MISS'), left(o.content_sha256, 12)) as tenant_override_version,
    o.legal_mode as tenant_override_mode, o.title as tenant_override_title, o.content_sha256 as tenant_override_sha256
  from public.tenant_legal_overrides o
  left join company_choice c on c.company_id = o.company_id and c.module_key = o.module_key
  where o.status in ('approved', 'published') and o.locked_at is not null
    and case when c.company_id is null then not o.choice_only else o.id = c.tenant_legal_override_id end
  order by o.company_id, o.module_key, o.reviewed_at desc nulls last, o.created_at desc
)
select c.id as company_id, t.module_key, p.platform_template_version_id, p.platform_version, p.platform_title,
  p.platform_sha256, o.tenant_override_id, o.tenant_override_version, o.tenant_override_mode, o.tenant_override_title,
  o.tenant_override_sha256,
  case
    when o.tenant_override_id is not null and o.tenant_override_mode = 'replacement' then 'tenant_replacement'::text
    when p.platform_template_version_id is not null and o.tenant_override_id is not null
      and o.tenant_override_mode = 'addendum' then 'platform_template_with_tenant_addendum'::text
    when p.platform_template_version_id is not null then 'platform_template'::text
    else 'missing'::text
  end as effective_source,
  case
    when o.tenant_override_id is not null and o.tenant_override_mode = 'replacement' then true
    when p.platform_template_version_id is not null then true
    else false
  end as effective_available
from public.companies c
cross join public.legal_templates t
left join latest_platform p on p.module_key = t.module_key
left join latest_override o on o.company_id = c.id and o.module_key = t.module_key
where t.status = 'active';

-- Published offers whose locked text is not the text that applies now. Nothing is changed by asking.
create or replace function public.gridex_published_offer_legal_status_v1(p_company_id uuid default null)
returns table (
  company_id uuid, offer_kind text, offer_id uuid, offer_name text, contract_product_id uuid,
  customer_type text, required_modules text[], legal_bundle_version_id uuid, outdated_modules text[])
language sql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
  with offers as (
    select o.company_id, 'website'::text as offer_kind, o.id as offer_id, o.public_name as offer_name,
      o.contract_product_version_id, o.legal_bundle_version_id
    from public.public_contract_offers o
    where o.publication_status = 'published' and not o.is_archived and o.legal_bundle_version_id is not null
      and (o.valid_to is null or o.valid_to >= (now() at time zone 'Europe/Stockholm')::date)
      and (p_company_id is null or o.company_id = p_company_id)
    union all
    select o.company_id, 'internal', o.id, o.name, o.contract_product_version_id, o.legal_bundle_version_id
    from public.contract_offers o
    where o.lifecycle_status = 'published' and o.superseded_at is null and o.legal_bundle_version_id is not null
      and (o.valid_to is null or o.valid_to >= (now() at time zone 'Europe/Stockholm')::date)
      and (p_company_id is null or o.company_id = p_company_id)
  )
  select o.company_id, o.offer_kind, o.offer_id, o.offer_name, cpv.contract_product_id, cpv.customer_type,
    cpv.required_legal_modules, o.legal_bundle_version_id,
    coalesce((
      select array_agg(m.module_key order by m.module_key)
      from unnest(cpv.required_legal_modules) m(module_key)
      cross join lateral public.gridex_pick_legal_source_v1(o.company_id, o.contract_product_version_id, m.module_key) s
      left join public.legal_bundle_version_documents d
        on d.legal_bundle_version_id = o.legal_bundle_version_id and d.module_key = m.module_key
      where d.id is null or s.problem is not null
        or d.legal_template_version_id is distinct from s.legal_template_version_id
        or d.tenant_legal_override_id is distinct from s.tenant_legal_override_id
        -- Same source, but the company's own details in the text have changed.
        or (s.tenant_legal_override_id is null and profile.data is not null
          and d.rendered_body is distinct from public.gridex_render_legal_document(s.body, profile.data, to_jsonb(company)))
    ), '{}'::text[])
  from offers o
  join public.contract_product_versions cpv on cpv.id = o.contract_product_version_id
  join public.companies company on company.id = o.company_id
  left join lateral (
    select to_jsonb(lp) as data from public.tenant_legal_profiles lp where lp.company_id = o.company_id limit 1
  ) profile on true
$$;

-- Saves the original exactly as it was received. The database computes the checksum.
create or replace function public.gridex_save_tenant_legal_original_v1(
  p_company_id uuid, p_module_key text, p_file_name text, p_mime_type text, p_content_base64 text,
  p_sender text, p_received_on date, p_mandate text, p_actor_user_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_id uuid;
  v_content bytea := decode(p_content_base64, 'base64');
  v_hash text := encode(sha256(v_content), 'hex');
begin
  if p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'legal_original_actor_required';
  end if;
  if p_received_on is null or p_received_on > (now() at time zone 'Europe/Stockholm')::date then
    raise exception using errcode = '22023', message = 'legal_original_received_date_invalid';
  end if;
  if not exists (select 1 from public.legal_templates where module_key = p_module_key and status = 'active') then
    raise exception using errcode = 'P0002', message = 'canonical_legal_module_not_found';
  end if;
  insert into public.tenant_legal_originals(company_id, module_key, file_name, mime_type, byte_size, content_sha256,
    content, sender, received_on, mandate, uploaded_by)
  values (p_company_id, p_module_key, btrim(p_file_name), p_mime_type, octet_length(v_content), v_hash, v_content,
    btrim(p_sender), p_received_on, btrim(p_mandate), p_actor_user_id)
  returning id into v_id;
  perform public.gridex_legal_text_audit_v1(p_company_id, 'tenant_legal_originals', v_id,
    'TENANT_LEGAL_ORIGINAL_SAVED', p_actor_user_id, null, 'saved',
    jsonb_build_object('module_key', p_module_key, 'content_sha256', v_hash, 'byte_size', octet_length(v_content),
      'received_on', p_received_on));
  return jsonb_build_object('id', v_id, 'company_id', p_company_id, 'content_sha256', v_hash);
end $$;

-- Saves the text (when the choice has one), publishes it and records where it applies, in one transaction.
-- Returns what was stored, never what was asked for.
create or replace function public.gridex_apply_tenant_legal_choice_v1(
  p_company_id uuid, p_module_key text, p_choice text, p_contract_product_ids uuid[], p_customer_type text,
  p_valid_from timestamptz, p_version_label text, p_title text, p_body text, p_base_template_version_id uuid,
  p_original_id uuid, p_actor_user_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_mode text := case p_choice when 'own_replacement' then 'replacement' when 'standard_with_addendum' then 'addendum' end;
  v_products uuid[] := coalesce(p_contract_product_ids, '{}'::uuid[]);
  v_product uuid;
  v_override public.tenant_legal_overrides%rowtype;
  v_latest public.tenant_legal_module_choices%rowtype;
  v_choice_id uuid;
  v_choice_ids uuid[] := '{}'::uuid[];
  v_valid_from timestamptz := greatest(coalesce(p_valid_from, now()), now());
begin
  if p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'legal_choice_actor_required';
  end if;
  if p_choice is null or p_choice not in ('standard', 'standard_with_addendum', 'own_replacement') then
    raise exception using errcode = '22023', message = 'legal_choice_invalid';
  end if;
  if p_customer_type is not null and p_customer_type not in ('private', 'business') then
    raise exception using errcode = '22023', message = 'legal_choice_customer_type_invalid';
  end if;
  if not exists (select 1 from public.companies where id = p_company_id) then
    raise exception using errcode = 'P0002', message = 'company_not_found';
  end if;
  if not exists (select 1 from public.legal_templates where module_key = p_module_key and status = 'active') then
    raise exception using errcode = 'P0002', message = 'canonical_legal_module_not_found';
  end if;
  if exists (
    select 1 from unnest(v_products) wanted(id)
    where wanted.id is null or not exists (
      select 1 from public.contract_products cp where cp.id = wanted.id and cp.company_id = p_company_id)
  ) then
    raise exception using errcode = '42501', message = 'legal_choice_product_not_in_company';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':' || p_module_key, 0));

  if p_choice = 'standard' then
    if not exists (
      select 1 from public.legal_template_versions v join public.legal_templates t on t.id = v.legal_template_id
      where t.module_key = p_module_key and v.status = 'published' and v.locked_at is not null) then
      raise exception using errcode = '55000', message = 'legal_choice_standard_missing';
    end if;
  else
    if p_choice = 'standard_with_addendum' and not exists (
      select 1 from public.legal_template_versions v join public.legal_templates t on t.id = v.legal_template_id
      where v.id = p_base_template_version_id and t.module_key = p_module_key
        and v.status = 'published' and v.locked_at is not null) then
      raise exception using errcode = '55000', message = 'legal_choice_standard_missing';
    end if;
    if p_original_id is not null and not exists (
      select 1 from public.tenant_legal_originals where id = p_original_id and company_id = p_company_id and module_key = p_module_key) then
      raise exception using errcode = '42501', message = 'legal_choice_original_not_in_company';
    end if;
    -- An already published identical version is reused; anything else under the label is a conflict below.
    select * into v_override from public.tenant_legal_overrides
    where company_id = p_company_id and module_key = p_module_key and version_label = nullif(btrim(p_version_label), '')
      and legal_mode = v_mode and title = btrim(p_title) and body = p_body
      and status = 'published' and locked_at is not null
    order by created_at desc limit 1;
    if v_override.id is null then
      v_override.id := public.gridex_create_tenant_legal_override(
        p_company_id, p_module_key, v_mode, p_version_label, p_title, p_body, false, p_actor_user_id);
      update public.tenant_legal_overrides set choice_only = true, original_id = p_original_id where id = v_override.id;
      perform public.gridex_publish_tenant_legal_override(p_company_id, v_override.id, p_actor_user_id);
      select * into strict v_override from public.tenant_legal_overrides where id = v_override.id;
    elsif p_original_id is not null and v_override.original_id is distinct from p_original_id then
      raise exception using errcode = '23505', message = 'tenant_legal_version_conflict';
    end if;
  end if;

  foreach v_product in array case when cardinality(v_products) = 0 then array[null]::uuid[] else v_products end loop
    v_latest := null;
    select * into v_latest from public.tenant_legal_module_choices c
    where c.company_id = p_company_id and c.module_key = p_module_key
      and c.contract_product_id is not distinct from v_product and c.customer_type is not distinct from p_customer_type
    order by c.valid_from desc, c.created_at desc, c.id desc limit 1;
    if v_latest.id is not null and v_latest.valid_from <= v_valid_from and v_latest.choice = p_choice
       and v_latest.tenant_legal_override_id is not distinct from v_override.id
       and v_latest.legal_template_version_id is not distinct from
         (case when p_choice = 'standard_with_addendum' then p_base_template_version_id end) then
      v_choice_ids := v_choice_ids || v_latest.id;
      continue;
    end if;
    insert into public.tenant_legal_module_choices(company_id, module_key, contract_product_id, customer_type, choice,
      tenant_legal_override_id, legal_template_version_id, valid_from, created_by)
    values (p_company_id, p_module_key, v_product, p_customer_type, p_choice, v_override.id,
      case when p_choice = 'standard_with_addendum' then p_base_template_version_id end, v_valid_from, p_actor_user_id)
    returning id into v_choice_id;
    v_choice_ids := v_choice_ids || v_choice_id;
    perform public.gridex_legal_text_audit_v1(p_company_id, 'tenant_legal_module_choices', v_choice_id,
      'TENANT_LEGAL_CHOICE_SAVED', p_actor_user_id, v_latest.choice, p_choice,
      jsonb_build_object('module_key', p_module_key, 'contract_product_id', v_product, 'customer_type', p_customer_type,
        'tenant_legal_override_id', v_override.id, 'previous_choice_id', v_latest.id, 'valid_from', v_valid_from));
  end loop;

  return jsonb_build_object('company_id', p_company_id, 'module_key', p_module_key, 'choice', p_choice,
    'choice_ids', to_jsonb(v_choice_ids), 'tenant_legal_override_id', v_override.id,
    'version_label', v_override.version_label, 'legal_mode', v_override.legal_mode, 'status', v_override.status,
    'content_sha256', v_override.content_sha256, 'valid_from', v_valid_from);
end $$;

do $grants$
declare
  f text;
begin
  foreach f in array array[
    'gridex_pick_legal_source_v1(uuid,uuid,text)',
    'gridex_materialize_legal_bundle_version(uuid,uuid,uuid,uuid)',
    'gridex_published_offer_legal_status_v1(uuid)',
    'gridex_save_tenant_legal_original_v1(uuid,text,text,text,text,text,date,text,uuid)',
    'gridex_apply_tenant_legal_choice_v1(uuid,text,text,uuid[],text,timestamptz,text,text,text,uuid,uuid,uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to service_role';
  end loop;
end $grants$;
