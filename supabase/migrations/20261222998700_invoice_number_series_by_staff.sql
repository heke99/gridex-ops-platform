-- Bolagets nummerserie för fakturor läggs upp av personalen under Faktureringsinställningar.
--
--   * Serien gäller bolaget och den fakturamiljö som är vald under Fakturapartner. Miljön gissas aldrig.
--   * Ett nummer kan aldrig komma igen: nästa nummer kan höjas men inte sänkas, en ny serie börjar över de nummer som
--     redan är använda, och en förkortning kan inte delas med en annan av bolagets serier.
--   * En fakturafil skapas inte utan nummerserie. Annars går filen inte att bekräfta och fakturorna inte att utfärda.
--   * Ett nummer längre än seriens utfyllnad kortades tyst (lpad) och hade blivit ett redan använt nummer. Rättat.
--
-- Kräver 20261222998600.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local check_function_bodies = on;

create function pg_temp.gridex_patch_v1(p_signature text, p_anchors text[], p_replacements text[]) returns void
language plpgsql as $patch$
declare
  v_oid oid := to_regprocedure(p_signature);
  v_body text;
  v_new text;
  v_definition text;
begin
  if v_oid is null then
    raise exception 'patch_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid) into strict v_body, v_definition from pg_catalog.pg_proc p where p.oid = v_oid;
  v_new := v_body;
  for i in 1 .. cardinality(p_anchors) loop
    if (length(v_new) - length(replace(v_new, p_anchors[i], ''))) <> length(p_anchors[i]) then
      raise exception 'patch_anchor_count:%:%', p_signature, i using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[i], p_replacements[i]);
  end loop;
  if (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'patch_body_count:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
end;
$patch$;

-- Lägsta nummer en serie får fortsätta på. Den andra miljöns nummer räknas bara när förkortningen är densamma.
create function gridex_invoice_groups.lowest_next_invoice_number_v1(p_company uuid, p_environment text, p_series text, p_prefix text) returns bigint
language sql stable set search_path = pg_catalog as $body$
  with used as (
    select i.invoice_number as number, e.environment from public.customer_invoices i
      left join public.invoice_export_items e on (e.company_id, e.id) = (i.company_id, i.invoice_export_item_id)
      where i.company_id = p_company and i.invoice_number is not null
    union all select o.number, null from gridex_invoice_groups.issue_outcomes o where o.company_id = p_company
    union all select c.credit_number, null from gridex_invoice_groups.full_credit_test_issues c where c.company_id = p_company
    union all select r.replacement_number, null from gridex_invoice_groups.test_replacement_issues r where r.company_id = p_company
  ), digits as (
    select regexp_replace(number, '[^0-9]', '', 'g') as value from used
    where environment is null or environment = p_environment or upper(split_part(number, '-', 1)) = p_prefix
  )
  -- A longer number comes from another system and is above what a series can reach.
  select greatest(1, coalesce((select s.next_number from public.company_number_sequences s where s.company_id = p_company and s.sequence_key = p_series), 1),
    coalesce((select max(value::bigint) + 1 from digits where value ~ '^0*[0-9]{1,9}$'), 1))
$body$;

create function public.gridex_read_invoice_number_series_v1(p_company_id uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog as $body$
  select jsonb_build_object('companyId', c.id, 'provider', c.invoice_export_target_system, 'environment', c.billing_provider_environment,
    'series', case when k.active is not null then jsonb_build_object('prefix', s.prefix, 'nextNumber', s.next_number, 'padding', s.padding) end,
    -- The series of this environment that is not in use, after a change of environment.
    'earlier', case when k.active is null and s.sequence_key is not null then jsonb_build_object('prefix', s.prefix, 'nextNumber', s.next_number, 'padding', s.padding) end,
    'lowestNext', gridex_invoice_groups.lowest_next_invoice_number_v1(c.id, c.billing_provider_environment, s.sequence_key, null))
  from public.companies c
  cross join lateral (select gridex_invoice_groups.qualified_internal_series(c.id, c.billing_provider_environment) as active) k
  left join public.company_number_sequences s on s.company_id = c.id
    and s.sequence_key = coalesce(k.active, 'invoice_series_' || c.billing_provider_environment)
  where c.id = p_company_id
$body$;

create function public.gridex_save_invoice_number_series_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_prefix text, p_next_number bigint, p_expected_next bigint
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $body$
declare
  v_company public.companies%rowtype;
  v_series public.company_number_sequences%rowtype;
  v_key text;
  v_settings jsonb;
  v_profile jsonb;
  v_consolidation jsonb;
  v_active text;
  v_lowest bigint;
begin
  if p_company_id is null or p_actor_user_id is null
     or public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing.settings.manage') is not true then
    raise exception 'invoice_series_forbidden' using errcode = '42501';
  end if;
  if p_prefix is null or p_prefix !~ '^[A-Z]{2,8}$' then
    raise exception 'invoice_series_prefix_invalid' using errcode = '22023';
  end if;
  if p_next_number is null or p_next_number not between 1 and 900000000 then
    raise exception 'invoice_series_number_invalid' using errcode = '22023';
  end if;
  -- The writers that issue numbers hold this row, so no number is issued meanwhile.
  select * into v_company from public.companies c where c.id = p_company_id for update;
  if not found or v_company.is_active is not true or v_company.status not in ('active', 'onboarding') then
    raise exception 'invoice_series_company_not_operational' using errcode = '55000';
  end if;
  if v_company.billing_provider_environment is null then
    raise exception 'invoice_series_environment_missing' using errcode = '55000';
  end if;
  if p_environment is distinct from v_company.billing_provider_environment then
    raise exception 'invoice_series_changed' using errcode = '40001';
  end if;

  v_settings := case when jsonb_typeof(v_company.billing_settings) = 'object' then v_company.billing_settings else '{}'::jsonb end;
  v_profile := case when jsonb_typeof(v_settings->'invoice_profile') = 'object' then v_settings->'invoice_profile' else '{}'::jsonb end;
  v_consolidation := case when jsonb_typeof(v_profile->'consolidation') = 'object' then v_profile->'consolidation' else '{}'::jsonb end;
  if coalesce(v_consolidation->>'issuer_company_id', p_company_id::text) <> p_company_id::text
     or coalesce(v_consolidation->>'issue_authority', 'internal_issuer') <> 'internal_issuer' then
    raise exception 'invoice_series_other_issuer' using errcode = '55000';
  end if;
  v_active := gridex_invoice_groups.qualified_internal_series(p_company_id, p_environment);
  v_key := coalesce(v_active, 'invoice_series_' || p_environment);
  select * into v_series from public.company_number_sequences s where s.company_id = p_company_id and s.sequence_key = v_key for update;
  if v_series.next_number is distinct from p_expected_next then
    raise exception 'invoice_series_changed' using errcode = '40001';
  end if;
  if v_active is not null and v_series.prefix = p_prefix and v_series.next_number = p_next_number then
    return jsonb_build_object('changed', false, 'environment', p_environment, 'prefix', p_prefix, 'nextNumber', p_next_number);
  end if;

  -- Kreditnotornas nummer börjar alltid med KR.
  if v_series.prefix is distinct from p_prefix and (p_prefix = 'KR'
     or exists (select from public.company_number_sequences s where s.company_id = p_company_id and s.sequence_key <> v_key and s.prefix = p_prefix)) then
    raise exception 'invoice_series_prefix_taken' using errcode = '23505';
  end if;
  if v_series.next_number > p_next_number then
    raise exception 'invoice_series_number_lowered' using errcode = '23514', detail = v_series.next_number::text;
  end if;
  if (v_series.prefix, v_series.next_number) is distinct from (p_prefix, p_next_number) then
    v_lowest := gridex_invoice_groups.lowest_next_invoice_number_v1(p_company_id, p_environment, v_key, p_prefix);
    if p_next_number < v_lowest then
      raise exception 'invoice_series_number_used' using errcode = '23514', detail = v_lowest::text;
    end if;
  end if;

  insert into public.company_number_sequences as s (company_id, sequence_key, prefix, next_number, padding, metadata)
  values (p_company_id, v_key, p_prefix, p_next_number, 6,
    jsonb_build_object('invoice_issuer', jsonb_build_object('company_id', p_company_id::text, 'environment', p_environment)))
  on conflict (company_id, sequence_key) do update set prefix = excluded.prefix, next_number = excluded.next_number,
    metadata = s.metadata || excluded.metadata, updated_at = clock_timestamp();
  update public.companies set updated_at = clock_timestamp(), updated_by = p_actor_user_id,
    billing_settings = v_settings || jsonb_build_object('invoice_profile', v_profile || jsonb_build_object('consolidation', v_consolidation
      || jsonb_build_object('issuer_company_id', p_company_id::text, 'environment', p_environment, 'issuer_series_key', v_key, 'issue_authority', 'internal_issuer')))
  where id = p_company_id;
  if gridex_invoice_groups.qualified_internal_series(p_company_id, p_environment) is distinct from v_key then
    raise exception 'invoice_series_not_in_effect' using errcode = '55000';
  end if;

  insert into public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values, new_values, metadata, resource_type, resource_id)
  values (p_company_id, p_actor_user_id, 'user', 'company', p_company_id::text, 'invoice_number_series_saved',
    case when v_series.sequence_key is not null then jsonb_build_object('series_key', v_key, 'prefix', v_series.prefix, 'next_number', v_series.next_number, 'in_use', v_active is not null) end,
    jsonb_build_object('series_key', v_key, 'prefix', p_prefix, 'next_number', p_next_number, 'in_use', true),
    jsonb_build_object('environment', p_environment, 'source', 'ops_billing_settings'), 'company', p_company_id::text);
  return jsonb_build_object('changed', true, 'environment', p_environment, 'prefix', p_prefix, 'nextNumber', p_next_number);
end
$body$;

revoke all on function gridex_invoice_groups.lowest_next_invoice_number_v1(uuid, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.gridex_read_invoice_number_series_v1(uuid) from public, anon, authenticated;
grant execute on function public.gridex_read_invoice_number_series_v1(uuid) to service_role;
revoke all on function public.gridex_save_invoice_number_series_v1(uuid, uuid, text, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.gridex_save_invoice_number_series_v1(uuid, uuid, text, text, bigint, bigint) to service_role;

-- Också en skrivning vid sidan av funktionerna stoppas: en fakturaserie går aldrig bakåt.
create function public.gridex_invoice_series_never_goes_back_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog as $body$
begin
  raise exception 'invoice_series_number_lowered' using errcode = '23514', detail = old.next_number::text;
end
$body$;
revoke all on function public.gridex_invoice_series_never_goes_back_v1() from public, anon, authenticated, service_role;
create trigger company_number_sequences_invoice_series_never_goes_back before update on public.company_number_sequences for each row
  when (old.metadata ? 'invoice_issuer' and (new.next_number < old.next_number
    or (new.company_id, new.sequence_key) is distinct from (old.company_id, old.sequence_key)
    or new.metadata->'invoice_issuer' is distinct from old.metadata->'invoice_issuer'))
  execute function public.gridex_invoice_series_never_goes_back_v1();

-- Fyll ut till minst seriens längd, men korta aldrig numret.
do $padding$
declare
  v_definition text := pg_get_functiondef('public.gridex_next_document_number(uuid,text,text)'::regprocedure);
  v_new text := replace(v_definition, 'lpad(v_number::text, v_padding,', 'lpad(v_number::text, greatest(v_padding, length(v_number::text)),');
begin
  if (length(v_new) - length(v_definition)) <> 3 * length('greatest(, length(v_number::text))') then
    raise exception 'patch_anchor_count:gridex_next_document_number' using errcode = '55000';
  end if;
  execute v_new;
end
$padding$;

-- Ingen fakturafil utan nummerserie, oavsett filleverantör.
select pg_temp.gridex_patch_v1('public.gridex_issue_nordfin_invoice_numbers_v1(uuid,text,uuid[],uuid)',
  array[$r$      IF series IS NULL AND company.invoice_export_target_system='file_export' THEN
        RETURN jsonb_build_object('issued','[]'::jsonb,'existing',existing);
      END IF;
$r$], array['']);
drop function pg_temp.gridex_patch_v1(text, text[], text[]);

commit;
