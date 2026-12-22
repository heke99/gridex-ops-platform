-- Registrering, nätägarsvar och avtalsutskick på en anläggning som bolaget haft en tidigare kund på
-- (20261224990100): en avslutad anläggning hindrar inte, en pågående ger ett väntande anspråk och ärende.
-- Slutkropparna är oförändrade utom vid ID-kontrollerna.

-- Gör ID:t ledigt om det går, annars sparas anspråket på anläggningen. true = ID:t kan skrivas nu.
CREATE OR REPLACE FUNCTION gridex_private.prepare_site_facility_v1(p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_facility_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_id text := public.gridex_normalize_facility_id(p_facility_id);
  v_status text;
  v_point uuid;
BEGIN
  IF v_id IS NULL THEN RETURN true; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gridex-facility:' || p_company_id::text || ':' || v_id, 0));
  v_status := public.gridex_facility_holder_v1(p_company_id, p_customer_id, p_facility_id) ->> 'status';
  IF v_status = 'none' THEN RETURN true; END IF;
  IF v_status <> 'free' THEN
    UPDATE public.customer_sites s SET claimed_facility_id = btrim(p_facility_id), updated_at = statement_timestamp()
     WHERE s.id = p_site_id AND s.company_id = p_company_id AND s.customer_id = p_customer_id;
    RETURN false;
  END IF;
  PERFORM gridex_private.release_ended_facility_v1(p_company_id, p_customer_id, v_id);
  SELECT p.id INTO v_point FROM public.metering_points p
   WHERE p.company_id = p_company_id AND p.normalized_metering_point_id = v_id AND p.customer_id IS DISTINCT FROM p_customer_id;
  IF v_point IS NOT NULL THEN
    PERFORM public.gridex_transfer_metering_point_customer_v1(p_company_id, v_point, p_customer_id, p_site_id,
      (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
  END IF;
  RETURN true;
END
$function$;
REVOKE ALL ON FUNCTION gridex_private.prepare_site_facility_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_private.prepare_site_facility_v1(uuid, uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_onboard_customer_graph_core(p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_company_id uuid;
  v_channel text;
  v_idempotency_key text;
  v_correlation_id uuid;
  v_operation public.customer_onboarding_operations%rowtype;
  v_customer_payload jsonb;
  v_site_payload jsonb;
  v_meter_payload jsonb;
  v_contract_payload jsonb;
  v_price_payload jsonb;
  v_legal_payload jsonb;
  v_poa_payload jsonb;
  v_contact_payload jsonb;
  v_address_payload jsonb;
  v_application_payload jsonb;
  v_task_payload jsonb;
  v_info_request_payload jsonb;
  v_existing_customer_id uuid;
  v_existing_site_id uuid;
  v_existing_metering_point_id uuid;
  v_customer_id uuid;
  v_contact_id uuid;
  v_address_id uuid;
  v_site_id uuid;
  v_metering_point_id uuid;
  v_contract_id uuid;
  v_price_snapshot_id uuid;
  v_power_of_attorney_id uuid;
  v_authorization_document_id uuid;
  v_authorization_scope_id uuid;
  v_legal_snapshot_id uuid;
  v_application_id uuid;
  v_task_id uuid;
  v_info_request_id uuid;
  v_domain_event_id uuid;
  v_candidate_ids uuid[] := '{}'::uuid[];
  v_candidate_count integer := 0;
  v_identity_today date := (statement_timestamp() at time zone 'Europe/Stockholm')::date;
  v_identity_key text;
  v_customer_number text;
  v_contract_number text;
  v_matching_policy text;
  v_update_existing boolean;
  v_signed_scopes jsonb := '[]'::jsonb;
  v_scope_values text[] := '{}'::text[];
  v_result jsonb;
  v_row jsonb;
  v_source_record_id text;
  v_source_record_type text;
  v_fail_after text;
  v_cross_tenant_facility_seen boolean := false;
  v_review_resolution_type text;
  v_review_customer_id uuid;
  v_ediel_snapshot jsonb;
  v_require_ediel_snapshot boolean;
  v_current_graph_row jsonb;
  v_ediel_preservation jsonb;
  v_expected_graph_row jsonb;
  v_public_application boolean;
  v_kept_customer boolean := false;
  v_kept_site boolean := false;
  v_meter_waits boolean := false;
  v_kept_metering_point boolean := false;
  v_differing_fields text[] := '{}'::text[];
begin
  if p_command is null or jsonb_typeof(p_command) <> 'object' then
    raise exception 'canonical onboarding command must be a JSON object' using errcode = '22023';
  end if;

  v_company_id := nullif(btrim(p_command->>'company_id'), '')::uuid;
  v_channel := lower(nullif(btrim(p_command->>'channel'), ''));
  v_idempotency_key := nullif(btrim(p_command->>'idempotency_key'), '');
  v_correlation_id := coalesce(nullif(btrim(p_command->>'correlation_id'), '')::uuid, gen_random_uuid());
  v_matching_policy := coalesce(nullif(lower(btrim(p_command->>'matching_policy')), ''), 'link_unique');
  v_update_existing := coalesce((p_command->>'update_existing')::boolean, false);
  v_fail_after := nullif(btrim(p_command->>'test_fail_after'), '');
  -- The website and the public contract form are filled in by an applicant whose
  -- identity is not proven. They may add an application, a new site and a
  -- contract to an existing customer, never change what is already stored.
  v_public_application := v_channel in ('website','external_contract');
  if v_public_application then
    v_update_existing := false;
  end if;

  if v_company_id is null or not exists (select 1 from public.companies where id = v_company_id) then
    raise exception 'company_not_found' using errcode = 'P0002';
  end if;
  if v_channel not in ('admin','website','external_contract','ediel_inbound','api','import','repair') then
    raise exception 'unsupported_onboarding_channel' using errcode = '22023';
  end if;
  if v_idempotency_key is null then
    raise exception 'idempotency_key_required' using errcode = '22023';
  end if;
  if v_matching_policy not in ('link_unique','create_only','create_separate','link_selected') then
    raise exception 'unsupported_matching_policy' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_company_id::text || ':' || v_channel || ':' || v_idempotency_key, 0));

  select * into v_operation
    from public.customer_onboarding_operations
   where company_id = v_company_id and channel = v_channel and idempotency_key = v_idempotency_key
   for update;

  if v_operation.id is not null and v_operation.status = 'completed' then
    return v_operation.result_snapshot;
  end if;
  if v_operation.id is not null and v_operation.status = 'ambiguous_customer_match' then
    select resolution_type, resolved_customer_id
      into v_review_resolution_type, v_review_customer_id
      from public.customer_match_review_cases
     where onboarding_operation_id = v_operation.id
       and status = 'resolved';

    if v_review_resolution_type = 'link_customer' and v_review_customer_id is not null then
      p_command := p_command || jsonb_build_object(
        'existing_customer_id', v_review_customer_id,
        'matching_policy', 'link_selected'
      );
      v_matching_policy := 'link_selected';
    elsif v_review_resolution_type = 'create_separate' then
      p_command := (p_command - 'existing_customer_id') || jsonb_build_object('matching_policy', 'create_separate');
      v_matching_policy := 'create_separate';
    else
      return v_operation.result_snapshot;
    end if;
  end if;

  if v_operation.id is null then
    insert into public.customer_onboarding_operations(
      company_id, channel, idempotency_key, correlation_id, status, command_snapshot
    ) values (
      v_company_id, v_channel, v_idempotency_key, v_correlation_id, 'started', p_command - 'test_fail_after'
    ) returning * into v_operation;
  else
    update public.customer_onboarding_operations
       set correlation_id = v_correlation_id,
           status = 'started',
           command_snapshot = p_command - 'test_fail_after',
           error_code = null,
           updated_at = now()
     where id = v_operation.id
     returning * into v_operation;
  end if;

  v_customer_payload := coalesce(p_command->'customer', '{}'::jsonb) || jsonb_build_object('company_id', v_company_id);
  v_contact_payload := coalesce(p_command->'contact', '{}'::jsonb);
  v_address_payload := coalesce(p_command->'address', '{}'::jsonb);
  v_site_payload := coalesce(p_command->'site', '{}'::jsonb);
  v_meter_payload := coalesce(p_command->'metering_point', '{}'::jsonb);
  v_contract_payload := coalesce(p_command->'contract', '{}'::jsonb);
  v_price_payload := coalesce(p_command->'price_snapshot', '{}'::jsonb);
  v_legal_payload := coalesce(p_command->'legal', '{}'::jsonb);
  v_poa_payload := coalesce(p_command->'power_of_attorney', '{}'::jsonb);
  v_application_payload := coalesce(p_command->'application', '{}'::jsonb);
  v_task_payload := coalesce(p_command->'task', '{}'::jsonb);
  v_info_request_payload := coalesce(p_command->'info_request', '{}'::jsonb);

  -- Only single-case Ediel preservation copies existing values into its command.
  -- Object batches already carry a protected immutable wire update plan.
  v_require_ediel_snapshot := v_channel = 'ediel_inbound'
    and v_matching_policy in ('link_unique','link_selected')
    and v_application_payload->>'source_record_type' = 'ediel_inbound_case'
    and strpos(coalesce(v_application_payload->>'source_record_id',''), ':object:') = 0;
  v_ediel_snapshot := p_command->'ediel_existing_graph_snapshot';
  if v_require_ediel_snapshot and (
    jsonb_typeof(v_ediel_snapshot) is distinct from 'object'
    or not (v_ediel_snapshot ?& array['customer','site','metering_point'])
    or exists (select 1 from jsonb_each(v_ediel_snapshot) e
      where e.key not in ('customer','site','metering_point')
        or jsonb_typeof(e.value) not in ('string','null'))
  ) then
    raise exception 'ediel_inbound_graph_snapshot_required' using errcode = '22023';
  end if;

  v_ediel_preservation:=p_command->'ediel_existing_graph_preservation';
  if v_require_ediel_snapshot and (jsonb_typeof(v_ediel_preservation) is distinct from 'object'
    or not v_ediel_preservation?&array['customer','site','metering_point']
    or (select count(*) from jsonb_object_keys(v_ediel_preservation))<>3) then
    raise exception 'ediel_inbound_graph_preservation_required' using errcode='22023';
  end if;

  -- Cross-tenant matches are a platform-only integrity signal. They never
  -- disclose another tenant's customer or block legitimate onboarding here.
  if nullif(btrim(v_site_payload->>'facility_id'), '') is not null then
    select exists (
      select 1
        from public.customer_sites s
       where s.company_id <> v_company_id
         and s.normalized_facility_id = public.gridex_normalize_facility_id(v_site_payload->>'facility_id')
    ) into v_cross_tenant_facility_seen;
  end if;

  -- customers.legal_identity_key (SE1 10 digits / SE2 12 digits) finds the same
  -- person or organisation whatever format the identity was stored in.
  v_identity_key := public.gridex_swedish_legal_identity_v1(
    v_customer_payload->>'org_number', v_customer_payload->>'personal_number', v_identity_today);
  v_existing_customer_id := nullif(btrim(p_command->>'existing_customer_id'), '')::uuid;
  v_existing_site_id := nullif(btrim(p_command->>'existing_site_id'), '')::uuid;
  v_existing_metering_point_id := nullif(btrim(p_command->>'existing_metering_point_id'), '')::uuid;
  if v_existing_customer_id is not null then
    if not exists (
      select 1 from public.customers where id = v_existing_customer_id and company_id = v_company_id
    ) then
      raise exception 'selected_customer_not_found_for_tenant' using errcode = 'P0002';
    end if;
    if exists(
      select 1
      from public.customers c
      where c.id=v_existing_customer_id
        and c.company_id=v_company_id
        and (
          (
            nullif(btrim(v_customer_payload->>'personal_number'),'') is not null
            and c.normalized_personal_number is distinct from
                public.gridex_normalize_personal_number(v_customer_payload->>'personal_number')
            and (
              public.gridex_normalize_swedish_identity(v_customer_payload->>'personal_number','person',v_identity_today) is null
              or public.gridex_normalize_swedish_identity(c.personal_number,'person',v_identity_today) is distinct from
                 public.gridex_normalize_swedish_identity(v_customer_payload->>'personal_number','person',v_identity_today)
            )
          )
          or (
            nullif(btrim(v_customer_payload->>'org_number'),'') is not null
            and c.normalized_org_number is distinct from
                public.gridex_normalize_org_number(v_customer_payload->>'org_number')
            and (
              public.gridex_normalize_swedish_identity(v_customer_payload->>'org_number','organization',v_identity_today) is null
              or public.gridex_normalize_swedish_identity(c.org_number,'organization',v_identity_today) is distinct from
                 public.gridex_normalize_swedish_identity(v_customer_payload->>'org_number','organization',v_identity_today)
            )
          )
          or (
            nullif(btrim(v_customer_payload->>'customer_type'),'') is not null
            and lower(coalesce(c.customer_type,'')) is distinct from
                lower(v_customer_payload->>'customer_type')
          )
        )
    ) then
      raise exception using
        errcode='23514',
        message='selected_customer_legal_identity_mismatch',
        detail=jsonb_build_object(
          'requires_manual_review',true,
          'match_method','selected_customer',
          'match_strength','conflicting',
          'conflicting_identifiers',jsonb_build_array(
            'customer_type','personal_number','org_number'
          )
        )::text;
    end if;
    v_candidate_ids := array[v_existing_customer_id];
  else
    select coalesce(array_agg(distinct candidate_id), '{}'::uuid[])
      into v_candidate_ids
      from (
        select c.id candidate_id
          from public.customers c
         where c.company_id = v_company_id
           and nullif(btrim(v_customer_payload->>'personal_number'), '') is not null
           and c.normalized_personal_number = public.gridex_normalize_personal_number(v_customer_payload->>'personal_number')
        union all
        select c.id
          from public.customers c
         where c.company_id = v_company_id
           and nullif(btrim(v_customer_payload->>'org_number'), '') is not null
           and c.normalized_org_number = public.gridex_normalize_org_number(v_customer_payload->>'org_number')
        union all
        select c.id
          from public.customers c
         where c.company_id = v_company_id
           and v_identity_key is not null
           and c.legal_identity_key = v_identity_key
      ) matches
     where candidate_id is not null;
  end if;

  v_candidate_count := coalesce(array_length(v_candidate_ids, 1), 0);
  if v_candidate_count > 1 or (v_candidate_count > 0 and v_matching_policy = 'create_only') then
    v_result := jsonb_build_object(
      'ok', false,
      'code', 'ambiguous_customer_match',
      'correlation_id', v_correlation_id,
      'operation_id', v_operation.id,
      'candidate_customer_ids', to_jsonb(v_candidate_ids)
    );
    insert into public.customer_match_review_cases(
      company_id, onboarding_operation_id, candidate_customer_ids, match_evidence
    ) values (
      v_company_id,
      v_operation.id,
      v_candidate_ids,
      jsonb_build_object(
        'customer_identity', jsonb_build_object(
          'personal_number_present', nullif(btrim(v_customer_payload->>'personal_number'), '') is not null,
          'org_number_present', nullif(btrim(v_customer_payload->>'org_number'), '') is not null,
          'email', nullif(btrim(v_customer_payload->>'email'), '')
        ),
        'facility_id', nullif(btrim(v_site_payload->>'facility_id'), ''),
        'metering_point_id', nullif(btrim(coalesce(v_meter_payload->>'meter_point_id', v_meter_payload->>'metering_point_id')), '')
      )
    ) on conflict (onboarding_operation_id) do update set
      candidate_customer_ids = excluded.candidate_customer_ids,
      match_evidence = excluded.match_evidence,
      status = 'open',
      updated_at = now();

    update public.customer_onboarding_operations
       set status = 'ambiguous_customer_match', result_snapshot = v_result,
           error_code = 'ambiguous_customer_match', completed_at = now(), updated_at = now()
     where id = v_operation.id;
    return v_result;
  end if;

  if v_candidate_count = 1 and v_matching_policy in ('link_unique','link_selected') then
    v_customer_id := v_candidate_ids[1];
    if v_require_ediel_snapshot then
      select to_jsonb(c) into v_current_graph_row from public.customers c
        where c.id = v_customer_id and c.company_id = v_company_id for update;
      if v_ediel_snapshot->'customer' = 'null'::jsonb then
        raise exception 'ediel_inbound_graph_changed' using errcode = '40001';
      end if;
      v_expected_graph_row := (v_ediel_snapshot->>'customer')::jsonb;
      if jsonb_typeof(v_expected_graph_row) is distinct from 'object'
        or (select array_agg(key order by key) from jsonb_object_keys(v_expected_graph_row)key)
          is distinct from (select array_agg(key order by key) from jsonb_object_keys(v_current_graph_row)key)
        or v_current_graph_row is distinct from to_jsonb(jsonb_populate_record(null::public.customers, v_expected_graph_row)) then
        raise exception 'ediel_inbound_graph_changed' using errcode = '40001';
      end if;
      v_customer_payload:=public.ediel_preserve_inbound_graph_payload_v1(v_current_graph_row,v_customer_payload,v_ediel_preservation->'customer');
    end if;
    if v_update_existing then
      v_row := public.gridex_update_jsonb_row('public.customers'::regclass, v_customer_id, v_company_id, v_customer_payload);
    else
      select to_jsonb(c) into v_row from public.customers c where c.id = v_customer_id and c.company_id = v_company_id;
    end if;
    if v_public_application then
      v_kept_customer := true;
      v_differing_fields := public.gridex_application_customer_differences_v1(v_row, v_customer_payload);
      -- A primary contact or an active billing address would redirect the
      -- existing customer's other mail and invoices.
      v_contact_payload := '{}'::jsonb;
      v_address_payload := '{}'::jsonb;
    end if;
  else
    if v_require_ediel_snapshot and v_ediel_snapshot->'customer' is distinct from 'null'::jsonb then
      raise exception 'ediel_inbound_graph_changed' using errcode = '40001';
    end if;
    v_row := public.gridex_insert_jsonb_row('public.customers'::regclass, v_customer_payload);
    v_customer_id := (v_row->>'id')::uuid;
  end if;

  select customer_number into v_customer_number
    from public.customers where id = v_customer_id and company_id = v_company_id for update;
  if nullif(btrim(v_customer_number), '') is null then
    raise exception 'customer_number_assignment_failed' using errcode = '23502';
  end if;

  if v_fail_after = 'customer' and current_setting('gridex.allow_test_failpoints', true) = 'on' then
    raise exception 'test_fail_after_customer' using errcode = 'P0001';
  end if;

  if jsonb_typeof(v_contact_payload) = 'object' and v_contact_payload <> '{}'::jsonb then
    v_row := public.gridex_insert_jsonb_row(
      'public.customer_contacts'::regclass,
      v_contact_payload || jsonb_build_object('company_id', v_company_id, 'customer_id', v_customer_id)
    );
    v_contact_id := (v_row->>'id')::uuid;
  end if;

  if jsonb_typeof(v_address_payload) = 'object' and v_address_payload <> '{}'::jsonb then
    v_row := public.gridex_insert_jsonb_row(
      'public.customer_addresses'::regclass,
      v_address_payload || jsonb_build_object('company_id', v_company_id, 'customer_id', v_customer_id)
    );
    v_address_id := (v_row->>'id')::uuid;
  end if;

  if jsonb_typeof(v_site_payload) = 'object' and v_site_payload <> '{}'::jsonb then
    if v_existing_site_id is not null then
      select id into v_site_id
        from public.customer_sites
       where id = v_existing_site_id and company_id = v_company_id and customer_id = v_customer_id;
      if v_site_id is null then
        raise exception 'selected_site_not_found_for_customer_tenant' using errcode = 'P0002';
      end if;
    end if;
    if v_site_id is null and nullif(btrim(v_site_payload->>'facility_id'), '') is not null then
      select id into v_site_id
        from public.customer_sites
       where company_id = v_company_id
         and normalized_facility_id = public.gridex_normalize_facility_id(v_site_payload->>'facility_id')
         and customer_id = v_customer_id
       order by created_at desc limit 1;
      -- Andra vägar än Ediel: anläggningens egen regel släpper en avslutad anläggning eller sparar anspråket.
      if v_site_id is null and v_require_ediel_snapshot and exists (
        select 1 from public.customer_sites
         where company_id = v_company_id
           and normalized_facility_id = public.gridex_normalize_facility_id(v_site_payload->>'facility_id')
           and customer_id <> v_customer_id
      ) then
        raise exception 'facility_id_owned_by_another_customer' using errcode = '23505';
      end if;
    end if;
    if v_require_ediel_snapshot then
      if v_site_id is null then
        if v_ediel_snapshot->'site' is distinct from 'null'::jsonb then
          raise exception 'ediel_inbound_graph_changed' using errcode = '40001';
        end if;
      else
        select to_jsonb(t) into v_current_graph_row from public.customer_sites t
          where t.id = v_site_id and t.company_id = v_company_id and t.customer_id = v_customer_id for update;
        if v_ediel_snapshot->'site' = 'null'::jsonb then
          raise exception 'ediel_inbound_graph_changed' using errcode = '40001';
        end if;
        v_expected_graph_row := (v_ediel_snapshot->>'site')::jsonb;
      if jsonb_typeof(v_expected_graph_row) is distinct from 'object'
        or (select array_agg(key order by key) from jsonb_object_keys(v_expected_graph_row)key)
          is distinct from (select array_agg(key order by key) from jsonb_object_keys(v_current_graph_row)key)
        or v_current_graph_row is distinct from to_jsonb(jsonb_populate_record(null::public.customer_sites, v_expected_graph_row)) then
          raise exception 'ediel_inbound_graph_changed' using errcode = '40001';
        end if;
      v_site_payload:=public.ediel_preserve_inbound_graph_payload_v1(v_current_graph_row,v_site_payload,v_ediel_preservation->'site');
      end if;
    end if;
    if v_site_id is null then
      v_row := public.gridex_insert_jsonb_row(
        'public.customer_sites'::regclass,
        v_site_payload || jsonb_build_object('company_id', v_company_id, 'customer_id', v_customer_id)
      );
      v_site_id := (v_row->>'id')::uuid;
    elsif v_public_application then
      v_kept_site := true;
      if exists (
        select 1 from public.customer_sites s
         where s.id = v_site_id and s.company_id = v_company_id
           and public.gridex_application_address_differs_v1(
             s.street, s.postal_code, s.city,
             v_site_payload->>'street', v_site_payload->>'postal_code', v_site_payload->>'city')
      ) then
        v_differing_fields := v_differing_fields || 'site_address'::text;
      end if;
    elsif v_update_existing or v_existing_site_id is not null then
      perform public.gridex_update_jsonb_row('public.customer_sites'::regclass, v_site_id, v_company_id, v_site_payload);
    end if;
  end if;

  if v_fail_after = 'site' and current_setting('gridex.allow_test_failpoints', true) = 'on' then
    raise exception 'test_fail_after_site' using errcode = 'P0001';
  end if;

  if jsonb_typeof(v_meter_payload) = 'object' and v_meter_payload <> '{}'::jsonb then
    if v_existing_metering_point_id is not null then
      select id into v_metering_point_id
        from public.metering_points
       where id = v_existing_metering_point_id and company_id = v_company_id and customer_id = v_customer_id;
      if v_metering_point_id is null then
        raise exception 'selected_metering_point_not_found_for_customer_tenant' using errcode = 'P0002';
      end if;
    end if;
    if v_metering_point_id is null and nullif(btrim(coalesce(v_meter_payload->>'meter_point_id', v_meter_payload->>'metering_point_id')), '') is not null then
      select id into v_metering_point_id
        from public.metering_points
       where company_id = v_company_id
         and normalized_metering_point_id = public.gridex_normalize_metering_point_id(coalesce(v_meter_payload->>'meter_point_id', v_meter_payload->>'metering_point_id'))
         and customer_id = v_customer_id
       order by created_at desc limit 1;
      if v_metering_point_id is null and exists (
        select 1 from public.metering_points
         where company_id = v_company_id
           and normalized_metering_point_id = public.gridex_normalize_metering_point_id(coalesce(v_meter_payload->>'meter_point_id', v_meter_payload->>'metering_point_id'))
           and customer_id <> v_customer_id
      ) then
        if v_require_ediel_snapshot or v_site_id is null then
          raise exception 'metering_point_owned_by_another_customer' using errcode = '23505';
        end if;
        -- Punkten flyttas när bytet förbereds och den tidigare leveransen är slut, aldrig här.
        v_meter_waits := true;
        update public.customer_sites
           set facility_id = coalesce(v_meter_payload->>'meter_point_id', v_meter_payload->>'metering_point_id')
         where id = v_site_id and company_id = v_company_id and customer_id = v_customer_id
           and facility_id is null and claimed_facility_id is null;
        if not exists (
          select 1 from public.customer_sites s
           where s.id = v_site_id and public.gridex_normalize_facility_id(coalesce(s.claimed_facility_id, s.facility_id))
             = public.gridex_normalize_facility_id(coalesce(v_meter_payload->>'meter_point_id', v_meter_payload->>'metering_point_id'))
        ) then
          insert into public.customer_operation_tasks(company_id, customer_id, site_id, task_type, status, priority, title, description, metadata)
          values (v_company_id, v_customer_id, v_site_id, 'facility_takeover_review', 'open', 'high',
            'Mätpunkten finns hos en annan kund',
            'Mätpunkts-ID ' || coalesce(v_meter_payload->>'meter_point_id', v_meter_payload->>'metering_point_id')
              || ' finns hos en annan kund och är inte samma som anläggnings-ID:t. Kontrollera båda numren med kunden och rätta anläggningen.',
            jsonb_build_object('reason', 'metering_point_differs_from_facility',
              'metering_point_external_id', coalesce(v_meter_payload->>'meter_point_id', v_meter_payload->>'metering_point_id')));
        end if;
      end if;
    end if;
    if v_require_ediel_snapshot then
      if v_metering_point_id is null then
        if v_ediel_snapshot->'metering_point' is distinct from 'null'::jsonb then
          raise exception 'ediel_inbound_graph_changed' using errcode = '40001';
        end if;
      else
        select to_jsonb(t) into v_current_graph_row from public.metering_points t
          where t.id = v_metering_point_id and t.company_id = v_company_id and t.customer_id = v_customer_id for update;
        if v_ediel_snapshot->'metering_point' = 'null'::jsonb then
          raise exception 'ediel_inbound_graph_changed' using errcode = '40001';
        end if;
        v_expected_graph_row := (v_ediel_snapshot->>'metering_point')::jsonb;
      if jsonb_typeof(v_expected_graph_row) is distinct from 'object'
        or (select array_agg(key order by key) from jsonb_object_keys(v_expected_graph_row)key)
          is distinct from (select array_agg(key order by key) from jsonb_object_keys(v_current_graph_row)key)
        or v_current_graph_row is distinct from to_jsonb(jsonb_populate_record(null::public.metering_points, v_expected_graph_row)) then
          raise exception 'ediel_inbound_graph_changed' using errcode = '40001';
        end if;
      v_meter_payload:=public.ediel_preserve_inbound_graph_payload_v1(v_current_graph_row,v_meter_payload,v_ediel_preservation->'metering_point');
      end if;
    end if;
    if v_meter_waits then
      null;
    elsif v_metering_point_id is null then
      v_row := public.gridex_insert_jsonb_row(
        'public.metering_points'::regclass,
        v_meter_payload || jsonb_build_object(
          'company_id', v_company_id,
          'customer_id', v_customer_id,
          'site_id', v_site_id,
          'customer_site_id', v_site_id
        )
      );
      v_metering_point_id := (v_row->>'id')::uuid;
    elsif v_public_application then
      v_kept_metering_point := true;
    elsif v_update_existing or v_existing_metering_point_id is not null then
      perform public.gridex_update_jsonb_row(
        'public.metering_points'::regclass,
        v_metering_point_id,
        v_company_id,
        v_meter_payload || jsonb_build_object('site_id', v_site_id, 'customer_site_id', v_site_id)
      );
    end if;
  end if;

  if jsonb_typeof(v_contract_payload) = 'object' and v_contract_payload <> '{}'::jsonb then
    -- Contract/customer numbers are allocated inside this transaction. Intake
    -- callers may never reserve a customer number before the customer commit.
    v_contract_number := coalesce(
      nullif(btrim(v_contract_payload->>'contract_number'), ''),
      public.gridex_next_contract_number(v_company_id, v_customer_number)
    );
    v_contract_payload := v_contract_payload || jsonb_build_object(
      'contract_number', v_contract_number,
      'customer_number', v_customer_number
    );
    v_row := public.gridex_insert_jsonb_row(
      'public.customer_contracts'::regclass,
      v_contract_payload || jsonb_build_object(
        'company_id', v_company_id,
        'customer_id', v_customer_id,
        'site_id', v_site_id,
        'customer_site_id', v_site_id,
        'metering_point_id', v_metering_point_id
      )
    );
    v_contract_id := (v_row->>'id')::uuid;
  end if;

  if v_contract_id is not null and jsonb_typeof(v_price_payload) = 'object' and v_price_payload <> '{}'::jsonb then
    v_price_payload := v_price_payload || jsonb_build_object(
      'customer_number', v_customer_number,
      'contract_number', v_contract_number,
      'snapshot_json', coalesce(v_price_payload->'snapshot_json', '{}'::jsonb) || jsonb_build_object(
        'customer_number', v_customer_number,
        'contract_number', v_contract_number
      )
    );
    v_row := public.gridex_insert_jsonb_row(
      'public.contract_price_snapshots'::regclass,
      v_price_payload || jsonb_build_object(
        'company_id', v_company_id,
        'contract_id', v_contract_id,
        'customer_id', v_customer_id
      )
    );
    v_price_snapshot_id := (v_row->>'id')::uuid;
    perform public.gridex_update_jsonb_row(
      'public.customer_contracts'::regclass,
      v_contract_id,
      v_company_id,
      jsonb_build_object(
        'contract_price_snapshot_id', v_price_snapshot_id,
        'pricing_snapshot_id', v_price_snapshot_id,
        'price_snapshot', coalesce(v_price_payload->'snapshot_json', v_price_payload)
      )
    );
  end if;

  if jsonb_typeof(v_legal_payload->'signed_scopes') = 'array' then
    v_signed_scopes := v_legal_payload->'signed_scopes';
  elsif jsonb_typeof(v_poa_payload->'signed_scopes') = 'array' then
    v_signed_scopes := v_poa_payload->'signed_scopes';
  else
    v_signed_scopes := '[]'::jsonb;
  end if;
  select coalesce(array_agg(value), '{}'::text[]) into v_scope_values
    from jsonb_array_elements_text(v_signed_scopes) value;

  if jsonb_typeof(v_poa_payload) = 'object' and v_poa_payload <> '{}'::jsonb then
    if coalesce(jsonb_array_length(v_signed_scopes), 0) = 0 then
      raise exception 'signed_power_of_attorney_scope_required' using errcode = '22023';
    end if;
    v_row := public.gridex_insert_jsonb_row(
      'public.powers_of_attorney'::regclass,
      (v_poa_payload - 'signed_scopes') || jsonb_build_object(
        'company_id', v_company_id,
        'customer_id', v_customer_id,
        'site_id', v_site_id,
        'customer_site_id', v_site_id,
        'metering_point_id', v_metering_point_id,
        'contract_id', v_contract_id,
        'customer_contract_id', v_contract_id,
        'signed_scope_snapshot', v_signed_scopes,
        'scope_summary', jsonb_build_object('scopes', v_signed_scopes, 'source', v_channel)
      )
    );
    v_power_of_attorney_id := (v_row->>'id')::uuid;

    v_row := public.gridex_insert_jsonb_row(
      'public.customer_authorization_documents'::regclass,
      coalesce(p_command->'authorization_document', '{}'::jsonb) || jsonb_build_object(
        'company_id', v_company_id,
        'customer_id', v_customer_id,
        'site_id', v_site_id,
        'metering_point_id', v_metering_point_id,
        'customer_contract_id', v_contract_id,
        'power_of_attorney_id', v_power_of_attorney_id,
        'document_type', 'power_of_attorney',
        'status', coalesce(nullif(p_command#>>'{authorization_document,status}', ''), 'active'),
        'title', coalesce(nullif(p_command#>>'{authorization_document,title}', ''), 'Signerad fullmakt'),
        'metadata', coalesce(p_command#>'{authorization_document,metadata}', '{}'::jsonb) || jsonb_build_object('signed_scopes', v_signed_scopes)
      )
    );
    v_authorization_document_id := (v_row->>'id')::uuid;

    v_row := public.gridex_insert_jsonb_row(
      'public.authorization_scopes'::regclass,
      jsonb_build_object(
        'company_id', v_company_id,
        'customer_id', v_customer_id,
        'authorization_document_id', v_authorization_document_id,
        'scope_type', 'signed_customer_authorization',
        'status', 'active',
        'covers_grid_owner_data', ('grid_owner_data' = any(v_scope_values) or 'facility_information_lookup' = any(v_scope_values) or 'supplier_switch' = any(v_scope_values)),
        'covers_current_supplier_contract', ('current_supplier_contract' = any(v_scope_values) or 'supplier_switch' = any(v_scope_values)),
        'covers_metering_data', ('metering_data' = any(v_scope_values) or 'facility_information_lookup' = any(v_scope_values)),
        'valid_from', nullif(v_poa_payload->>'valid_from', ''),
        'valid_to', nullif(v_poa_payload->>'valid_to', ''),
        'evidence_note', 'Coverage derived exactly from immutable signed scope snapshot.',
        'signed_scope_snapshot', v_signed_scopes,
        'metadata', jsonb_build_object('power_of_attorney_id', v_power_of_attorney_id, 'source', v_channel),
        'created_by', nullif(p_command->>'actor_user_id', '')
      )
    );
    v_authorization_scope_id := (v_row->>'id')::uuid;
  end if;

  if jsonb_typeof(v_legal_payload) = 'object' and v_legal_payload <> '{}'::jsonb then
    insert into public.customer_onboarding_legal_snapshots(
      company_id, onboarding_operation_id, customer_id, contract_id, power_of_attorney_id,
      legal_bundle_version_id, terms_version, privacy_version, cooling_off_version,
      signed_scope_snapshot, acceptance_snapshot, accepted_at, content_hash
    ) values (
      v_company_id, v_operation.id, v_customer_id, v_contract_id, v_power_of_attorney_id,
      nullif(v_legal_payload->>'legal_bundle_version_id', '')::uuid,
      nullif(v_legal_payload->>'terms_version', ''),
      nullif(v_legal_payload->>'privacy_version', ''),
      nullif(v_legal_payload->>'cooling_off_version', ''),
      v_signed_scopes,
      coalesce(v_legal_payload->'acceptance_snapshot', v_legal_payload - 'signed_scopes'),
      nullif(v_legal_payload->>'accepted_at', '')::timestamptz,
      encode(digest(convert_to((v_legal_payload || jsonb_build_object('signed_scopes', v_signed_scopes))::text, 'utf8'), 'sha256'), 'hex')
    ) returning id into v_legal_snapshot_id;

    if v_power_of_attorney_id is not null then
      update public.powers_of_attorney
         set legal_snapshot_id = v_legal_snapshot_id,
             updated_at = now()
       where id = v_power_of_attorney_id and company_id = v_company_id;
      update public.authorization_scopes
         set legal_snapshot_id = v_legal_snapshot_id,
             updated_at = now()
       where id = v_authorization_scope_id and company_id = v_company_id;
    end if;
  end if;

  insert into public.customer_onboarding_applications(
    company_id, onboarding_operation_id, customer_id, customer_site_id,
    metering_point_id, contract_id, channel, source_record_type, source_record_id,
    status, payload_snapshot
  ) values (
    v_company_id, v_operation.id, v_customer_id, v_site_id, v_metering_point_id,
    v_contract_id, v_channel,
    nullif(v_application_payload->>'source_record_type', ''),
    nullif(v_application_payload->>'source_record_id', ''),
    coalesce(nullif(v_application_payload->>'status', ''), 'committed'),
    coalesce(v_application_payload->'payload_snapshot', v_application_payload)
  ) returning id into v_application_id;

  v_source_record_type := nullif(v_application_payload->>'source_record_type', '');
  v_source_record_id := nullif(v_application_payload->>'source_record_id', '');

  if jsonb_typeof(v_info_request_payload) = 'object' and v_info_request_payload <> '{}'::jsonb then
    v_row := public.gridex_insert_jsonb_row(
      'public.customer_info_requests'::regclass,
      v_info_request_payload || jsonb_build_object(
        'company_id', v_company_id,
        'customer_id', v_customer_id,
        'site_id', v_site_id,
        'metering_point_id', v_metering_point_id,
        'authorization_document_id', v_authorization_document_id
      )
    );
    v_info_request_id := (v_row->>'id')::uuid;
  end if;

  if jsonb_typeof(v_task_payload) = 'object' and v_task_payload <> '{}'::jsonb then
    v_row := public.gridex_insert_jsonb_row(
      'public.customer_operation_tasks'::regclass,
      v_task_payload || jsonb_build_object(
        'company_id', v_company_id,
        'customer_id', v_customer_id,
        'site_id', v_site_id,
        'metering_point_id', v_metering_point_id,
        'metadata', coalesce(v_task_payload->'metadata', '{}'::jsonb) || jsonb_build_object(
          'onboarding_operation_id', v_operation.id,
          'correlation_id', v_correlation_id,
          'contract_id', v_contract_id,
          'application_id', v_application_id
        )
      )
    );
    v_task_id := (v_row->>'id')::uuid;
  end if;

  if cardinality(v_differing_fields) > 0 then
    -- Field names only; the values are compared on the application page.
    insert into public.customer_operation_tasks(
      company_id, customer_id, site_id, metering_point_id, task_type, status, priority, title, description, metadata
    ) values (
      v_company_id, v_customer_id, v_site_id, v_metering_point_id, 'application_data_difference', 'open', 'normal',
      'Uppgifter i ansökan skiljer sig från kundkortet',
      'Ansökan är kopplad till en befintlig kund. Inga sparade uppgifter har ändrats. Det här skiljer sig: '
        || (select string_agg(case field
              when 'name' then 'namn'
              when 'email' then 'e-post'
              when 'phone' then 'telefon'
              when 'invoice_email' then 'faktura-e-post'
              when 'billing_address' then 'fakturaadress'
              when 'site_address' then 'anläggningens adress'
              when 'customer_status' then 'kunden är inte aktiv'
              else field end, ', ' order by position)
              from unnest(v_differing_fields) with ordinality as listed(field, position))
        || '. Jämför med ansökan och kontrollera med kunden innan något ändras på kundkortet.',
      jsonb_build_object(
        'differing_fields', to_jsonb(v_differing_fields),
        'source_record_type', v_source_record_type,
        'source_record_id', v_source_record_id,
        'onboarding_operation_id', v_operation.id,
        'correlation_id', v_correlation_id,
        'application_id', v_application_id
      )
    );
  end if;

  insert into public.domain_events(
    company_id, event_type, aggregate_type, aggregate_id, subject_customer_id,
    actor_user_id, source, idempotency_key, payload
  ) values (
    v_company_id,
    'customer.onboarding_committed',
    'customer_onboarding_operation',
    v_operation.id::text,
    v_customer_id,
    nullif(p_command->>'actor_user_id', '')::uuid,
    v_channel,
    'customer-onboarding:' || v_operation.id::text,
    jsonb_build_object(
      'correlation_id', v_correlation_id,
      'customer_id', v_customer_id,
      'customer_number', v_customer_number,
      'site_id', v_site_id,
      'metering_point_id', v_metering_point_id,
      'contract_id', v_contract_id,
      'power_of_attorney_id', v_power_of_attorney_id,
      'source_record_type', v_source_record_type,
      'source_record_id', v_source_record_id,
      'cross_tenant_facility_seen', v_cross_tenant_facility_seen,
      'cross_tenant_signal_visibility', 'platform_only'
    )
  ) returning id into v_domain_event_id;

  insert into public.event_outbox(
    company_id, domain_event_id, destination_type, destination_key, status, payload
  ) values (
    v_company_id,
    v_domain_event_id,
    'internal',
    'customer-onboarding-orchestrator',
    'queued',
    jsonb_build_object(
      'operation_id', v_operation.id,
      'correlation_id', v_correlation_id,
      'customer_id', v_customer_id,
      'application_id', v_application_id,
      'info_request_id', v_info_request_id,
      'task_id', v_task_id
    )
  ) on conflict (domain_event_id, destination_type, destination_key) where destination_key is not null do nothing;

  insert into public.audit_logs(
    company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata
  ) values (
    v_company_id,
    nullif(p_command->>'actor_user_id', '')::uuid,
    'customer_onboarding_operation',
    v_operation.id::text,
    'customer_onboarding.committed',
    jsonb_build_object(
      'customer_id', v_customer_id,
      'customer_number', v_customer_number,
      'site_id', v_site_id,
      'metering_point_id', v_metering_point_id,
      'contract_id', v_contract_id
    ),
    jsonb_build_object(
      'channel', v_channel,
      'correlation_id', v_correlation_id,
      'cross_tenant_facility_seen', v_cross_tenant_facility_seen,
      'cross_tenant_signal_visibility', 'platform_only'
    )
  );

  if v_fail_after = 'complete' and current_setting('gridex.allow_test_failpoints', true) = 'on' then
    raise exception 'test_fail_before_commit' using errcode = 'P0001';
  end if;

  v_result := jsonb_build_object(
    'ok', true,
    'code', 'customer_onboarding_committed',
    'operation_id', v_operation.id,
    'correlation_id', v_correlation_id,
    'customer_id', v_customer_id,
    'customer_number', v_customer_number,
    'created_new_customer', v_candidate_count = 0 or v_matching_policy = 'create_separate',
    'contact_id', v_contact_id,
    'address_id', v_address_id,
    'site_id', v_site_id,
    'metering_point_id', v_metering_point_id,
    'contract_id', v_contract_id,
    'contract_number', v_contract_number,
    'price_snapshot_id', v_price_snapshot_id,
    'power_of_attorney_id', v_power_of_attorney_id,
    'authorization_document_id', v_authorization_document_id,
    'authorization_scope_id', v_authorization_scope_id,
    'legal_snapshot_id', v_legal_snapshot_id,
    'application_id', v_application_id,
    'task_id', v_task_id,
    'info_request_id', v_info_request_id,
    'outbox_event_id', v_domain_event_id
  );
  if v_public_application then
    v_result := v_result || jsonb_build_object(
      'existing_customer_kept', v_kept_customer,
      'existing_site_kept', v_kept_site,
      'existing_metering_point_kept', v_kept_metering_point,
      'differing_fields', to_jsonb(v_differing_fields)
    );
  end if;

  update public.customer_onboarding_operations
     set status = 'completed', result_snapshot = v_result, completed_at = now(), updated_at = now(),
           command_snapshot = case when v_require_ediel_snapshot then
             (p_command - 'test_fail_after') || jsonb_build_object('customer',v_customer_payload,'site',v_site_payload,'metering_point',v_meter_payload)
             else command_snapshot end
   where id = v_operation.id;

  return v_result;
exception
  when others then
    -- PL/pgSQL exception handling creates an internal subtransaction. Every row
    -- written above is rolled back before this block runs. Re-raise so callers
    -- cannot receive a false success. Failed attempts are observable through
    -- application logs using the correlation id included in the error detail.
    raise exception '%', SQLERRM
      using errcode = SQLSTATE,
            detail = jsonb_build_object(
              'correlation_id', v_correlation_id,
              'channel', v_channel,
              'idempotency_key', v_idempotency_key,
              'sqlstate', SQLSTATE
            )::text;
end;
$function$;

CREATE OR REPLACE FUNCTION public.gridex_complete_facility_response(p_company_id uuid, p_request_id uuid, p_actor_user_id uuid DEFAULT NULL::uuid, p_source text DEFAULT 'system'::text, p_ediel_message_id uuid DEFAULT NULL::uuid, p_facility_id text DEFAULT NULL::text, p_metering_point_external_id text DEFAULT NULL::text, p_grid_area_code text DEFAULT NULL::text, p_price_area_code text DEFAULT NULL::text, p_source_party_grid_owner_id uuid DEFAULT NULL::uuid, p_raw_payload jsonb DEFAULT '{}'::jsonb, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_request public.grid_owner_information_requests%rowtype;
  v_site public.customer_sites%rowtype;
  v_meter public.metering_points%rowtype;
  v_conflict public.metering_points%rowtype;
  v_previous_resolution public.customer_site_resolution%rowtype;
  v_facility_id text;
  v_meter_external text;
  v_grid_area text;
  v_grid_area_name text;
  v_grid_owner_name text;
  v_master_ops_grid_owner_id uuid;
  v_master_price_area text;
  v_price_area text;
  v_resolution_id uuid;
  v_now timestamptz := now();
  v_received jsonb;
  -- ID:t finns hos en annan kund vars leverans eller registrering inte är avslutad.
  v_waits boolean := false;
begin
  select * into v_request
  from public.grid_owner_information_requests
  where id = p_request_id and company_id = p_company_id
  for update;

  if not found then raise exception using errcode = 'P0002', message = 'facility_request_not_found'; end if;
  if v_request.customer_id is null or v_request.customer_site_id is null then raise exception using errcode = '23514', message = 'request_site_customer_missing'; end if;

  select * into v_site
  from public.customer_sites
  where id = v_request.customer_site_id and company_id = p_company_id and customer_id = v_request.customer_id
  for update;
  if not found then raise exception using errcode = '23514', message = 'request_site_customer_mismatch'; end if;

  if v_request.grid_owner_id is null or v_site.grid_owner_id is null or v_request.grid_owner_id is distinct from v_site.grid_owner_id then
    raise exception using errcode = '23514', message = 'facility_request_requires_bound_canonical_site_owner';
  end if;

  if p_source_party_grid_owner_id is not null and v_request.grid_owner_id is distinct from p_source_party_grid_owner_id then
    insert into public.facility_data_quality_issues(company_id,customer_id,customer_site_id,grid_owner_id,issue_type,severity,source,recommended_action,retry_allowed,metadata)
    values (p_company_id,v_request.customer_id,v_request.customer_site_id,v_request.grid_owner_id,'grid_owner_conflict','blocking',p_source,'Verify the sender/grid owner before applying the response.',false,jsonb_build_object('request_id',p_request_id,'expected_grid_owner_id',v_request.grid_owner_id,'incoming_grid_owner_id',p_source_party_grid_owner_id));
    return jsonb_build_object('ok',false,'code','grid_owner_conflict','requestId',p_request_id,'customerId',v_request.customer_id,'customerSiteId',v_request.customer_site_id);
  end if;

  if v_request.status = 'completed' then
    select * into v_meter from public.metering_points where company_id=p_company_id and customer_id=v_request.customer_id and site_id=v_request.customer_site_id order by updated_at desc nulls last,created_at desc limit 1;
    return jsonb_build_object('ok',true,'alreadyCompleted',true,'requestId',p_request_id,'customerId',v_request.customer_id,'customerSiteId',v_request.customer_site_id,'meteringPointRecordId',v_meter.id,'operationId',v_request.operation_id);
  end if;

  if v_request.status not in ('draft','ready_to_send','sent','waiting_response','received','needs_review','manual_email_sent','waiting_manual_response','manual_response_received','manual_response_parsed') then
    raise exception using errcode = '23514', message = 'facility_request_not_open';
  end if;

  v_facility_id := nullif(trim(coalesce(p_facility_id,v_request.facility_id,'')),'');
  v_meter_external := nullif(trim(coalesce(p_metering_point_external_id,v_request.metering_point_id,'')),'');
  v_grid_area := upper(nullif(trim(coalesce(p_grid_area_code,v_request.grid_area_code,v_site.grid_area_code,'')),''));
  v_price_area := upper(nullif(trim(coalesce(p_price_area_code,v_request.price_area,v_site.price_area_code,'')),''));

  if v_facility_id is null and v_meter_external is null then raise exception using errcode = '23514', message = 'facility_or_metering_point_missing'; end if;
  if v_grid_area is null then raise exception using errcode = '23514', message = 'facility_response_grid_area_missing'; end if;
  if v_price_area is not null and v_price_area not in ('SE1','SE2','SE3','SE4') then raise exception using errcode = '23514', message = 'invalid_price_area'; end if;

  select ga.grid_area_name, coalesce(pgo.name,ga.grid_owner_name), pgo.ops_grid_owner_id, ga.price_area
    into v_grid_area_name, v_grid_owner_name, v_master_ops_grid_owner_id, v_master_price_area
  from public.platform_grid_areas ga
  left join public.platform_grid_owners pgo on pgo.id = ga.grid_owner_id
  where ga.grid_area_code = v_grid_area and ga.is_active = true;

  if v_master_ops_grid_owner_id is null or v_master_ops_grid_owner_id is distinct from v_request.grid_owner_id then
    insert into public.facility_data_quality_issues(company_id,customer_id,customer_site_id,grid_owner_id,issue_type,severity,source,recommended_action,retry_allowed,metadata)
    values (p_company_id,v_request.customer_id,v_request.customer_site_id,v_request.grid_owner_id,'grid_owner_conflict','blocking',p_source,'Facility response grid area does not map to the canonical request owner.',false,jsonb_build_object('request_id',p_request_id,'grid_area_code',v_grid_area,'master_ops_grid_owner_id',v_master_ops_grid_owner_id));
    return jsonb_build_object('ok',false,'code','grid_owner_conflict','requestId',p_request_id,'customerId',v_request.customer_id,'customerSiteId',v_request.customer_site_id);
  end if;

  if v_price_area is not null and v_master_price_area is not null and v_price_area <> v_master_price_area then
    insert into public.facility_data_quality_issues(company_id,customer_id,customer_site_id,grid_owner_id,issue_type,severity,source,recommended_action,retry_allowed,metadata)
    values (p_company_id,v_request.customer_id,v_request.customer_site_id,v_request.grid_owner_id,'price_area_conflict','blocking',p_source,'Facility response price area conflicts with canonical grid-area masterdata.',false,jsonb_build_object('request_id',p_request_id,'incoming_price_area',v_price_area,'master_price_area',v_master_price_area,'grid_area_code',v_grid_area));
    return jsonb_build_object('ok',false,'code','price_area_conflict','requestId',p_request_id,'customerId',v_request.customer_id,'customerSiteId',v_request.customer_site_id);
  end if;
  v_price_area := coalesce(v_master_price_area,v_price_area);

  if v_facility_id is not null and v_site.facility_id is not null and trim(v_site.facility_id) <> v_facility_id then
    insert into public.facility_data_quality_issues(company_id,customer_id,customer_site_id,grid_owner_id,issue_type,severity,facility_id,source,recommended_action,retry_allowed,metadata)
    values (p_company_id,v_request.customer_id,v_request.customer_site_id,v_request.grid_owner_id,'facility_identifier_conflict','blocking',v_facility_id,p_source,'Review conflicting facility identifiers before continuing.',false,jsonb_build_object('request_id',p_request_id,'existing_facility_id',v_site.facility_id,'incoming_facility_id',v_facility_id));
    return jsonb_build_object('ok',false,'code','facility_identifier_conflict','requestId',p_request_id,'customerId',v_request.customer_id,'customerSiteId',v_request.customer_site_id);
  end if;

  if v_facility_id is not null then
    v_waits := not gridex_private.prepare_site_facility_v1(p_company_id,v_request.customer_id,v_request.customer_site_id,v_facility_id);
  end if;
  if v_meter_external is not null and not v_waits then
    v_waits := not gridex_private.prepare_site_facility_v1(p_company_id,v_request.customer_id,v_request.customer_site_id,v_meter_external);
  end if;

  if v_facility_id is not null and not v_waits and exists (select 1 from public.customer_sites s where s.company_id=p_company_id and s.id<>v_request.customer_site_id and s.is_active=true and s.normalized_facility_id=v_facility_id) then
    insert into public.facility_data_quality_issues(company_id,customer_id,customer_site_id,grid_owner_id,issue_type,severity,facility_id,source,recommended_action,retry_allowed,metadata)
    values (p_company_id,v_request.customer_id,v_request.customer_site_id,v_request.grid_owner_id,'cross_site_identifier_conflict','blocking',v_facility_id,p_source,'Resolve the duplicate facility identifier across sites.',false,jsonb_build_object('request_id',p_request_id));
    return jsonb_build_object('ok',false,'code','cross_site_identifier_conflict','requestId',p_request_id,'customerId',v_request.customer_id,'customerSiteId',v_request.customer_site_id);
  end if;

  if v_meter_external is not null and not v_waits then
    select * into v_conflict from public.metering_points m where m.company_id=p_company_id and m.site_id<>v_request.customer_site_id and m.status in ('draft','pending_validation','active') and (m.metering_point_id=v_meter_external or m.meter_point_id=v_meter_external or m.ediel_reference=v_meter_external) limit 1;
    if found then
      insert into public.facility_data_quality_issues(company_id,customer_id,customer_site_id,metering_point_id,grid_owner_id,issue_type,severity,ediel_metering_point_id,source,recommended_action,retry_allowed,metadata)
      values (p_company_id,v_request.customer_id,v_request.customer_site_id,v_conflict.id,v_request.grid_owner_id,'duplicate_metering_point','blocking',v_meter_external,p_source,'Resolve the metering-point identity conflict across sites.',false,jsonb_build_object('request_id',p_request_id,'conflicting_site_id',v_conflict.site_id));
      return jsonb_build_object('ok',false,'code','duplicate_metering_point','requestId',p_request_id,'customerId',v_request.customer_id,'customerSiteId',v_request.customer_site_id);
    end if;
  end if;

  if v_site.resolution_id is not null then
    select * into v_previous_resolution from public.customer_site_resolution
    where id=v_site.resolution_id and company_id=p_company_id and customer_site_id=v_request.customer_site_id;
  end if;

  insert into public.customer_site_resolution(
    company_id,customer_id,customer_site_id,customer_application_id,
    grid_owner_id,grid_area_code,grid_area_name,grid_owner_name,price_area,
    resolution_status,confidence,source_chain,input_snapshot,result_snapshot,
    automation_allowed,next_required_action,facility_data_verified_at,verified_by,
    resolved_at,resolver_version,geodata_version,source_claims,conflict_code,
    price_area_assurance_status,price_area_assurance_source,price_area_assurance_confidence,
    price_area_assurance_source_version,price_area_candidate_count,price_area_unique_count,
    price_area_evidence,updated_at
  ) values (
    p_company_id,v_request.customer_id,v_request.customer_site_id,v_request.customer_application_id,
    v_request.grid_owner_id,v_grid_area,v_grid_area_name,v_grid_owner_name,v_price_area,
    'facility_verified',1,
    jsonb_build_array('facility_response',p_source,'grid_owner_information_request','platform_grid_areas'),
    jsonb_build_object('request_id',p_request_id,'source',p_source,'ediel_message_id',p_ediel_message_id),
    jsonb_build_object(
      'gridAreaCode',v_grid_area,'gridAreaName',v_grid_area_name,
      'gridOwnerId',v_request.grid_owner_id,'gridOwnerName',v_grid_owner_name,
      'priceArea',v_price_area,
      'coordinates',jsonb_build_object('latitude',v_site.latitude,'longitude',v_site.longitude,'sweref99X',v_site.sweref99_x,'sweref99Y',v_site.sweref99_y),
      'facility',jsonb_build_object('facilityId',v_facility_id,'meteringPointId',v_meter_external,'verifiedAt',v_now,'source',p_source)
    ),
    false,'Facility data verified. Evaluate supplier-switch and Ediel/PRODAT readiness separately.',v_now,p_actor_user_id,
    v_now,'facility-response-v2',v_previous_resolution.geodata_version,'{}'::jsonb,null,
    'verified','facility_data',1,v_now::text,1,1,
    jsonb_build_object('request_id',p_request_id,'grid_area_code',v_grid_area,'grid_owner_id',v_request.grid_owner_id,'price_area',v_price_area,'source',p_source),v_now
  ) returning id into v_resolution_id;

  update public.customer_sites
  set facility_id=case when v_waits then facility_id else coalesce(v_facility_id,facility_id) end,
      resolution_id=v_resolution_id,
      resolution_status='facility_verified',
      resolution_confidence=1,
      bidding_zone_code=coalesce(v_price_area,bidding_zone_code),
      facility_data_status='verified',facility_data_verified_at=v_now,data_quality_status='verified',
      metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('facility_provenance',jsonb_build_object('sourceType',p_source,'sourceMessageId',p_ediel_message_id,'receivedAt',v_now,'verificationLevel',case when p_source='ediel_inbound' then 'market_verified' else 'externally_verified' end,'verifiedAt',v_now),'facility_resolution_id',v_resolution_id),
      updated_at=v_now,updated_by=p_actor_user_id
  where id=v_request.customer_site_id and company_id=p_company_id and customer_id=v_request.customer_id;

  if v_meter_external is not null and not v_waits then
    select * into v_meter from public.metering_points m where m.company_id=p_company_id and m.customer_id=v_request.customer_id and m.site_id=v_request.customer_site_id and (m.metering_point_id=v_meter_external or m.meter_point_id=v_meter_external or m.ediel_reference=v_meter_external) for update;
    if found then
      update public.metering_points set customer_site_id=v_request.customer_site_id,site_facility_id=coalesce(v_facility_id,site_facility_id),grid_owner_id=coalesce(v_request.grid_owner_id,grid_owner_id),grid_area_code=coalesce(v_grid_area,grid_area_code),price_area_code=coalesce(v_price_area,price_area_code),bidding_zone_code=coalesce(v_price_area,bidding_zone_code),status='active',data_quality_status='verified',verification_status='verified',facility_data_status='verified',facility_data_verified_at=v_now,metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('facility_response_source',p_source,'facility_response_request_id',p_request_id,'source_message_id',p_ediel_message_id,'resolution_id',v_resolution_id),updated_at=v_now,updated_by=p_actor_user_id where id=v_meter.id returning * into v_meter;
    else
      insert into public.metering_points(company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,ediel_reference,site_facility_id,grid_owner_id,grid_area_code,price_area_code,bidding_zone_code,status,measurement_type,reading_frequency,data_quality_status,verification_status,facility_data_status,facility_data_verified_at,metadata,created_by,updated_by)
      values (p_company_id,v_request.customer_id,v_request.customer_site_id,v_request.customer_site_id,v_meter_external,v_meter_external,v_meter_external,v_facility_id,v_request.grid_owner_id,v_grid_area,v_price_area,v_price_area,'active','consumption','hourly','verified','verified','verified',v_now,jsonb_build_object('facility_response_source',p_source,'facility_response_request_id',p_request_id,'source_message_id',p_ediel_message_id,'raw_payload',coalesce(p_raw_payload,'{}'::jsonb),'resolution_id',v_resolution_id),p_actor_user_id,p_actor_user_id) returning * into v_meter;
    end if;
  end if;

  update public.customer_info_requests
  set blocker_code=case when v_waits then blocker_code end,blocker_reason=case when v_waits then blocker_reason end,blocker_details='{}'::jsonb,route_resolution_status='facility_identifier_received',next_required_action='Starta leverantörsbyte när readiness är grön.',metering_point_id=coalesce(v_meter.id,metering_point_id),status='ready_for_switch',updated_at=v_now,updated_by=p_actor_user_id
  where company_id=p_company_id and customer_id=v_request.customer_id and site_id=v_request.customer_site_id and blocker_code='facility_or_metering_point_missing';

  v_received := coalesce(v_request.received_payload,'{}'::jsonb)||jsonb_build_object('source',p_source,'ediel_message_id',p_ediel_message_id,'facility_id',v_facility_id,'metering_point_id',v_meter_external,'grid_area_code',v_grid_area,'price_area',v_price_area,'resolution_id',v_resolution_id,'note',p_note,'raw_payload',coalesce(p_raw_payload,'{}'::jsonb),'completed_at',v_now);

  update public.grid_owner_information_requests
  set status='completed',dispatch_status='completed',received_at=v_now,completed_at=v_now,facility_id=v_facility_id,metering_point_id=v_meter_external,grid_area_code=v_grid_area,price_area=v_price_area,resolution_id=v_resolution_id,received_payload=v_received,metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('completed_by',p_source,'completed_at',v_now,'matched_ediel_message_id',p_ediel_message_id,'atomic_completion',true,'resolution_id',v_resolution_id),updated_at=v_now,updated_by=p_actor_user_id
  where id=p_request_id and company_id=p_company_id;

  return jsonb_build_object('ok',true,'alreadyCompleted',false,'requestId',p_request_id,'customerId',v_request.customer_id,'customerSiteId',v_request.customer_site_id,'meteringPointRecordId',v_meter.id,'operationId',v_request.operation_id,'facilityId',v_facility_id,'meteringPointExternalId',v_meter_external,'gridAreaCode',v_grid_area,'priceAreaCode',v_price_area,'resolutionId',v_resolution_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.gridex_register_contract_facility_values_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_values jsonb, p_confirm_issue_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_contract record;
  v_site public.customer_sites%rowtype;
  v_point public.metering_points%rowtype;
  v_has_point boolean := false;
  v_site_verified boolean;
  v_point_verified boolean := false;
  v_signed boolean;
  v_issue public.facility_data_quality_issues%rowtype;
  v_has_issue boolean := false;
  v_issue_id uuid;
  v_field text;
  v_point_field text;
  v_incoming text;
  v_stored text;
  v_point_stored text;
  v_same boolean;
  v_point_conflict boolean;
  v_needs_confirm boolean;
  v_confirmed boolean;
  v_protections jsonb;
  v_reason text;
  v_fac_state text;            -- facility_id outcome: written, same, conflict, refused (null: not sent)
  v_fac_value text;            -- the accepted or conflicting facility id
  v_gsrn text;
  v_mp_stored text;
  v_site_set jsonb := '{}'::jsonb;
  v_point_set jsonb := '{}'::jsonb;
  v_meter_point_set text;
  v_changed jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_refused jsonb := '[]'::jsonb;
  v_reasons jsonb := '[]'::jsonb;
  v_conflict_recorded boolean := false;
  v_now timestamptz := now();
  -- Owner decision 2026-12-20 (812000): verified values overwritten with a different value.
  v_site_reset jsonb := '[]'::jsonb;   -- site fields whose verified value was replaced, not grid-owner confirmed
  v_site_kept jsonb := '[]'::jsonb;    -- site fields replaced with a value the grid owner already confirmed
  v_point_reset jsonb := '[]'::jsonb;
  v_point_kept jsonb := '[]'::jsonb;
  v_mp_check text;                     -- meter_point_id outcome before the write: reset or kept
  v_site_outcome text;
  v_point_outcome text;
  v_followup_id uuid;
  v_verification jsonb;
  v_verification_note text;
begin
  if p_company_id is null or p_customer_id is null or p_contract_id is null
     or p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception using errcode = '22023', message = 'contract_facility_scope_required';
  end if;
  if not coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'contracts.write'), false) then
    raise exception using errcode = '42501', message = 'contract_facility_permission_denied';
  end if;

  select c.id, c.status, c.signed_at, coalesce(c.customer_site_id, c.site_id) as site_id, c.metering_point_id
    into v_contract
    from public.customer_contracts c
   where c.id = p_contract_id and c.company_id = p_company_id and c.customer_id = p_customer_id
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'contract_facility_contract_not_found';
  end if;
  if v_contract.site_id is null then
    return jsonb_build_object('ok', false, 'code', 'contract_site_required');
  end if;

  select * into v_site
    from public.customer_sites s
   where s.id = v_contract.site_id and s.company_id = p_company_id and s.customer_id = p_customer_id
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'contract_facility_site_not_found';
  end if;

  if v_contract.metering_point_id is not null then
    select * into v_point
      from public.metering_points m
     where m.id = v_contract.metering_point_id and m.company_id = p_company_id
     for update;
    if not found or coalesce(v_point.customer_site_id, v_point.site_id) is distinct from v_site.id then
      raise exception using errcode = 'P0002', message = 'contract_facility_metering_point_not_found';
    end if;
    v_has_point := true;
    v_point_verified := v_point.verification_status = 'verified' or v_point.facility_data_verified_at is not null;
  end if;

  v_site_verified := v_site.facility_data_status = 'verified' or v_site.facility_data_verified_at is not null;
  v_signed := v_contract.signed_at is not null
    or v_contract.status not in ('draft', 'pending_signature', 'signature_failed');

  if p_confirm_issue_id is not null then
    select * into v_issue
      from public.facility_data_quality_issues q
     where q.id = p_confirm_issue_id and q.company_id = p_company_id and q.customer_id = p_customer_id
       and q.customer_site_id = v_site.id and q.issue_type = 'contract_send_value_conflict'
       and q.status = 'open' and q.metadata ->> 'contract_id' = p_contract_id::text
     for update;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'confirmation_not_found');
    end if;
    v_has_issue := true;
  end if;

  foreach v_field in array array['facility_id', 'grid_area_code', 'price_area_code'] loop
    v_incoming := nullif(btrim(coalesce(p_values ->> v_field, '')), '');
    continue when v_incoming is null;
    if v_field <> 'facility_id' then
      v_incoming := upper(regexp_replace(v_incoming, '\s+', '', 'g'));
    end if;
    v_point_field := case v_field when 'facility_id' then 'site_facility_id' else v_field end;
    v_stored := nullif(btrim(coalesce(to_jsonb(v_site) ->> v_field, '')), '');
    v_point_stored := case when v_has_point
      then nullif(btrim(coalesce(to_jsonb(v_point) ->> v_point_field, '')), '') end;

    if (v_field = 'price_area_code' and v_incoming not in ('SE1', 'SE2', 'SE3', 'SE4'))
       or (v_field = 'grid_area_code' and v_incoming !~ '^[A-Z0-9]{3,8}$')
       or (v_field = 'facility_id' and public.gridex_normalize_facility_id(v_incoming) is null) then
      v_refused := v_refused || jsonb_build_object('field', v_field, 'entered', v_incoming, 'reason', 'invalid_value');
      if v_field = 'facility_id' then v_fac_state := 'refused'; end if;
      continue;
    end if;

    v_same := case when v_field = 'facility_id'
      then public.gridex_normalize_facility_id(v_stored) is not distinct from public.gridex_normalize_facility_id(v_incoming)
      else v_stored is not distinct from v_incoming end;

    -- A facility id belongs to one site of the company (never overwritten, even confirmed).
    if v_field = 'facility_id' and not v_same then
      perform gridex_private.prepare_site_facility_v1(p_company_id, p_customer_id, v_site.id, v_incoming);
    end if;
    if v_field = 'facility_id' and not v_same and exists (
      select 1 from public.customer_sites o
       where o.company_id = p_company_id and o.id <> v_site.id
         and o.normalized_facility_id = public.gridex_normalize_facility_id(v_incoming)
    ) then
      v_refused := v_refused || jsonb_build_object('field', v_field, 'stored', v_stored, 'entered', v_incoming,
        'reason', 'facility_id_used_by_other_site');
      v_fac_state := 'refused';
      continue;
    end if;

    if v_same then
      -- The site already has it; only an empty metering point value is completed.
      if v_has_point and v_point_stored is null and v_stored is not null and not v_point_verified then
        v_point_set := v_point_set || jsonb_build_object(v_point_field, v_stored);
        v_changed := v_changed || jsonb_build_object('field', v_field, 'target', 'metering_point', 'from', null, 'to', v_stored);
      end if;
      if v_field = 'facility_id' then v_fac_state := 'same'; v_fac_value := v_stored; end if;
      continue;
    end if;

    -- A verified metering point value that differs is protected like a verified site value.
    v_point_conflict := v_has_point and v_point_stored is not null and v_point_verified and (
      case when v_field = 'facility_id'
        then public.gridex_normalize_facility_id(v_point_stored) is distinct from public.gridex_normalize_facility_id(v_incoming)
        else v_point_stored is distinct from v_incoming end);
    v_needs_confirm := v_stored is not null or v_point_conflict;
    v_protections := '[]'::jsonb;
    v_confirmed := false;

    if v_needs_confirm then
      if (v_stored is not null and v_site_verified) or v_point_conflict then
        v_protections := v_protections || to_jsonb('grid_owner_verified'::text);
      end if;
      if v_signed then
        v_protections := v_protections || to_jsonb('contract_signed'::text);
      end if;
      -- The confirmation must name exactly what is stored now, the same entered value and
      -- the same protections (rows from 810000 carry neither point_stored nor protections).
      v_confirmed := v_has_issue and exists (
        select 1 from jsonb_array_elements(coalesce(v_issue.metadata -> 'conflicts', '[]'::jsonb)) e
         where e ->> 'field' = v_field
           and (e ->> 'stored') is not distinct from v_stored
           and e ->> 'entered' = v_incoming
           and (e ->> 'point_stored') is not distinct from (case when v_point_conflict then v_point_stored end)
           and coalesce(e -> 'protections', '[]'::jsonb) = v_protections
      );
      if not v_confirmed then
        v_conflicts := v_conflicts || (jsonb_build_object('field', v_field, 'stored', v_stored, 'entered', v_incoming,
          'protections', v_protections)
          || case when v_point_conflict then jsonb_build_object('point_stored', v_point_stored) else '{}'::jsonb end);
        if v_field = 'facility_id' then v_fac_state := 'conflict'; v_fac_value := v_incoming; end if;
        continue;
      end if;
    end if;

    v_reason := nullif(concat_ws('; ',
      case when v_protections ? 'grid_owner_verified' then 'confirmed overwrite of verified value' end,
      case when v_protections ? 'contract_signed' then 'after signing' end), '');
    if v_reason is not null and not (v_reasons ? v_reason) then
      v_reasons := v_reasons || to_jsonb(v_reason);
    end if;

    -- A grid-owner verified site value replaced with a different value: verification stays
    -- only when the grid owner already confirmed the new value for this site.
    if v_confirmed and v_stored is not null and v_site_verified then
      if public.gridex_contract_facility_value_grid_owner_confirmed_v1(p_company_id, v_site.id, v_field, v_incoming) then
        v_site_kept := v_site_kept || to_jsonb(v_field);
      else
        v_site_reset := v_site_reset || to_jsonb(v_field);
      end if;
    end if;

    v_site_set := v_site_set || jsonb_build_object(v_field, v_incoming);
    v_changed := v_changed || (jsonb_build_object('field', v_field, 'target', 'site', 'from', v_stored, 'to', v_incoming,
      'confirmed', v_needs_confirm)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason, 'protections', v_protections) else '{}'::jsonb end);
    if v_has_point and v_point_stored is distinct from v_incoming
       and (not v_point_verified or v_confirmed) then
      if v_point_verified and v_point_stored is not null then
        if public.gridex_contract_facility_value_grid_owner_confirmed_v1(p_company_id, v_site.id, v_field, v_incoming) then
          v_point_kept := v_point_kept || to_jsonb(v_field);
        else
          v_point_reset := v_point_reset || to_jsonb(v_field);
        end if;
      end if;
      v_point_set := v_point_set || jsonb_build_object(v_point_field, v_incoming);
      v_changed := v_changed || (jsonb_build_object('field', v_field, 'target', 'metering_point', 'from', v_point_stored, 'to', v_incoming)
        || case when v_reason is not null then jsonb_build_object('reason', v_reason, 'confirmed', true) else '{}'::jsonb end);
    end if;
    if v_field = 'facility_id' then v_fac_state := 'written'; v_fac_value := v_incoming; end if;
  end loop;

  -- Decision 2: the facility id is the metering point's mätpunkts-ID.
  if v_has_point and v_fac_state in ('written', 'same', 'conflict') then
    v_mp_stored := nullif(btrim(coalesce(v_point.meter_point_id, '')), '');
    if not public.gridex_is_valid_swedish_facility_id_v1(v_fac_value) then
      if v_mp_stored is null and v_fac_state <> 'conflict' then
        v_refused := v_refused || jsonb_build_object('field', 'meter_point_id', 'stored', null, 'entered', v_fac_value,
          'reason', 'not_swedish_facility_id');
      end if;
    else
      v_gsrn := regexp_replace(v_fac_value, '[\s-]', '', 'g');
      if regexp_replace(coalesce(v_mp_stored, ''), '[\s-]', '', 'g') = v_gsrn then
        null; -- already the same
      elsif exists (
        select 1 from public.metering_points o
         where o.company_id = p_company_id and o.id <> v_point.id
           and (o.meter_point_id = v_gsrn or regexp_replace(coalesce(o.meter_point_id, ''), '[\s-]', '', 'g') = v_gsrn)
      ) then
        v_refused := v_refused || jsonb_build_object('field', 'meter_point_id', 'stored', v_mp_stored, 'entered', v_gsrn,
          'reason', 'meter_point_id_used_by_other_point');
      elsif v_mp_stored is null then
        if v_fac_state <> 'conflict' then
          v_meter_point_set := v_gsrn;
        end if;
      else
        v_protections := '[]'::jsonb;
        if v_point_verified then v_protections := v_protections || to_jsonb('grid_owner_verified'::text); end if;
        if v_signed then v_protections := v_protections || to_jsonb('contract_signed'::text); end if;
        v_confirmed := v_fac_state <> 'conflict' and v_has_issue and exists (
          select 1 from jsonb_array_elements(coalesce(v_issue.metadata -> 'conflicts', '[]'::jsonb)) e
           where e ->> 'field' = 'meter_point_id' and e ->> 'stored' = v_mp_stored and e ->> 'entered' = v_gsrn
             and coalesce(e -> 'protections', '[]'::jsonb) = v_protections
        );
        if v_confirmed then
          v_meter_point_set := v_gsrn;
          if v_point_verified then
            v_mp_check := case when public.gridex_contract_facility_value_grid_owner_confirmed_v1(
              p_company_id, v_site.id, 'meter_point_id', v_gsrn) then 'kept' else 'reset' end;
          end if;
          v_reason := nullif(concat_ws('; ',
            case when v_protections ? 'grid_owner_verified' then 'confirmed overwrite of verified value' end,
            case when v_protections ? 'contract_signed' then 'after signing' end), '');
          if v_reason is not null and not (v_reasons ? v_reason) then
            v_reasons := v_reasons || to_jsonb(v_reason);
          end if;
        else
          v_conflicts := v_conflicts || jsonb_build_object('field', 'meter_point_id', 'stored', v_mp_stored,
            'entered', v_gsrn, 'protections', v_protections);
        end if;
      end if;
    end if;
  end if;

  if v_site_set <> '{}'::jsonb then
    update public.customer_sites s
       set facility_id = case when v_site_set ? 'facility_id' then v_site_set ->> 'facility_id' else s.facility_id end,
           grid_area_code = case when v_site_set ? 'grid_area_code' then v_site_set ->> 'grid_area_code' else s.grid_area_code end,
           price_area_code = case when v_site_set ? 'price_area_code' then v_site_set ->> 'price_area_code' else s.price_area_code end,
           metadata = coalesce(s.metadata, '{}'::jsonb) || jsonb_build_object('contract_send_facility', jsonb_build_object(
             'contract_id', p_contract_id, 'fields', (select jsonb_agg(k) from jsonb_object_keys(v_site_set) k),
             'source', 'contract_send_staff_entered', 'actor_user_id', p_actor_user_id, 'recorded_at', v_now,
             'overwrite_reasons', v_reasons)),
           updated_at = v_now,
           updated_by = p_actor_user_id
     where s.id = v_site.id and s.company_id = p_company_id and s.customer_id = p_customer_id;
  end if;

  if v_point_set <> '{}'::jsonb then
    update public.metering_points m
       set site_facility_id = case when v_point_set ? 'site_facility_id' then v_point_set ->> 'site_facility_id' else m.site_facility_id end,
           grid_area_code = case when v_point_set ? 'grid_area_code' then v_point_set ->> 'grid_area_code' else m.grid_area_code end,
           price_area_code = case when v_point_set ? 'price_area_code' then v_point_set ->> 'price_area_code' else m.price_area_code end,
           updated_at = v_now,
           updated_by = p_actor_user_id
     where m.id = v_point.id and m.company_id = p_company_id;
  end if;

  if v_meter_point_set is not null then
    begin
      update public.metering_points m
         set meter_point_id = v_meter_point_set, updated_at = v_now, updated_by = p_actor_user_id
       where m.id = v_point.id and m.company_id = p_company_id;
      v_changed := v_changed || (jsonb_build_object('field', 'meter_point_id', 'target', 'metering_point',
        'from', v_mp_stored, 'to', v_meter_point_set, 'confirmed', v_mp_stored is not null)
        || case when v_mp_stored is not null and v_reason is not null and v_confirmed
             then jsonb_build_object('reason', v_reason) else '{}'::jsonb end);
      if v_mp_check = 'kept' then
        v_point_kept := v_point_kept || to_jsonb('meter_point_id'::text);
      elsif v_mp_check = 'reset' then
        v_point_reset := v_point_reset || to_jsonb('meter_point_id'::text);
      end if;
    exception when unique_violation then
      -- Another metering point of the company took the id meanwhile.
      v_refused := v_refused || jsonb_build_object('field', 'meter_point_id', 'stored', v_mp_stored,
        'entered', v_meter_point_set, 'reason', 'meter_point_id_used_by_other_point');
      v_meter_point_set := null;
    end;
  end if;

  -- Owner decision 2026-12-20 (812000): an overwritten verified value that the grid owner has
  -- not confirmed resets the verification (the values the existing code uses for unverified
  -- data: site facility_data_status 'unverified', metering point verification_status
  -- 'pending_verification', verified-at cleared) and opens one follow-up for the grid owner.
  v_site_outcome := case when jsonb_array_length(v_site_reset) > 0 then 'reset'
                         when jsonb_array_length(v_site_kept) > 0 then 'kept' end;
  v_point_outcome := case when jsonb_array_length(v_point_reset) > 0 then 'reset'
                          when jsonb_array_length(v_point_kept) > 0 then 'kept' end;
  v_verification_note := case
    when 'reset' in (v_site_outcome, v_point_outcome) then 'verification reset, awaiting grid owner confirmation'
    when 'kept' in (v_site_outcome, v_point_outcome) then 'kept verified: matches grid owner confirmation' end;

  if v_site_outcome = 'reset' then
    update public.customer_sites s
       set facility_data_status = 'unverified',
           facility_data_verified_at = null,
           metadata = coalesce(s.metadata, '{}'::jsonb) || jsonb_build_object('facility_verification_reset', jsonb_build_object(
             'contract_id', p_contract_id, 'fields', v_site_reset, 'previous_status', v_site.facility_data_status,
             'previous_verified_at', v_site.facility_data_verified_at, 'actor_user_id', p_actor_user_id, 'reset_at', v_now,
             'reason', 'verification reset, awaiting grid owner confirmation')),
           updated_at = v_now,
           updated_by = p_actor_user_id
     where s.id = v_site.id and s.company_id = p_company_id and s.customer_id = p_customer_id;
  end if;

  if v_point_outcome = 'reset' then
    update public.metering_points m
       set verification_status = 'pending_verification',
           facility_data_status = 'unverified',
           facility_data_verified_at = null,
           metadata = coalesce(m.metadata, '{}'::jsonb) || jsonb_build_object('facility_verification_reset', jsonb_build_object(
             'contract_id', p_contract_id, 'fields', v_point_reset, 'previous_status', v_point.verification_status,
             'previous_verified_at', v_point.facility_data_verified_at, 'actor_user_id', p_actor_user_id, 'reset_at', v_now,
             'reason', 'verification reset, awaiting grid owner confirmation')),
           updated_at = v_now,
           updated_by = p_actor_user_id
     where m.id = v_point.id and m.company_id = p_company_id;
  end if;

  if 'reset' in (v_site_outcome, v_point_outcome) then
    -- One open follow-up per site (the site row is locked above, so this cannot race):
    -- the existing operator issue kind needs_grid_owner_followup. The application then asks
    -- the grid owner through the facility lookup when a valid fullmakt exists and links it.
    select q.id into v_followup_id
      from public.facility_data_quality_issues q
     where q.company_id = p_company_id and q.customer_site_id = v_site.id
       and q.issue_type = 'needs_grid_owner_followup' and q.source = 'contract_send'
       and q.status in ('open', 'waiting_grid_owner')
     order by q.created_at desc
     limit 1
     for update;
    if found then
      update public.facility_data_quality_issues q
         set facility_id = coalesce(v_site_set ->> 'facility_id', v_site.facility_id),
             grid_area_code = coalesce(v_site_set ->> 'grid_area_code', v_site.grid_area_code),
             price_area = coalesce(v_site_set ->> 'price_area_code', v_site.price_area_code),
             metering_point_id = coalesce(q.metering_point_id, case when v_has_point then v_point.id end),
             metadata = coalesce(q.metadata, '{}'::jsonb) || jsonb_build_object(
               'contract_id', p_contract_id,
               -- Fields of an earlier overwrite still wait for the grid owner: they are kept.
               'site_fields', (select coalesce(jsonb_agg(distinct f), '[]'::jsonb) from jsonb_array_elements(
                 case when jsonb_typeof(q.metadata -> 'site_fields') = 'array' then q.metadata -> 'site_fields' else '[]'::jsonb end || v_site_reset) f),
               'metering_point_fields', (select coalesce(jsonb_agg(distinct f), '[]'::jsonb) from jsonb_array_elements(
                 case when jsonb_typeof(q.metadata -> 'metering_point_fields') = 'array' then q.metadata -> 'metering_point_fields' else '[]'::jsonb end || v_point_reset) f),
               'updated_at', v_now, 'updated_by', p_actor_user_id)
       where q.id = v_followup_id and q.company_id = p_company_id;
    else
      insert into public.facility_data_quality_issues (
        company_id, customer_id, customer_site_id, metering_point_id, grid_owner_id, issue_type, status, severity,
        facility_id, grid_area_code, price_area, source, source_actor_id, source_error_code, recommended_action,
        retry_allowed, next_readiness_required, metadata)
      values (
        p_company_id, p_customer_id, v_site.id, case when v_has_point then v_point.id end,
        nullif(to_jsonb(v_site) ->> 'grid_owner_id', '')::uuid,
        'needs_grid_owner_followup', 'open', 'warning',
        coalesce(v_site_set ->> 'facility_id', v_site.facility_id),
        coalesce(v_site_set ->> 'grid_area_code', v_site.grid_area_code),
        coalesce(v_site_set ->> 'price_area_code', v_site.price_area_code),
        'contract_send', p_actor_user_id, 'verification_reset_after_overwrite',
        'Be nätägaren bekräfta de nya anläggningsuppgifterna. Verifieringen återställdes när ett verifierat värde skrevs över.',
        true, true,
        jsonb_build_object('reason', 'verification reset, awaiting grid owner confirmation', 'contract_id', p_contract_id,
          'site_fields', v_site_reset, 'metering_point_fields', v_point_reset, 'created_at', v_now))
      returning id into v_followup_id;
    end if;
  end if;

  v_verification := case when v_verification_note is not null then jsonb_build_object(
    'site', v_site_outcome, 'metering_point', v_point_outcome,
    'site_fields_reset', v_site_reset, 'site_fields_kept', v_site_kept,
    'metering_point_fields_reset', v_point_reset, 'metering_point_fields_kept', v_point_kept,
    'note', v_verification_note, 'followup_issue_id', v_followup_id) end;

  -- One open conflict row per contract: reused, updated to the current conflicts, and
  -- resolved once nothing is left to confirm.
  if not v_has_issue then
    select * into v_issue
      from public.facility_data_quality_issues q
     where q.company_id = p_company_id and q.customer_id = p_customer_id and q.customer_site_id = v_site.id
       and q.issue_type = 'contract_send_value_conflict' and q.status = 'open'
       and q.metadata ->> 'contract_id' = p_contract_id::text
     order by q.created_at desc
     limit 1
     for update;
    v_has_issue := found;
  end if;

  if jsonb_array_length(v_conflicts) > 0 then
    if v_has_issue then
      if v_issue.metadata -> 'conflicts' is distinct from v_conflicts then
        update public.facility_data_quality_issues
           set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('conflicts', v_conflicts, 'updated_at', v_now)
         where id = v_issue.id and company_id = p_company_id;
        v_conflict_recorded := true;
      end if;
      v_issue_id := v_issue.id;
    else
      insert into public.facility_data_quality_issues (
        company_id, customer_id, customer_site_id, metering_point_id, issue_type, status, severity,
        facility_id, grid_area_code, price_area, source, source_actor_id, recommended_action,
        retry_allowed, next_readiness_required, metadata)
      values (
        p_company_id, p_customer_id, v_site.id, case when v_has_point then v_point.id end,
        'contract_send_value_conflict', 'open', 'warning',
        v_site.facility_id, v_site.grid_area_code, v_site.price_area_code, 'contract_send', p_actor_user_id,
        'Bekräfta eller avvisa de anläggningsuppgifter som angavs när avtalet skickades.',
        false, false,
        jsonb_build_object('contract_id', p_contract_id, 'conflicts', v_conflicts, 'created_at', v_now))
      returning id into v_issue_id;
      v_conflict_recorded := true;
    end if;
  elsif v_has_issue then
    update public.facility_data_quality_issues
       set status = 'resolved', resolved_at = v_now, resolved_by = p_actor_user_id,
           metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
             'resolution', case when jsonb_array_length(v_changed) = 0 and jsonb_array_length(v_refused) > 0 then 'refused'
                                when p_confirm_issue_id is not null then 'confirmed' else 'no_conflict_left' end,
             'refused', v_refused, 'overwrite_reasons', v_reasons, 'resolved_at', v_now)
     where id = v_issue.id and company_id = p_company_id;
  end if;

  if jsonb_array_length(v_changed) > 0 or v_conflict_recorded then
    insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
    values (p_company_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
      case when p_actor_user_id is null then 'contract_send_facility' end,
      'customer_site', v_site.id::text,
      case when jsonb_array_length(v_changed) > 0 then 'contract_facility_values.registered'
           else 'contract_facility_values.conflict_recorded' end,
      jsonb_build_object('facility_id', v_site.facility_id, 'grid_area_code', v_site.grid_area_code,
        'price_area_code', v_site.price_area_code)
        || case when v_has_point then jsonb_build_object('metering_point', jsonb_build_object(
             'site_facility_id', v_point.site_facility_id, 'grid_area_code', v_point.grid_area_code,
             'price_area_code', v_point.price_area_code, 'meter_point_id', v_point.meter_point_id)) else '{}'::jsonb end,
      v_site_set
        || case when v_point_set <> '{}'::jsonb or v_meter_point_set is not null
             then jsonb_build_object('metering_point', v_point_set
               || case when v_meter_point_set is not null then jsonb_build_object('meter_point_id', v_meter_point_set) else '{}'::jsonb end)
             else '{}'::jsonb end,
      jsonb_build_object('customer_id', p_customer_id, 'contract_id', p_contract_id,
        'metering_point_id', case when v_has_point then v_point.id end, 'changed', v_changed,
        'conflicts', v_conflicts, 'refused', v_refused, 'issue_id', v_issue_id,
        'confirm_issue_id', p_confirm_issue_id, 'overwrite_reasons', v_reasons,
        'reason', case when jsonb_array_length(v_reasons) > 0
          then (select string_agg(r, '; ') from jsonb_array_elements_text(v_reasons) r) end)
        || case when v_verification is not null
             then jsonb_build_object('verification', v_verification, 'verification_note', v_verification_note)
             else '{}'::jsonb end,
      gen_random_uuid()::text, 'contract-send-facility:' || p_contract_id::text, 'customer_site', v_site.id::text,
      case when v_site_outcome = 'reset' then v_site.facility_data_status end,
      case when v_site_outcome = 'reset' then 'unverified' end);
  end if;

  return jsonb_build_object(
    'ok', true,
    'site_id', v_site.id,
    'metering_point_id', case when v_has_point then v_point.id end,
    'changed', v_changed,
    'conflicts', v_conflicts,
    'refused', v_refused,
    'issue_id', case when jsonb_array_length(v_conflicts) > 0 then v_issue_id end,
    'verification', v_verification);
end;
$function$;

CREATE OR REPLACE FUNCTION gridex_received_sources.gridex_apply_exact_z02_core_before_current_source_v1(p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_request_id uuid, p_message_id uuid, p_operation_id uuid DEFAULT NULL::uuid, p_actor_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_request public.customer_info_requests%rowtype;
  v_message public.ediel_messages%rowtype;
  v_site public.customer_sites%rowtype;
  v_meter public.metering_points%rowtype;
  v_conflict public.metering_points%rowtype;
  v_meter_external text;
  v_facility_id text;
  v_grid_area text;
  v_price_area text;
  v_source gridex_received_sources.sources%rowtype;
  v_dispatch gridex_ediel_transport.attempts%rowtype;
  v_original public.ediel_messages%rowtype;
  v_applied gridex_received_sources.z02_core_applications%rowtype;
  v_assessment gridex_received_sources.validation_assessments%rowtype;
  v_customer public.customers%rowtype;
  v_snapshot public.customer_operation_request_snapshots%rowtype;
  v_inbound_wire jsonb;v_original_wire jsonb;v_object jsonb;v_original_object jsonb;v_facet jsonb;
  v_match_count integer;v_result jsonb;v_expected_identity text;v_expected_qualifier text;
  v_current_address_hash text;
  v_price_area_count integer := 0;
  v_now timestamptz := now();
begin
  select * into v_request
  from public.customer_info_requests
  where id = p_request_id
    and company_id = p_company_id
    and customer_id = p_customer_id
    and site_id = p_site_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'z02_request_site_customer_mismatch');
  end if;

  select * into v_message
  from public.ediel_messages
  where id = p_message_id
    and company_id = p_company_id
    and direction = 'inbound'
    and message_family = 'PRODAT'
    and upper(coalesce(message_code, '')) = 'Z02'
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'z02_inbound_message_not_found');
  end if;

  select * into v_site
  from public.customer_sites
  where id = p_site_id
    and company_id = p_company_id
    and customer_id = p_customer_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'z02_site_not_found');
  end if;

  if v_message.customer_id is not null and v_message.customer_id <> p_customer_id then
    return jsonb_build_object('ok', false, 'code', 'z02_customer_mismatch');
  end if;
  if v_message.site_id is not null and v_message.site_id <> p_site_id then
    return jsonb_build_object('ok', false, 'code', 'response_site_mismatch');
  end if;
  if v_request.grid_owner_id is not null
     and v_message.grid_owner_id is not null
     and v_request.grid_owner_id <> v_message.grid_owner_id then
    return jsonb_build_object('ok', false, 'code', 'grid_owner_conflict');
  end if;

  -- Lock/read the original tenant/environment source, never hydrate authority
  -- from mutable parsed_payload, validation_report, an incoming JSON signal or
  -- a cached job result. Already committed same-scope outcomes stay immutable.
  SELECT * INTO v_source FROM gridex_received_sources.sources
   WHERE source_message_id=p_message_id AND company_id=p_company_id AND environment=v_message.environment AND message_code='Z02';
  IF NOT FOUND OR v_source.raw_payload IS NULL OR v_source.payload_hash IS DISTINCT FROM v_message.immutable_payload_hash
   OR v_source.raw_payload IS DISTINCT FROM v_message.raw_payload OR v_source.source_received_at IS NULL THEN
   RETURN jsonb_build_object('ok',false,'code','z02_frozen_source_unavailable');END IF;
  SELECT * INTO v_applied FROM gridex_received_sources.z02_core_applications WHERE source_message_id=p_message_id AND request_id=p_request_id;
  IF FOUND THEN
   IF v_applied.company_id IS DISTINCT FROM p_company_id OR v_applied.customer_id IS DISTINCT FROM p_customer_id OR v_applied.site_id IS DISTINCT FROM p_site_id
    OR v_applied.source_payload_hash IS DISTINCT FROM v_source.payload_hash THEN RETURN jsonb_build_object('ok',false,'code','z02_applied_source_scope_mismatch');END IF;
   RETURN v_applied.result;
  END IF;
  SELECT count(*) INTO v_match_count FROM gridex_received_sources.validation_assessments a
   WHERE a.source_message_id=p_message_id AND a.company_id=p_company_id AND a.environment=v_source.environment AND a.source_payload_hash=v_source.payload_hash
   AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=a.id);
  IF v_match_count<>1 THEN RETURN jsonb_build_object('ok',false,'code','z02_current_canonical_assessment_ambiguous'); END IF;
  SELECT a.* INTO v_assessment FROM gridex_received_sources.validation_assessments a
   WHERE a.source_message_id=p_message_id AND a.company_id=p_company_id AND a.environment=v_source.environment AND a.source_payload_hash=v_source.payload_hash
   AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=a.id);
  IF NOT FOUND OR v_assessment.facts_text::jsonb->>'syntaxDecision' IS DISTINCT FROM 'accepted'
   OR v_assessment.facts_text::jsonb->>'applicationDecision' IS DISTINCT FROM 'accepted' OR v_assessment.facts_text::jsonb->>'functionalDecision' IS DISTINCT FROM 'accepted' THEN
   RETURN jsonb_build_object('ok',false,'code','z02_canonical_source_not_accepted');END IF;
  SELECT * INTO v_original FROM public.ediel_messages
   WHERE id=v_request.ediel_message_id AND company_id=p_company_id AND environment=v_source.environment AND direction='outbound' AND message_standard='edifact' AND message_family='PRODAT' AND message_code='Z01'
    AND customer_id=p_customer_id AND site_id=p_site_id FOR SHARE;
  IF NOT FOUND OR v_original.raw_payload IS NULL OR v_original.immutable_rendered_at IS NULL
   OR v_original.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(v_original.raw_payload,'UTF8')),'hex')
   OR v_request.operation_id IS NULL OR p_operation_id IS NOT NULL AND p_operation_id IS DISTINCT FROM v_request.operation_id THEN
   RETURN jsonb_build_object('ok',false,'code','z02_originating_sent_source_unavailable');END IF;
  SELECT * INTO v_dispatch FROM gridex_ediel_transport.attempts a
   WHERE a.message_id=v_original.id AND a.company_id=p_company_id AND a.environment=v_source.environment
    AND a.binding->>'originalHash'=v_original.immutable_payload_hash AND a.classification='accepted'
    AND a.entered_at IS NOT NULL AND a.observed_at IS NOT NULL AND a.entered_at<=a.observed_at AND pg_catalog.date_trunc('second',a.observed_at)<=v_source.source_received_at
   ORDER BY a.observed_at,a.id LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','z02_originating_dispatch_proof_required'); END IF;
  v_inbound_wire:=gridex_received_sources.z02_core_wire_v1(v_source.raw_payload);v_original_wire:=gridex_received_sources.z02_core_wire_v1(v_original.raw_payload);
  IF v_inbound_wire IS NULL OR v_original_wire IS NULL OR v_inbound_wire->>'code'<>'Z02' OR v_original_wire->>'code'<>'Z01'
   OR v_inbound_wire->>'sender' IS DISTINCT FROM v_original_wire->>'receiver' OR v_inbound_wire->>'receiver' IS DISTINCT FROM v_original_wire->>'sender'
   OR v_inbound_wire->>'transportSender' IS DISTINCT FROM v_original_wire->>'transportReceiver' OR v_inbound_wire->>'transportReceiver' IS DISTINCT FROM v_original_wire->>'transportSender' THEN
   RETURN jsonb_build_object('ok',false,'code','z02_original_party_namespace_mismatch');END IF;
  SELECT count(*) INTO v_match_count FROM jsonb_array_elements(v_original_wire->'objects') x
   WHERE x->>'objectId'=coalesce(nullif(btrim(v_site.normalized_facility_id),''),nullif(btrim(v_site.facility_id),''));
  IF v_match_count<>1 THEN RETURN jsonb_build_object('ok',false,'code','z02_originating_object_ambiguous');END IF;
  SELECT x INTO v_original_object FROM jsonb_array_elements(v_original_wire->'objects') x
   WHERE x->>'objectId'=coalesce(nullif(btrim(v_site.normalized_facility_id),''),nullif(btrim(v_site.facility_id),''));
  SELECT count(*) INTO v_match_count FROM jsonb_array_elements(v_inbound_wire->'objects') x
   WHERE x->>'objectId'=v_original_object->>'objectId' AND x->>'identityAgency'=v_original_object->>'identityAgency'
    AND x->>'lineReference'=v_original_object->>'lineReference';
  IF v_match_count<>1 OR nullif(v_original_object->>'lineReference','') IS NULL THEN RETURN jsonb_build_object('ok',false,'code','z02_original_object_reference_mismatch');END IF;
  SELECT x INTO v_object FROM jsonb_array_elements(v_inbound_wire->'objects') x
   WHERE x->>'objectId'=v_original_object->>'objectId' AND x->>'identityAgency'=v_original_object->>'identityAgency' AND x->>'lineReference'=v_original_object->>'lineReference';
  SELECT count(*) INTO v_match_count FROM jsonb_array_elements(v_assessment.facts_text::jsonb#>'{registerValidation,objects}') x
   WHERE x->>'objectId'=v_object->>'objectId' AND x->>'identityAgency'=v_object->>'identityAgency' AND x->>'messageIndex'='0'
    AND x->>'messageReference'=v_inbound_wire->>'messageReference';
  IF v_match_count<>1 THEN RETURN jsonb_build_object('ok',false,'code','z02_own_canonical_object_ambiguous'); END IF;
  SELECT x INTO v_facet FROM jsonb_array_elements(v_assessment.facts_text::jsonb#>'{registerValidation,objects}') x
   WHERE x->>'objectId'=v_object->>'objectId' AND x->>'identityAgency'=v_object->>'identityAgency' AND x->>'messageIndex'='0'
    AND x->>'messageReference'=v_inbound_wire->>'messageReference';
  IF v_facet->>'disposition' IS DISTINCT FROM 'accepted' OR jsonb_array_length(v_facet->'registers') IS DISTINCT FROM 1
   OR v_facet#>>'{registers,0,lineIndex}' IS DISTINCT FROM v_object->>'lineIndex' OR v_facet#>>'{registers,0,segmentIndex}' IS DISTINCT FROM v_object->>'segmentIndex'
   OR v_facet#>>'{registers,0,lineNumber}' IS DISTINCT FROM v_object->>'lineNumber' THEN RETURN jsonb_build_object('ok',false,'code','z02_own_canonical_object_unavailable');END IF;
  IF (v_object->>'reason' IN ('Z22','Z23')) IS NOT TRUE OR v_object->>'reason' IS DISTINCT FROM v_original_object->>'reason'
   OR NOT EXISTS(SELECT FROM public.ediel_business_references br WHERE br.company_id=p_company_id AND br.source_message_id=v_original.id AND br.message_family='PRODAT' AND br.message_code='Z01' AND br.reference_type='RFF_LI' AND br.reference_value=v_object->>'lineReference') THEN
   RETURN jsonb_build_object('ok',false,'code','z02_source_reference_or_subtype_mismatch');END IF;
  SELECT * INTO v_customer FROM public.customers WHERE id=p_customer_id AND company_id=p_company_id FOR SHARE;
  v_expected_identity:=coalesce(nullif(btrim(v_customer.org_number),''),nullif(btrim(v_customer.personal_number),''));
  v_expected_qualifier:=CASE WHEN nullif(btrim(v_customer.org_number),'') IS NOT NULL THEN 'SE1' WHEN nullif(btrim(v_customer.personal_number),'') IS NOT NULL THEN 'SE2' ELSE NULL END;
  IF v_expected_identity IS NULL OR v_object->>'customerId' IS DISTINCT FROM v_expected_identity OR v_object->>'customerQualifier' IS DISTINCT FROM v_expected_qualifier OR v_object->>'customerAgency' IS DISTINCT FROM '260'
   OR v_object->>'customerId' IS DISTINCT FROM v_original_object->>'customerId' OR v_object->>'customerQualifier' IS DISTINCT FROM v_original_object->>'customerQualifier'
   OR nullif(v_object->>'customerName','') IS NULL THEN RETURN jsonb_build_object('ok',false,'code','z02_verified_customer_identity_mismatch');END IF;
  SELECT * INTO v_snapshot FROM public.customer_operation_request_snapshots WHERE company_id=p_company_id AND operation_id=v_request.operation_id AND customer_id=p_customer_id AND customer_site_id=p_site_id
   AND request_kind='customer_data_request' AND request_reference=p_request_id::text AND superseded_at IS NULL FOR SHARE;
  v_current_address_hash:=coalesce(nullif(btrim(v_site.address_hash),''),lower(concat_ws('|',nullif(btrim(v_site.street),''),nullif(regexp_replace(coalesce(v_site.postal_code,''),'[^0-9]','','g'),''),nullif(btrim(v_site.city),''))));
  IF NOT FOUND OR v_snapshot.site_address_hash IS DISTINCT FROM v_current_address_hash OR v_snapshot.grid_owner_id IS DISTINCT FROM v_site.grid_owner_id
   OR nullif(v_original_object->>'installationAddress','') IS NOT NULL AND btrim(v_original_object->>'installationAddress') IS DISTINCT FROM btrim(v_site.street) THEN
   RETURN jsonb_build_object('ok',false,'code','z02_original_site_snapshot_changed');END IF;
  IF EXISTS(SELECT FROM gridex_received_sources.z02_core_applications WHERE source_message_id=p_message_id AND object_id=v_object->>'objectId' AND identity_agency=v_object->>'identityAgency') THEN
   RETURN jsonb_build_object('ok',false,'code','z02_object_already_applied_to_other_request');END IF;
  v_meter_external:=v_object->>'objectId';v_facility_id:=v_meter_external;v_grid_area:=v_object->>'gridArea';
  IF nullif(v_grid_area,'') IS NULL THEN RETURN jsonb_build_object('ok',false,'code','z02_source_grid_area_missing');END IF;
  -- The sealed originating Z01 owns the requested grid, even when another
  -- known area shares its price area. Missing original grid stays discovery.
  IF nullif(btrim(v_original_object->>'gridArea'),'') IS NOT NULL
     AND upper(btrim(v_original_object->>'gridArea')) IS DISTINCT FROM upper(btrim(v_grid_area)) THEN
    RETURN jsonb_build_object('ok',false,'code','z02_original_grid_area_conflict',
      'gridAreaCode',v_grid_area,'originalGridAreaCode',v_original_object->>'gridArea');
  END IF;

  select count(distinct upper(pga.price_area))::integer,
         min(upper(pga.price_area))
    into v_price_area_count, v_price_area
  from public.platform_grid_areas pga
  where pga.is_active = true
    and upper(pga.grid_area_code) = upper(v_grid_area)
    and upper(coalesce(pga.price_area, '')) in ('SE1','SE2','SE3','SE4')
    and (pga.valid_from is null or pga.valid_from <= (v_source.source_received_at AT TIME ZONE 'Etc/GMT-1')::date)
    and (pga.valid_to is null or pga.valid_to >= (v_source.source_received_at AT TIME ZONE 'Etc/GMT-1')::date);

  if v_meter_external is null then
    return jsonb_build_object('ok', false, 'code', 'z02_metering_point_missing');
  end if;
  if v_price_area_count <> 1 or v_price_area not in ('SE1','SE2','SE3','SE4') then
    return jsonb_build_object('ok', false, 'code', 'z02_grid_area_price_area_unresolved', 'gridAreaCode', v_grid_area);
  end if;
  if nullif(btrim(v_site.price_area_code), '') is not null and upper(v_site.price_area_code) <> v_price_area then
    return jsonb_build_object('ok', false, 'code', 'z02_existing_price_area_conflict', 'existingPriceArea', upper(v_site.price_area_code), 'canonicalPriceArea', v_price_area);
  end if;
  if v_site.facility_id is not null and btrim(v_site.facility_id) <> v_facility_id then
    return jsonb_build_object('ok', false, 'code', 'facility_identifier_conflict');
  end if;

  if v_facility_id is not null then
    perform gridex_private.prepare_site_facility_v1(p_company_id, p_customer_id, p_site_id, v_facility_id);
  end if;

  if v_facility_id is not null and exists (
    select 1
    from public.customer_sites s
    where s.company_id = p_company_id
      and s.id <> p_site_id
      and s.is_active = true
      and (
        s.normalized_facility_id = v_facility_id
        or s.facility_id = v_facility_id
      )
  ) then
    return jsonb_build_object('ok', false, 'code', 'cross_site_identifier_conflict');
  end if;

  select * into v_conflict
  from public.metering_points m
  where m.company_id = p_company_id
    and coalesce(m.customer_site_id, m.site_id) <> p_site_id
    and m.status in ('draft','pending_validation','active')
    and (
      m.metering_point_id = v_meter_external
      or m.meter_point_id = v_meter_external
      or m.ediel_reference = v_meter_external
      or m.ediel_metering_point_id = v_meter_external
    )
  limit 1;

  if found then
    return jsonb_build_object(
      'ok', false,
      'code', 'duplicate_metering_point',
      'conflictingSiteId', coalesce(v_conflict.customer_site_id, v_conflict.site_id),
      'conflictingMeteringPointId', v_conflict.id
    );
  end if;

  -- Resolve the actual selected point before any writes. Core 209/260 facts
  -- cannot invent energy direction, reading frequency or settlement relevance
  -- for a new point; those belong to a separately sourced masterdata operation.
  SELECT * INTO v_meter FROM public.metering_points m
   WHERE m.company_id=p_company_id AND m.customer_id=p_customer_id
    AND coalesce(m.customer_site_id,m.site_id)=p_site_id
    AND (p_request_id IS NOT NULL AND m.id=v_request.metering_point_id
     OR v_request.metering_point_id IS NULL AND (m.metering_point_id=v_meter_external OR m.meter_point_id=v_meter_external OR m.ediel_reference=v_meter_external OR m.ediel_metering_point_id=v_meter_external))
   ORDER BY m.id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','z02_source_qualified_point_creation_required'); END IF;
  SELECT count(*) INTO v_match_count FROM public.metering_points m
   WHERE m.company_id=p_company_id AND m.customer_id=p_customer_id AND coalesce(m.customer_site_id,m.site_id)=p_site_id
    AND (m.id=v_request.metering_point_id OR v_request.metering_point_id IS NULL AND (m.metering_point_id=v_meter_external OR m.meter_point_id=v_meter_external OR m.ediel_reference=v_meter_external OR m.ediel_metering_point_id=v_meter_external));
  IF v_match_count<>1 THEN RETURN jsonb_build_object('ok',false,'code','z02_selected_point_ambiguous'); END IF;

  update public.customer_sites
  set facility_id = coalesce(v_facility_id, facility_id),
      grid_area_code = coalesce(v_grid_area, grid_area_code),
      price_area_code = coalesce(v_price_area, price_area_code),
      bidding_zone_code = coalesce(v_price_area, bidding_zone_code),
      facility_data_status = 'verified',
      facility_data_verified_at = v_now,
      resolution_status = 'facility_verified',
      data_quality_status = 'verified',
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'facility_provenance', jsonb_build_object(
          'sourceType', 'ediel_inbound',
          'sourceMessageId', p_message_id,
          'sourcePartyId', coalesce(v_message.grid_owner_id, v_request.grid_owner_id),
          'receivedAt', v_now,
          'verificationLevel', 'market_verified',
          'verifiedAt', v_now,
          'customerInfoRequestId', p_request_id,
          'operationId', p_operation_id
        )
      ),
      updated_at = v_now,
      updated_by = p_actor_user_id
  where id = p_site_id
    and company_id = p_company_id
    and customer_id = p_customer_id;

    update public.metering_points
    set site_id = p_site_id,
        customer_site_id = p_site_id,
        customer_id = p_customer_id,
        metering_point_id = v_meter_external,
        meter_point_id = v_meter_external,
        ediel_metering_point_id = coalesce(ediel_metering_point_id, v_meter_external),
        ediel_reference = coalesce(ediel_reference, v_meter_external),
        site_facility_id = coalesce(v_facility_id, site_facility_id),
        grid_owner_id = coalesce(v_request.grid_owner_id, v_message.grid_owner_id, grid_owner_id),
        grid_area_code = coalesce(v_grid_area, grid_area_code),
        price_area_code = coalesce(v_price_area, price_area_code),
        bidding_zone_code = coalesce(v_price_area, bidding_zone_code),
        status = 'active',
        data_quality_status = 'verified',
        verification_status = 'verified',
        facility_data_status = 'verified',
        facility_data_verified_at = v_now,
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
          'z02_market_verified', true,
          'z02_message_id', p_message_id,
          'customer_info_request_id', p_request_id,
          'operation_id', p_operation_id,
          'verified_at', v_now
        ),
        updated_at = v_now,
        updated_by = p_actor_user_id
    where id = v_meter.id
    returning * into v_meter;

  update public.customer_info_requests
  set status = 'ready_for_switch',
      metering_point_id = v_meter.id,
      response_ediel_message_id = p_message_id,
      received_at = coalesce(received_at, v_now),
      blocker_code = null,
      blocker_reason = null,
      blocker_details = '{}'::jsonb,
      route_resolution_status = 'z02_market_verified',
      next_required_action = 'Kör canonical supplier-switch readiness och nästa steg.',
      verified_payload = coalesce(verified_payload, '{}'::jsonb) || jsonb_build_object(
        'z02', jsonb_build_object(
          'message_id', p_message_id,
          'metering_point_id', v_meter_external,
          'facility_id', v_facility_id,
          'grid_area_code', v_grid_area,
          'price_area_code', v_price_area,
          'verification_level', 'market_verified',
          'verified_at', v_now,
          'atomic_core_apply', true
        )
      ),
      updated_at = v_now,
      updated_by = p_actor_user_id
  where id = p_request_id
    and company_id = p_company_id
    and customer_id = p_customer_id
    and site_id = p_site_id;

  if v_request.grid_owner_data_request_id is not null then
    update public.grid_owner_data_requests
    set status = 'received',
        response_payload = coalesce(response_payload, '{}'::jsonb) || jsonb_build_object(
          'z02_message_id', p_message_id,
          'metering_point_id', v_meter_external,
          'facility_id', v_facility_id,
          'grid_area_code', v_grid_area,
          'price_area_code', v_price_area,
          'atomic_core_apply', true,
          'received_at', v_now
        ),
        updated_at = v_now,
        updated_by = p_actor_user_id
    where id = v_request.grid_owner_data_request_id
      and company_id = p_company_id;
  end if;

  update public.ediel_messages
  set related_message_id = v_original.id,
      customer_id = p_customer_id,
      site_id = p_site_id,
      metering_point_id = v_meter.id,
      grid_owner_id = coalesce(grid_owner_id, v_request.grid_owner_id),
      operation_id = coalesce(operation_id, p_operation_id),
      parsed_payload = coalesce(parsed_payload, '{}'::jsonb) || jsonb_build_object(
        'canonicalCorrelation', jsonb_build_object(
          'status', 'exact',
          'customer_info_request_id', p_request_id,
          'customer_id', p_customer_id,
          'site_id', p_site_id,
          'metering_point_record_id', v_meter.id,
          'operation_id', p_operation_id,
          'atomic_core_apply', true,
          'applied_at', v_now
        )
      ),
      updated_at = v_now
  where id = p_message_id
    and company_id = p_company_id;

  v_result := jsonb_build_object(
    'ok', true,
    'requestId', p_request_id,
    'messageId', p_message_id,
    'customerId', p_customer_id,
    'customerSiteId', p_site_id,
    'meteringPointRecordId', v_meter.id,
    'meteringPointExternalId', v_meter_external,
    'facilityId', v_facility_id,
    'gridAreaCode', v_grid_area,
    'priceAreaCode', v_price_area,
    'atomicCoreApply', true
  );
  INSERT INTO gridex_received_sources.z02_core_applications(source_message_id,company_id,environment,source_payload_hash,canonical_assessment_id,originating_z01_message_id,originating_transport_attempt_id,request_id,customer_id,site_id,object_id,identity_agency,metering_point_id,result)
  VALUES(p_message_id,p_company_id,v_source.environment,v_source.payload_hash,v_assessment.id,v_original.id,v_dispatch.id,p_request_id,p_customer_id,p_site_id,v_object->>'objectId',v_object->>'identityAgency',v_meter.id,v_result);
  RETURN v_result;
end;
$function$;
