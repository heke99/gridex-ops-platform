-- Ångerinformationen får ha bolagets tillägg, men aldrig ersättas av bolagets egen text
-- (lag 2005:59 2 kap. 2 § p 10 och 4 §, SFS 2005:59).
--
-- 1. gridex_withdrawal_document_problem_v1: en enda regel för om ett låst dokument är fullständig
--    ångerinformation. Ett tillägg godtas när den godkända standardtexten står oförändrad först.
-- 2. Spärren före signering, beviset efter signering och listan över publicerade erbjudanden
--    använder samma regel. Spärren svarar med orsaken.
-- 3. En egen hel text kan inte skapas, publiceras eller väljas för ångerrätt och ångerblankett. En
--    som redan finns väljs inte längre vid publicering, och publiceringskontrollen säger varför.
-- Funktioner som ersätts utgår från sina slutkroppar.

create function public.gridex_withdrawal_document_problem_v1(p_document_id uuid)
returns text
language sql stable security definer
set search_path to 'pg_catalog', 'pg_temp'
as $function$
  select case
    when d.legal_template_version_id is null and (coalesce(d.tenant_customized, false) or d.tenant_legal_override_id is not null) then 'own_text'
    when a.content_sha256 is null then 'outdated'
    when x.with_addendum and not (
      exists (select 1 from public.tenant_legal_overrides o
        where o.id = d.tenant_legal_override_id and o.company_id = b.company_id and o.module_key = d.module_key and o.legal_mode = 'addendum')
      -- The approved text comes first and word for word: only the company's own details differ.
      and d.rendered_body like replace(regexp_replace(
          regexp_replace(v.body, '\{\{[[:space:]]*[a-zA-Z0-9_.-]+[[:space:]]*\}\}', chr(1), 'g'),
          '([\\%_])', '\\\1', 'g'), chr(1), '%') || E'\n\nTillägg från %\n%') then 'outdated'
    when cardinality(d.unresolved_variables) > 0
      -- A missing company detail leaves a hole in the contact line of the standard text.
      or (case when x.with_addendum then split_part(d.rendered_body, E'\n\nTillägg från ', 1) else d.rendered_body end)
        ~ '\{\{|, ,|: ,|,\s*(\.|\n)' then 'company_details'
  end
  from public.legal_bundle_version_documents d
  join public.legal_bundle_versions b on b.id = d.legal_bundle_version_id
  cross join lateral (select coalesce(d.tenant_customized, false) or d.tenant_legal_override_id is not null as with_addendum) x
  left join public.legal_template_versions v on v.id = d.legal_template_version_id
  left join public.withdrawal_information_approved_versions a
    on a.content_sha256 = encode(sha256(convert_to(v.title || E'\n' || v.body, 'UTF8')), 'hex') and a.module_key = d.module_key
  where d.id = p_document_id
$function$;
revoke all on function public.gridex_withdrawal_document_problem_v1(uuid) from public, anon, authenticated;
grant execute on function public.gridex_withdrawal_document_problem_v1(uuid) to service_role;
comment on function public.gridex_withdrawal_document_problem_v1(uuid) is
  'Why a locked document is not complete withdrawal information: own_text, outdated or company_details. NULL when it is complete.';

-- NULL when the bundle has complete withdrawal information, else own_text, missing, outdated or company_details.
create function public.gridex_legal_bundle_withdrawal_problem_v1(p_legal_bundle_version_id uuid)
returns text
language sql stable security definer
set search_path to 'pg_catalog', 'pg_temp'
as $function$
  select case
    when bool_or(p.problem = 'own_text') then 'own_text'
    when count(distinct p.module_key) < 2 then 'missing'
    when bool_or(p.problem = 'outdated') then 'outdated'
    when bool_or(p.problem is not null) then 'company_details'
  end
  from (
    select d.module_key, public.gridex_withdrawal_document_problem_v1(d.id) as problem
      from public.legal_bundle_version_documents d
     where d.legal_bundle_version_id = p_legal_bundle_version_id and d.module_key in ('withdrawal_right', 'withdrawal_form')
  ) p
$function$;
revoke all on function public.gridex_legal_bundle_withdrawal_problem_v1(uuid) from public, anon, authenticated;
grant execute on function public.gridex_legal_bundle_withdrawal_problem_v1(uuid) to service_role;

create or replace function public.gridex_contract_withdrawal_information_complete_v1(p_company_id uuid, p_contract_id uuid)
returns boolean
language sql stable security definer
set search_path to 'pg_catalog', 'pg_temp'
as $function$
  select exists (
    select 1 from public.customer_contracts c
      join public.legal_bundle_versions b on b.id = c.legal_bundle_version_id and b.company_id = c.company_id
     where c.company_id = p_company_id and c.id = p_contract_id
       and public.gridex_legal_bundle_withdrawal_problem_v1(b.id) is null)
$function$;
revoke all on function public.gridex_contract_withdrawal_information_complete_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_contract_withdrawal_information_complete_v1(uuid, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.gridex_withdrawal_information_proof_v1(p_company_id uuid, p_contract_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select coalesce(jsonb_object_agg(p.contract_id::text, p.version_label), '{}'::jsonb)
  from (
    select c.id as contract_id, min(a.version_label) as version_label
      from public.customer_contracts c
      join public.customer_contract_signature_requests r
        on r.customer_contract_id = c.id and r.company_id = c.company_id and r.customer_id = c.customer_id
       and r.id::text = c.signature_snapshot->>'signature_request_id'
       and r.used_at is not null and r.revoked_at is null
      join public.legal_bundle_version_documents d on d.legal_bundle_version_id = c.legal_bundle_version_id
       and d.module_key in ('withdrawal_right', 'withdrawal_form')
      join public.legal_template_versions v on v.id = d.legal_template_version_id
      join public.withdrawal_information_approved_versions a
        on a.content_sha256 = encode(sha256(convert_to(v.title || E'\n' || v.body, 'UTF8')), 'hex') and a.module_key = d.module_key
     where c.company_id = p_company_id and c.id = any(p_contract_ids) and c.signed_at is not null
       and c.source_type is distinct from 'import' and c.source_type is distinct from 'migration'
       and public.gridex_withdrawal_document_problem_v1(d.id) is null
     group by c.id
    having count(distinct d.module_key) = 2
  ) p
$function$;

-- The refusal names what to do: change the text, publish the offer again or fill in the company's details.
create function public.gridex_withdrawal_refusal_v1(p_company_id uuid, p_contract_id uuid)
returns text
language sql stable security definer
set search_path to 'pg_catalog', 'pg_temp'
as $function$
  select 'sales_channel_withdrawal_information_' || coalesce((
    select nullif(public.gridex_legal_bundle_withdrawal_problem_v1(b.id), 'missing')
      from public.customer_contracts c
      join public.legal_bundle_versions b on b.id = c.legal_bundle_version_id and b.company_id = c.company_id
     where c.company_id = p_company_id and c.id = p_contract_id), 'incomplete')
$function$;
revoke all on function public.gridex_withdrawal_refusal_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_withdrawal_refusal_v1(uuid, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.gridex_signature_request_offer_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  v_reg public.customer_contract_sales_channels%rowtype;
  v_kind text;
begin
  if new.channel <> 'internal' then
    -- Only a mailed signing link: the API command names its contract while it runs (20261231990000).
    if coalesce(current_setting('gridex.signature_api_contract', true), '') = '' then return new; end if;
    select public.gridex_sales_channel_customer_kind_v1(c.customer_type, c.org_number) into v_kind
      from public.customers c where c.id = new.customer_id and c.company_id = new.company_id;
    if v_kind is distinct from 'business'
       and public.gridex_contract_withdrawal_information_complete_v1(new.company_id, new.customer_contract_id) is not true then
      raise exception using errcode = '23514', message = public.gridex_withdrawal_refusal_v1(new.company_id, new.customer_contract_id);
    end if;
    return new;
  end if;
  select * into v_reg from public.customer_contract_sales_channels s
    where s.company_id = new.company_id and s.customer_contract_id = new.customer_contract_id order by s.seq desc limit 1;
  -- A missing registration is refused by gridex_signature_request_sales_channel_guard_v1.
  if not found or v_reg.customer_kind = 'business' or v_reg.sales_channel = 'company_premises' then return new; end if;
  if public.gridex_contract_withdrawal_information_complete_v1(new.company_id, new.customer_contract_id) is not true then
    raise exception using errcode = '23514', message = public.gridex_withdrawal_refusal_v1(new.company_id, new.customer_contract_id);
  end if;
  if v_reg.customer_kind = 'consumer' and v_reg.sales_channel = 'telephone_company_initiative'
     and current_setting('gridex.signature_offer_contract', true) is distinct from new.customer_contract_id::text then
    raise exception using errcode = '23514', message = 'sales_channel_offer_document_required';
  end if;
  return new;
end $function$;

-- The statutory information and the model form are never replaced by a company's own text.
create function public.gridex_guard_withdrawal_text_v1()
returns trigger
language plpgsql
set search_path to 'pg_catalog', 'pg_temp'
as $function$
begin
  if new.module_key in ('withdrawal_right', 'withdrawal_form') then
    if tg_table_name = 'tenant_legal_module_choices' then
      if to_jsonb(new)->>'choice' = 'own_replacement' then
        raise exception using errcode = '23514', message = 'withdrawal_standard_required';
      end if;
    elsif to_jsonb(new)->>'legal_mode' = 'replacement' and (tg_op = 'INSERT'
      or (to_jsonb(new)->>'status' in ('submitted', 'approved', 'published') and to_jsonb(new)->>'status' is distinct from to_jsonb(old)->>'status')) then
      raise exception using errcode = '23514', message = 'withdrawal_standard_required';
    end if;
  end if;
  return new;
end $function$;
revoke all on function public.gridex_guard_withdrawal_text_v1() from public, anon, authenticated;
create trigger tenant_legal_overrides_withdrawal_text before insert or update on public.tenant_legal_overrides
  for each row execute function public.gridex_guard_withdrawal_text_v1();
create trigger tenant_legal_module_choices_withdrawal_text before insert on public.tenant_legal_module_choices
  for each row execute function public.gridex_guard_withdrawal_text_v1();

CREATE OR REPLACE FUNCTION public.gridex_pick_legal_source_v1(p_company_id uuid, p_contract_product_version_id uuid, p_module_key text)
 RETURNS TABLE(origin text, title text, body text, legal_template_version_id uuid, tenant_legal_override_id uuid, template_version text, choice_id uuid, problem text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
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
    if p_module_key in ('withdrawal_right', 'withdrawal_form') then
      return query select null::text, null::text, null::text, null::uuid, v_override.id, null::text, v_choice.id,
        'withdrawal_standard_required'::text;
      return;
    end if;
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
end $function$;

drop function public.gridex_published_offer_legal_status_v1(uuid);
CREATE FUNCTION public.gridex_published_offer_legal_status_v1(p_company_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(company_id uuid, offer_kind text, offer_id uuid, offer_name text, contract_product_id uuid, customer_type text, required_modules text[], legal_bundle_version_id uuid, outdated_modules text[], withdrawal_problem text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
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
      from (
        select unnest(cpv.required_legal_modules)
        union
        -- A consumer offer needs these even when its version was made before they were required.
        select unnest(array['withdrawal_right', 'withdrawal_form']) where cpv.customer_type <> 'business'
      ) m(module_key)
      cross join lateral public.gridex_pick_legal_source_v1(o.company_id, o.contract_product_version_id, m.module_key) s
      left join public.legal_bundle_version_documents d
        on d.legal_bundle_version_id = o.legal_bundle_version_id and d.module_key = m.module_key
      where d.id is null or s.problem is not null
        or d.legal_template_version_id is distinct from s.legal_template_version_id
        or d.tenant_legal_override_id is distinct from s.tenant_legal_override_id
        or (cpv.customer_type <> 'business' and m.module_key in ('withdrawal_right', 'withdrawal_form')
          and public.gridex_withdrawal_document_problem_v1(d.id) is not null)
        -- Same source, but the company's own details or the layout of the addendum have changed.
        or (profile.data is not null
          and d.rendered_body is distinct from public.gridex_render_legal_document(s.body, profile.data, to_jsonb(company)))
    ), '{}'::text[]),
    case when cpv.customer_type <> 'business' then public.gridex_legal_bundle_withdrawal_problem_v1(o.legal_bundle_version_id) end
  from offers o
  join public.contract_product_versions cpv on cpv.id = o.contract_product_version_id
  join public.companies company on company.id = o.company_id
  left join lateral (
    select to_jsonb(lp) as data from public.tenant_legal_profiles lp where lp.company_id = o.company_id limit 1
  ) profile on true
$function$;
revoke all on function public.gridex_published_offer_legal_status_v1(uuid) from public, anon, authenticated;
grant execute on function public.gridex_published_offer_legal_status_v1(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.gridex_validate_contract_readiness_v2(p_company_id uuid, p_contract_offer_id uuid, p_operation text, p_channel text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  o public.contract_offers%rowtype;
  v_operation text:=lower(nullif(btrim(coalesce(p_operation,'')),''));
  v_channel text:=lower(nullif(btrim(coalesce(p_channel,'')),''));
  v_blockers jsonb:='[]'::jsonb;
  v_snapshot jsonb:='{}'::jsonb;
  v_components jsonb:='[]'::jsonb;
  v_price_areas text[]:='{}'::text[];
  v_area text;
  v_resolution text;
  v_expected_resolution text;
  v_energy_direction text;
  v_production_enabled boolean:=false;
  v_spot_weight numeric;
  v_portfolio_weight numeric;
  v_fixed_weight numeric;
  v_required_modules text[]:='{}'::text[];
  v_module text;
  v_template_version_id uuid;
  v_template_title text;
  v_template_body text;
  v_override_id uuid;
  v_override_mode text;
  v_override_title text;
  v_override_body text;
  v_source_title text;
  v_source_body text;
  v_rendered_title text;
  v_rendered_body text;
  v_unresolved text[]:='{}'::text[];
  v_profile jsonb;
  v_company jsonb;
  v_can_execute boolean;
begin
  if v_operation is null or v_operation not in (
    'publish_version','activate_channel','resume_channel','close','archive','delete'
  ) then
    v_blockers:=v_blockers||jsonb_build_array(
      public.gridex_contract_readiness_blocker_v2(
        'invalid_readiness_operation','operation',
        'Okänd readinessoperation.',to_jsonb(v_operation)
      )
    );
    return jsonb_build_object(
      'ok',false,'status','blocked','can_execute',false,'can_publish',false,
      'operation',v_operation,'channel',v_channel,'code','contract_not_ready',
      'blockers',v_blockers,'evaluated_at',now()
    );
  end if;

  if v_operation in ('activate_channel','resume_channel')
     and (v_channel is null or v_channel not in ('internal','website','api','partner','phone')) then
    v_blockers:=v_blockers||jsonb_build_array(
      public.gridex_contract_readiness_blocker_v2(
        'invalid_contract_channel','channel',
        'Kanalen måste vara internal, website, api, partner eller phone.',
        to_jsonb(v_channel)
      )
    );
  end if;

  select * into o
  from public.contract_offers co
  where co.id=p_contract_offer_id and co.company_id=p_company_id;

  if not found then
    v_blockers:=v_blockers||jsonb_build_array(
      public.gridex_contract_readiness_blocker_v2(
        'contract_offer_not_found','contract_offer_id',
        'Avtalsversionen hittades inte för valt bolag.',
        to_jsonb(p_contract_offer_id),'contract_offer',p_contract_offer_id
      )
    );
    return jsonb_build_object(
      'ok',false,'status','blocked','can_execute',false,'can_publish',false,
      'operation',v_operation,'channel',v_channel,'code','contract_not_ready',
      'blockers',v_blockers,'evaluated_at',now()
    );
  end if;

  if v_operation='publish_version' and o.lifecycle_status not in ('draft','ready','paused') then
    v_blockers:=v_blockers||jsonb_build_array(
      public.gridex_contract_readiness_blocker_v2(
        'lifecycle_status_not_publishable','lifecycle_status',
        'Endast draft, ready eller paused kan publiceras som en immutable avtalsversion.',
        to_jsonb(o.lifecycle_status),'contract_offer',o.id
      )
    );
  elsif v_operation in ('activate_channel','resume_channel')
        and o.lifecycle_status not in ('published','paused') then
    v_blockers:=v_blockers||jsonb_build_array(
      public.gridex_contract_readiness_blocker_v2(
        'lifecycle_status_not_channel_activatable','lifecycle_status',
        'Kanalen kan endast aktiveras för en publicerad eller pausad avtalsversion.',
        to_jsonb(o.lifecycle_status),'contract_offer',o.id
      )
    );
  elsif v_operation='close' and o.lifecycle_status not in ('draft','ready','published','paused') then
    v_blockers:=v_blockers||jsonb_build_array(
      public.gridex_contract_readiness_blocker_v2(
        case
          when o.lifecycle_status='closed' then 'contract_already_closed'
          when o.lifecycle_status='archived' then 'contract_already_archived'
          else 'lifecycle_status_not_closeable'
        end,
        'lifecycle_status','Endast draft, ready, published eller paused kan stängas.',
        to_jsonb(o.lifecycle_status),'contract_offer',o.id
      )
    );
  elsif v_operation='archive' and o.lifecycle_status not in ('draft','ready','paused','expired','closed','superseded') then
    v_blockers:=v_blockers||jsonb_build_array(
      public.gridex_contract_readiness_blocker_v2(
        'lifecycle_status_not_archivable','lifecycle_status',
        'Publicerade avtal måste först pausas eller stängas innan arkivering.',
        to_jsonb(o.lifecycle_status),'contract_offer',o.id
      )
    );
  elsif v_operation='delete' and o.lifecycle_status not in ('draft','ready') then
    v_blockers:=v_blockers||jsonb_build_array(
      public.gridex_contract_readiness_blocker_v2(
        'permanent_delete_requires_draft','lifecycle_status',
        'Permanent radering är endast tillåten för oanvända draft- eller ready-versioner.',
        to_jsonb(o.lifecycle_status),'contract_offer',o.id
      )
    );
  end if;

  -- Close/archive/delete have their own dependency graph and must not be blocked
  -- by publication-only commercial requirements.
  if v_operation not in ('publish_version','activate_channel','resume_channel') then
    v_can_execute:=jsonb_array_length(v_blockers)=0;
    return jsonb_build_object(
      'ok',v_can_execute,
      'status',case when v_can_execute then 'ready' else 'blocked' end,
      'can_execute',v_can_execute,'can_publish',v_can_execute,
      'operation',v_operation,'channel',v_channel,
      'code',case when v_can_execute then 'contract_ready' else 'contract_not_ready' end,
      'blockers',v_blockers,'lifecycle_status',o.lifecycle_status,
      'evaluated_at',now()
    );
  end if;

  v_snapshot:=coalesce(o.commercial_snapshot,'{}'::jsonb);
  v_components:=case
    when jsonb_typeof(v_snapshot->'base_components')='array' then v_snapshot->'base_components'
    when jsonb_typeof(v_snapshot->'pricing_snapshot'->'base_components')='array'
      then v_snapshot->'pricing_snapshot'->'base_components'
    else '[]'::jsonb
  end;
  v_production_enabled:=lower(coalesce(v_snapshot#>>'{production,enabled}','false'))='true';
  v_energy_direction:=lower(nullif(btrim(v_snapshot->>'energy_direction'),''));
  if v_energy_direction is null then
    -- Compatibility for immutable snapshots created before direction became
    -- explicit. All newly written snapshots carry this field.
    v_energy_direction:=case when v_production_enabled then 'production' else 'consumption' end;
  end if;
  v_resolution:=lower(nullif(btrim(coalesce(
    v_snapshot->>'interval_resolution',
    v_snapshot#>>'{pricing,interval_resolution}',
    v_snapshot->>'resolution'
  )),''));
  v_expected_resolution:=case
    when o.contract_type in ('variable_monthly','spot') then 'monthly'
    when o.contract_type='variable_hourly' then 'hourly'
    when o.contract_type='variable_quarterly' then 'quarterly'
    when o.contract_type='fixed' then 'fixed'
    when o.contract_type='portfolio' then 'portfolio'
    else null
  end;

  select coalesce(array_agg(upper(btrim(area)) order by upper(btrim(area))),'{}'::text[])
  into v_price_areas
  from (
    select value as area
    from jsonb_array_elements_text(
      case when jsonb_typeof(v_snapshot->'price_areas')='array'
        then v_snapshot->'price_areas' else '[]'::jsonb end
    )
    where nullif(btrim(value),'') is not null
    union all
    select unnest(cpv.price_areas)
    from public.contract_product_versions cpv
    where cpv.id=o.contract_product_version_id
      and jsonb_array_length(
        case when jsonb_typeof(v_snapshot->'price_areas')='array'
          then v_snapshot->'price_areas' else '[]'::jsonb end
      )=0
  ) areas;

  if nullif(btrim(o.name),'') is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
      'name_missing','name','Internt avtalsnamn saknas.',null,'contract_offer',o.id));
  end if;
  if o.contract_product_id is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
      'canonical_product_missing','contract_product_id','Canonical avtalsprodukt saknas.',null,'contract_offer',o.id));
  end if;
  if o.contract_product_version_id is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
      'canonical_product_version_missing','contract_product_version_id','Canonical immutable avtalsversion saknas.',null,'contract_offer',o.id));
  elsif not exists(
    select 1 from public.contract_product_versions cpv
    where cpv.id=o.contract_product_version_id
      and cpv.contract_product_id=o.contract_product_id
  ) then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
      'canonical_product_version_mismatch','contract_product_version_id','Avtalsversionen tillhör inte vald canonical produkt.',to_jsonb(o.contract_product_version_id),'contract_product_version',o.contract_product_version_id));
  end if;

  if o.contract_product_version_id is not null and not exists(
    select 1 from public.tenant_contract_assignments ta
    where ta.company_id=p_company_id
      and ta.contract_product_version_id=o.contract_product_version_id
      and ta.status in ('active','paused')
  ) then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
      'tenant_assignment_missing','tenant_contract_assignment_id','Aktiv eller pausad tenanttilldelning till exakt avtalsversion saknas.',null,'contract_product_version',o.contract_product_version_id));
  end if;

  if o.contract_product_version_id is not null and not exists(
    select 1 from public.tenant_contract_assignments ta
    join public.tenant_contract_channels ch on ch.assignment_id=ta.id
    where ta.company_id=p_company_id
      and ta.contract_product_version_id=o.contract_product_version_id
      and ch.channel='internal'
      and ch.status in ('active','paused')
  ) then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
      'internal_channel_missing','internal_channel','Intern försäljningskanal saknas för tenanttilldelningen.',null,'contract_product_version',o.contract_product_version_id));
  end if;

  if o.price_plan_id is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('price_plan_missing','price_plan_id','Prisplan saknas.',null,'contract_offer',o.id));
  end if;
  if o.price_plan_version_id is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('price_plan_version_missing','price_plan_version_id','Låst prisversion saknas.',null,'contract_offer',o.id));
  end if;
  if o.price_book_id is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('price_book_missing','price_book_id','Prisbok eller prissnapshot saknas.',null,'contract_offer',o.id));
  end if;
  if o.invoice_fee_sek is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('invoice_fee_missing','invoice_fee_sek','Fakturaavgiften måste vara explicit angiven, även när den är 0.',null,'contract_offer',o.id));
  elsif o.invoice_fee_sek<0 then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('invoice_fee_invalid','invoice_fee_sek','Fakturaavgiften får inte vara negativ.',to_jsonb(o.invoice_fee_sek),'contract_offer',o.id));
  end if;
  if o.vat_rate is null or o.vat_rate<0 or o.vat_rate>1 then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('vat_rate_invalid','vat_rate','Moms måste ligga mellan 0 och 1.',to_jsonb(o.vat_rate),'contract_offer',o.id));
  end if;

  if cardinality(v_price_areas)=0 then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('price_areas_missing','commercial_snapshot.price_areas','Minst ett tillåtet elområde måste anges.',null,'contract_offer',o.id));
  elsif cardinality(v_price_areas)<>(select count(distinct area) from unnest(v_price_areas) area) then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('duplicate_price_areas','commercial_snapshot.price_areas','Elområdeslistan innehåller dubbletter.',to_jsonb(v_price_areas),'contract_offer',o.id));
  end if;
  if exists(select 1 from unnest(v_price_areas) area where area not in ('SE1','SE2','SE3','SE4')) then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('price_area_invalid','commercial_snapshot.price_areas','Elområdet måste vara SE1, SE2, SE3 eller SE4.',to_jsonb(v_price_areas),'contract_offer',o.id));
  end if;

  if o.contract_type='fixed' then
    foreach v_area in array v_price_areas loop
      if not exists(
        select 1
        from jsonb_array_elements(v_components) component
        where lower(coalesce(component->>'source_type',''))='fixed'
          and upper(coalesce(component->>'price_area',''))=v_area
          and coalesce(component->>'fixed_price_sek_per_kwh','') ~ '^[0-9]+([.][0-9]+)?$'
          and (component->>'fixed_price_sek_per_kwh')::numeric>0
      ) then
        v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
          'fixed_price_area_missing','commercial_snapshot.base_components.'||v_area,
          'Fastpris saknas eller är ogiltigt för '||v_area||'.',null,
          'contract_product_version',o.contract_product_version_id,
          jsonb_build_object('price_area',v_area)
        ));
      end if;
    end loop;
  end if;

  if v_resolution is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('resolution_missing','commercial_snapshot.interval_resolution','Prisupplösning saknas i den immutable kommersiella snapshoten.',null,'contract_offer',o.id));
  elsif v_expected_resolution is not null and v_resolution<>v_expected_resolution then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('resolution_mismatch','commercial_snapshot.interval_resolution','Prisupplösningen matchar inte vald avtalsmodell.',to_jsonb(v_resolution),'contract_offer',o.id,jsonb_build_object('expected',v_expected_resolution)));
  elsif o.contract_type='mixed' and v_resolution not in ('monthly','hourly','quarterly') then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('resolution_mismatch','commercial_snapshot.interval_resolution','Mixavtal måste använda monthly, hourly eller quarterly.',to_jsonb(v_resolution),'contract_offer',o.id));
  end if;

  if v_energy_direction not in ('consumption','production') then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
      'energy_direction_invalid','commercial_snapshot.energy_direction',
      'Avtalsriktningen måste vara consumption eller production.',to_jsonb(v_energy_direction),
      'contract_offer',o.id
    ));
  end if;
  if v_production_enabled and v_energy_direction<>'production' then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
      'production_direction_mismatch','commercial_snapshot.energy_direction',
      'Produktionsersättning är aktiverad men avtalsriktningen är inte production.',to_jsonb(v_energy_direction),
      'contract_offer',o.id
    ));
  elsif not v_production_enabled and v_energy_direction='production' then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
      'production_configuration_missing','commercial_snapshot.production.enabled',
      'Avtalsriktningen är production men produktionskonfigurationen är inte aktiverad.',to_jsonb(false),
      'contract_offer',o.id
    ));
  end if;
  if v_production_enabled then
    if nullif(v_snapshot#>>'{production,settlement_mode}','') is null then
      v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('production_settlement_mode_missing','commercial_snapshot.production.settlement_mode','Produktionsavtalet saknar avräkningsmodell.',null,'contract_offer',o.id));
    end if;
    if coalesce(
      case when coalesce(v_snapshot#>>'{production,compensation_ore_per_kwh}','') ~ '^[0-9]+([.][0-9]+)?$'
        then (v_snapshot#>>'{production,compensation_ore_per_kwh}')::numeric end,
      0
    )<=0 then
      v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('production_compensation_missing','commercial_snapshot.production.compensation_ore_per_kwh','Produktionsavtalet saknar en positiv ersättningsnivå.',null,'contract_offer',o.id));
    end if;
  end if;

  if o.valid_from is not null and o.valid_to is not null and o.valid_to<o.valid_from then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('invalid_validity_period','valid_to','Giltig till ligger före giltig från.',to_jsonb(o.valid_to),'contract_offer',o.id));
  end if;
  if o.max_customers is not null and o.max_customers<=0 then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('invalid_max_customers','max_customers','Max antal kunder måste vara större än 0.',to_jsonb(o.max_customers),'contract_offer',o.id));
  end if;
  if coalesce(o.automatic_renewal,false) and o.automatic_renewal_term_months is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('automatic_renewal_term_missing','automatic_renewal_term_months','Automatisk förlängning saknar förlängningsperiod.',null,'contract_offer',o.id));
  end if;
  if o.discount_value is not null and o.discount_months is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('discount_months_missing','discount_months','Rabattvärde finns men rabattperiod saknas.',null,'contract_offer',o.id));
  end if;
  if o.contract_type in ('portfolio','mixed') and nullif(v_snapshot#>>'{portfolio_method,portfolio_id}','') is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('portfolio_id_missing','commercial_snapshot.portfolio_method.portfolio_id','Portfölj- eller mixavtal saknar portfölj-ID.',null,'contract_offer',o.id));
  end if;
  if o.contract_type in ('portfolio','mixed') then
    v_spot_weight:=case
      when coalesce(v_snapshot#>>'{portfolio_method,mix_shares,spot_weight_percent}','') ~ '^-?[0-9]+([.][0-9]+)?$'
        then (v_snapshot#>>'{portfolio_method,mix_shares,spot_weight_percent}')::numeric
      else null
    end;
    v_portfolio_weight:=case
      when coalesce(v_snapshot#>>'{portfolio_method,mix_shares,portfolio_weight_percent}','') ~ '^-?[0-9]+([.][0-9]+)?$'
        then (v_snapshot#>>'{portfolio_method,mix_shares,portfolio_weight_percent}')::numeric
      else null
    end;
    v_fixed_weight:=case
      when coalesce(v_snapshot#>>'{portfolio_method,mix_shares,fixed_weight_percent}','') ~ '^-?[0-9]+([.][0-9]+)?$'
        then (v_snapshot#>>'{portfolio_method,mix_shares,fixed_weight_percent}')::numeric
      else null
    end;
    if v_spot_weight is null or v_portfolio_weight is null or v_fixed_weight is null
       or v_spot_weight<0 or v_portfolio_weight<0 or v_fixed_weight<0
       or v_spot_weight+v_portfolio_weight+v_fixed_weight<>100 then
      v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
        'pricing_weights_invalid','commercial_snapshot.portfolio_method.mix_shares',
        'Spot-, portfölj- och fastvikter måste vara numeriska, icke-negativa och summera till 100 procent.',
        jsonb_build_object(
          'spot_weight_percent',v_snapshot#>>'{portfolio_method,mix_shares,spot_weight_percent}',
          'portfolio_weight_percent',v_snapshot#>>'{portfolio_method,mix_shares,portfolio_weight_percent}',
          'fixed_weight_percent',v_snapshot#>>'{portfolio_method,mix_shares,fixed_weight_percent}'
        ),'contract_offer',o.id
      ));
    end if;
  end if;

  if not exists(
    select 1 from public.platform_go_live_readiness_v readiness
    where readiness.company_id=p_company_id
      and readiness.has_actor_setting and readiness.has_brp
      and readiness.has_prodat_route and readiness.has_utilts_route
      and readiness.has_sender_identity
  ) then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('tenant_go_live_not_ready','company_id','Tenantens produktionsrouting, BRP eller avsändaridentitet är inte komplett.',to_jsonb(p_company_id),'company',p_company_id));
  end if;

  select to_jsonb(lp) into v_profile
  from public.tenant_legal_profiles lp
  where lp.company_id=p_company_id
    and lp.completeness_status in ('complete','verified')
    and not coalesce(lp.review_required,false);
  if v_profile is null then
    v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2('tenant_legal_profile_not_ready','tenant_legal_profile','Tenantens juridiska profil är inte komplett och granskad.',null,'company',p_company_id));
  end if;
  select to_jsonb(company_row) into v_company
  from public.companies company_row
  where company_row.id=p_company_id;

  select cpv.required_legal_modules
  into v_required_modules
  from public.contract_product_versions cpv
  where cpv.id=o.contract_product_version_id
    and cpv.contract_product_id=o.contract_product_id;
  if coalesce(cardinality(v_required_modules),0)=0 then
    v_required_modules:=public.gridex_required_legal_modules(
      o.customer_type,o.contract_type,'website',coalesce(o.automatic_renewal,false),
      coalesce(o.power_of_attorney_required,true),v_production_enabled
    );
  end if;

  if v_operation='publish_version' then
    -- Preview the exact canonical legal source selection used by
    -- gridex_materialize_legal_bundle_version. No legacy legal_bundle row is
    -- required for a draft.
    foreach v_module in array coalesce(v_required_modules,'{}'::text[]) loop
      v_template_version_id:=null;
      v_template_title:=null;
      v_template_body:=null;
      v_override_id:=null;
      v_override_mode:=null;
      v_override_title:=null;
      v_override_body:=null;
      v_source_title:=null;
      v_source_body:=null;

      select picked.title,picked.body,picked.problem,picked.legal_template_version_id,picked.tenant_legal_override_id
      into v_source_title,v_source_body,v_template_title,v_template_version_id,v_override_id
      from public.gridex_pick_legal_source_v1(p_company_id,o.contract_product_version_id,v_module) picked;
      if v_template_title is not null then
        select lt.name into v_override_title from public.legal_templates lt where lt.module_key=v_module;
        v_override_title:=coalesce(v_override_title,v_module);
        v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
          case v_template_title when 'withdrawal_standard_required' then 'withdrawal_information_own_text' else 'required_legal_module_missing' end,'legal_sources.'||v_module,
          case v_template_title
            when 'own_text_missing' then 'Avtalsdelen "'||v_override_title||'" ska ha bolagets egen text, men den är inte publicerad. Välj en publicerad text eller standardtexten.'
            when 'withdrawal_standard_required' then 'Avtalsdelen "'||v_override_title||'" har bolagets egen hela text. Standardtexten måste finnas med, annars kan signeringslänkar inte skickas. Välj standardtexten, med eller utan tillägg, under Villkor på bolaget.'
            when 'addendum_without_standard' then 'Avtalsdelen "'||v_override_title||'" har ett tillägg men ingen publicerad standardtext att lägga det till. Publicera standardtexten eller välj en egen hel text.'
            else 'Avtalsdelen "'||v_override_title||'" saknar publicerad text.' end,null,
          'contract_product_version',o.contract_product_version_id,
          jsonb_build_object('module_key',v_module,'reason',v_template_title)
        ));
        continue;
      end if;

      if o.customer_type is distinct from 'business' and v_module in ('withdrawal_right','withdrawal_form') and not exists(
        select 1 from public.legal_template_versions version_row
        join public.withdrawal_information_approved_versions approved
          on approved.module_key=v_module
         and approved.content_sha256=encode(sha256(convert_to(version_row.title||E'\n'||version_row.body,'UTF8')),'hex')
        where version_row.id=v_template_version_id
      ) then
        select lt.name into v_override_title from public.legal_templates lt where lt.module_key=v_module;
        v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
          'withdrawal_information_not_approved','legal_sources.'||v_module,
          case when v_override_id is not null
            then 'Tillägget till avtalsdelen "'||coalesce(v_override_title,v_module)||'" hör till en äldre standardtext. Spara tillägget på nytt under Villkor på bolaget, så att det läggs till den godkända standardtexten.'
            else 'Standardtexten för avtalsdelen "'||coalesce(v_override_title,v_module)||'" är inte den godkända ångerinformationen. Signeringslänkar kan inte skickas förrän den godkända standardtexten är publicerad.' end,null,
          'contract_product_version',o.contract_product_version_id,jsonb_build_object('module_key',v_module)
        ));
      end if;

      if v_profile is not null then
        v_rendered_title:=public.gridex_render_legal_document(v_source_title,v_profile,v_company);
        v_rendered_body:=public.gridex_render_legal_document(v_source_body,v_profile,v_company);
        select coalesce(array_agg(distinct match_value[1] order by match_value[1]),'{}'::text[])
        into v_unresolved
        from regexp_matches(
          v_rendered_title||E'\n'||v_rendered_body,
          '\{\{[[:space:]]*([a-zA-Z0-9_.-]+)[[:space:]]*\}\}',
          'g'
        ) as matches(match_value);
        if cardinality(v_unresolved)>0 then
          v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
            'unresolved_legal_variables','legal_sources.'||v_module,
            'Juridikmodulen innehåller olösta mallvariabler.',to_jsonb(v_unresolved),
            'contract_product_version',o.contract_product_version_id,jsonb_build_object('module_key',v_module)
          ));
        end if;
        if o.customer_type is distinct from 'business' and v_module in ('withdrawal_right','withdrawal_form')
           and split_part(v_rendered_body,E'\n\nTillägg från ',1) ~ ', ,|: ,|,\s*(\.|\n)' then
          v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
            'withdrawal_company_details_missing','tenant_legal_profile',
            'Ångerinformationen saknar bolagets namn, adress eller e-post. Fyll i bolagsuppgifterna.',null,
            'contract_product_version',o.contract_product_version_id,jsonb_build_object('module_key',v_module)
          ));
        end if;
      end if;
    end loop;
  else
    -- Channel activation is bound to the immutable bundle created by internal
    -- publication. Preview and commit therefore inspect the exact same locked
    -- legal bundle version.
    if o.legal_bundle_version_id is null then
      v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
        'legal_bundle_version_missing','legal_bundle_version_id',
        'Låst juridikversion saknas. Publicera avtalsversionen internt först.',null,
        'contract_offer',o.id
      ));
    elsif not exists(
      select 1 from public.legal_bundle_versions lbv
      where lbv.id=o.legal_bundle_version_id
        and lbv.company_id=p_company_id
        and lbv.contract_product_version_id=o.contract_product_version_id
        and lbv.status='published'
        and lbv.locked_at is not null
        and coalesce(cardinality(lbv.unresolved_variables),0)=0
    ) then
      v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
        'legal_bundle_version_not_ready','legal_bundle_version_id',
        'Juridikversionen är inte publicerad, låst och fri från olösta variabler.',
        to_jsonb(o.legal_bundle_version_id),'legal_bundle_version',o.legal_bundle_version_id
      ));
    else
      foreach v_module in array coalesce(v_required_modules,'{}'::text[]) loop
        if not exists(
          select 1 from public.legal_bundle_version_documents document
          where document.legal_bundle_version_id=o.legal_bundle_version_id
            and document.module_key=v_module
            and coalesce(cardinality(document.unresolved_variables),0)=0
        ) then
          v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
            'required_legal_module_missing','legal_bundle_version.'||v_module,
            'Den låsta juridikversionen saknar obligatorisk modul: '||v_module||'.',null,
            'legal_bundle_version',o.legal_bundle_version_id,jsonb_build_object('module_key',v_module)
          ));
        end if;
      end loop;
      if o.customer_type is distinct from 'business'
         and public.gridex_legal_bundle_withdrawal_problem_v1(o.legal_bundle_version_id) is not null then
        v_blockers:=v_blockers||jsonb_build_array(public.gridex_contract_readiness_blocker_v2(
          'withdrawal_information_outdated','legal_bundle_version.withdrawal',
          'Avtalets låsta villkor saknar fullständig ångerinformation, så signeringslänkar kan inte skickas. Skapa en ny version av avtalet och publicera den.',null,
          'legal_bundle_version',o.legal_bundle_version_id,
          jsonb_build_object('reason',public.gridex_legal_bundle_withdrawal_problem_v1(o.legal_bundle_version_id))
        ));
      end if;
    end if;
  end if;

  v_can_execute:=jsonb_array_length(v_blockers)=0;
  return jsonb_build_object(
    'ok',v_can_execute,
    'status',case when v_can_execute then 'ready' else 'blocked' end,
    'can_execute',v_can_execute,
    'can_publish',v_can_execute,
    'operation',v_operation,
    'channel',v_channel,
    'code',case when v_can_execute then 'contract_ready' else 'contract_not_ready' end,
    'blockers',v_blockers,
    'lifecycle_status',o.lifecycle_status,
    'resolution',v_resolution,
    'expected_resolution',v_expected_resolution,
    'energy_direction',v_energy_direction,
    'required_legal_modules',to_jsonb(v_required_modules),
    'evaluated_at',now()
  );
end $function$;
