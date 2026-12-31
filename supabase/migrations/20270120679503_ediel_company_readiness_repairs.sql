-- Rättar sex fel i bolagets förberedelser. Behörigheterna på funktionerna är oförändrade.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Ett eget Ediel-id för en annan aktör i bolaget stoppar inte leveransstarten. Bara den juridiska aktörens id räknas.
CREATE OR REPLACE FUNCTION public.activate_customer_supply_v1(p_company_id uuid, p_supplier_switch_request_id uuid, p_source_message_id uuid, p_actual_start_date date DEFAULT NULL::date, p_actor_user_id uuid DEFAULT NULL::uuid, p_idempotency_key text DEFAULT NULL::text) RETURNS TABLE(supplier_switch_request_id uuid, supply_period_id uuid, contract_id uuid, customer_application_id uuid, workflow_id uuid, domain_event_id uuid, notification_job_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE proof gridex_received_sources.normal_switch_confirmations%rowtype;prior gridex_received_sources.normal_supply_activations%rowtype;
 p public.customer_supply_periods%rowtype;s public.supplier_switch_requests%rowtype;m public.ediel_messages%rowtype;origin public.ediel_messages%rowtype;c public.customer_contracts%rowtype;result jsonb;
BEGIN
 PERFORM gridex_bilateral_prodat.lock_supply_v1();
 PERFORM u.id FROM public.user_profiles u WHERE u.id=p_actor_user_id FOR SHARE;
 PERFORM cm.user_id FROM public.company_memberships cm WHERE cm.company_id=p_company_id AND cm.user_id=p_actor_user_id FOR SHARE;
 IF p_actor_user_id IS NULL OR NOT EXISTS(SELECT FROM public.user_profiles u WHERE u.id=p_actor_user_id AND u.user_status='active') OR NOT EXISTS(SELECT FROM public.company_memberships cm WHERE cm.company_id=p_company_id AND cm.user_id=p_actor_user_id AND cm.status='active' AND cm.is_active AND cm.accepted_at IS NOT NULL) OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write') IS NOT TRUE THEN RAISE EXCEPTION 'normal_supply_activation_actor_forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO proof FROM gridex_received_sources.normal_switch_confirmations WHERE company_id=p_company_id AND switch_id=p_supplier_switch_request_id AND source_message_id=p_source_message_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'normal_supply_activation_immutable_confirmation_required';END IF;
 IF gridex_bilateral_prodat.recorded_supply_current_v1(p_company_id,proof.source_message_id) IS NOT TRUE THEN RAISE EXCEPTION 'bilateral_supply_activation_recorded_profile_required';END IF;
 PERFORM z.id FROM public.ediel_messages z WHERE z.company_id=p_company_id AND z.id=ANY(ARRAY[proof.source_message_id,proof.original_message_id]) ORDER BY z.id FOR UPDATE;
 SELECT * INTO m FROM public.ediel_messages WHERE id=proof.source_message_id AND company_id=p_company_id;
 IF NOT EXISTS(SELECT FROM gridex_received_sources.supply_source_transitions tr WHERE tr.source_message_id=m.id AND tr.company_id=p_company_id AND tr.payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') AND proof.switch_id=ANY(tr.qualified_switch_ids)) THEN RAISE EXCEPTION 'normal_supply_activation_source_changed';END IF;
 SELECT * INTO prior FROM gridex_received_sources.normal_supply_activations WHERE period_id=proof.period_id;
 IF FOUND THEN
  -- Established own activation is returned before today's profile, contract,
  -- deadline or rule decisions. It cannot authorize a second market effect.
  RETURN QUERY SELECT (prior.result->>'supplier_switch_request_id')::uuid,(prior.result->>'supply_period_id')::uuid,(prior.result->>'contract_id')::uuid,(prior.result->>'customer_application_id')::uuid,(prior.result->>'workflow_id')::uuid,(prior.result->>'domain_event_id')::uuid,(prior.result->>'notification_job_id')::uuid;RETURN;
 END IF;
 PERFORM public.ediel_require_contract_records_available_v1(p_company_id,proof.contract_id);PERFORM public.ediel_require_source_bytes_available_v1(p_company_id,proof.source_message_id);PERFORM public.ediel_require_source_bytes_available_v1(p_company_id,proof.original_message_id);PERFORM gridex_ediel_inbound_context.require_v1(p_company_id,m.id);
 PERFORM gridex_ediel_source_rules.require_v1(p_company_id,m.id);
 IF proof.market_start_at>now() THEN RAISE EXCEPTION 'normal_supply_activation_not_due';END IF;
 SELECT * INTO origin FROM public.ediel_messages WHERE id=proof.original_message_id AND company_id=p_company_id AND environment=m.environment;
 SELECT * INTO s FROM public.supplier_switch_requests WHERE id=proof.switch_id AND company_id=p_company_id FOR UPDATE;
 SELECT * INTO p FROM public.customer_supply_periods WHERE id=proof.period_id AND company_id=p_company_id FOR UPDATE;
 SELECT * INTO c FROM public.customer_contracts WHERE id=proof.contract_id AND company_id=p_company_id FOR SHARE;
 PERFORM profile.id FROM public.tenant_ediel_profiles profile WHERE profile.company_id=p_company_id AND profile.environment=m.environment ORDER BY profile.id FOR SHARE;
 PERFORM role.id FROM public.tenant_actor_roles role WHERE role.company_id=p_company_id AND role.environment=m.environment ORDER BY role.id FOR SHARE;
 PERFORM identifier.id FROM public.tenant_actor_identifiers identifier WHERE identifier.company_id=p_company_id AND identifier.environment=m.environment ORDER BY identifier.id FOR SHARE;
 IF NOT EXISTS(SELECT FROM public.tenant_ediel_profiles profile WHERE profile.company_id=p_company_id AND profile.environment=m.environment AND profile.market='electricity' AND profile.is_enabled AND profile.valid_from<=now() AND (profile.valid_to IS NULL OR now()<profile.valid_to))
  OR NOT EXISTS(SELECT FROM public.tenant_actor_roles role WHERE role.company_id=p_company_id AND role.environment=m.environment AND role.actor_id::text=proof.legal_context->>'legalActorId' AND role.role_code='electricity_supplier' AND role.valid_from<=now() AND (role.valid_to IS NULL OR now()<role.valid_to))
  OR (SELECT count(DISTINCT (identifier.actor_id,identifier.identifier_value)) FROM public.tenant_actor_identifiers identifier WHERE identifier.company_id=p_company_id AND identifier.environment=m.environment AND identifier.actor_id::text=proof.legal_context->>'legalActorId' AND identifier.identifier_type='EdielId' AND identifier.valid_from<=now() AND (identifier.valid_to IS NULL OR now()<identifier.valid_to))<>1
  OR NOT EXISTS(SELECT FROM public.tenant_actor_identifiers identifier WHERE identifier.company_id=p_company_id AND identifier.environment=m.environment AND identifier.actor_id::text=proof.legal_context->>'legalActorId' AND identifier.identifier_type='EdielId' AND identifier.identifier_value=proof.legal_context->>'legalEdielId' AND identifier.valid_from<=now() AND (identifier.valid_to IS NULL OR now()<identifier.valid_to)) THEN RAISE EXCEPTION 'normal_supply_activation_current_legal_actor_required';END IF;
 IF origin.direction IS DISTINCT FROM 'outbound' OR gridex_received_sources.sent_source_is_current_v1(origin) IS NOT TRUE OR origin.immutable_rendered_at IS NULL OR origin.immutable_payload_hash IS DISTINCT FROM proof.original_payload_hash OR origin.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(origin.raw_payload,'UTF8')),'hex')
  OR p.status IS DISTINCT FROM 'confirmed_by_grid_owner' OR p.market_state_version IS DISTINCT FROM (proof.confirmed_period->>'market_state_version')::bigint OR p.market_start_at IS DISTINCT FROM proof.market_start_at
  OR p.source_message_id IS DISTINCT FROM proof.source_message_id OR p.source_switch_request_id IS DISTINCT FROM proof.switch_id OR p.customer_id IS DISTINCT FROM (proof.confirmed_period->>'customer_id')::uuid OR p.metering_point_id IS DISTINCT FROM (proof.confirmed_period->>'metering_point_id')::uuid OR p.market_end_at IS NOT NULL OR p.metadata IS DISTINCT FROM proof.confirmed_period->'metadata'
  OR s.status IS DISTINCT FROM 'accepted' OR s.inbound_z04_message_id IS DISTINCT FROM proof.source_message_id OR s.outbound_z03_message_id IS DISTINCT FROM proof.original_message_id OR s.lifecycle_blocked OR s.customer_id IS DISTINCT FROM p.customer_id OR s.metering_point_id IS DISTINCT FROM p.metering_point_id
  OR s.contract_id IS DISTINCT FROM (proof.confirmed_switch->>'contract_id')::uuid OR s.customer_contract_id IS DISTINCT FROM (proof.confirmed_switch->>'customer_contract_id')::uuid OR s.site_id IS DISTINCT FROM (proof.confirmed_switch->>'site_id')::uuid OR s.customer_site_id IS DISTINCT FROM (proof.confirmed_switch->>'customer_site_id')::uuid
  OR p.contract_id IS DISTINCT FROM (proof.confirmed_period->>'contract_id')::uuid OR p.customer_contract_id IS DISTINCT FROM (proof.confirmed_period->>'customer_contract_id')::uuid
  OR c.id IS NULL OR c.customer_id IS DISTINCT FROM p.customer_id OR c.metering_point_id IS DISTINCT FROM p.metering_point_id OR (c.status IN('signed','active')) IS NOT TRUE OR gridex_received_sources.production_contract_hash_v1(c) IS DISTINCT FROM proof.protected_contract_hash
  OR (p_actual_start_date IS NOT NULL AND p_actual_start_date IS DISTINCT FROM p.start_date) THEN RAISE EXCEPTION 'normal_supply_activation_current_confirmation_changed';END IF;
 SELECT to_jsonb(effect) INTO result FROM gridex_received_sources.activate_supply_before_source_guard_v1(p_company_id,proof.switch_id,proof.source_message_id,p.start_date,p_actor_user_id,'ediel-normal-activation:'||proof.period_id) effect;
 IF result->>'supply_period_id' IS DISTINCT FROM proof.period_id::text THEN RAISE EXCEPTION 'normal_supply_activation_period_replaced';END IF;
 INSERT INTO gridex_received_sources.normal_supply_activations(period_id,company_id,source_message_id,actor_user_id,previous_period,resulting_period,result)
 SELECT proof.period_id,p_company_id,proof.source_message_id,p_actor_user_id,to_jsonb(p),to_jsonb(current),result FROM public.customer_supply_periods current WHERE current.id=proof.period_id AND current.company_id=p_company_id;
 RETURN QUERY SELECT (result->>'supplier_switch_request_id')::uuid,(result->>'supply_period_id')::uuid,(result->>'contract_id')::uuid,(result->>'customer_application_id')::uuid,(result->>'workflow_id')::uuid,(result->>'domain_event_id')::uuid,(result->>'notification_job_id')::uuid;
END $$;

-- Ett certifikat som underkänts förblir underkänt tills en ny teknisk kontroll har godkänt det.
CREATE OR REPLACE FUNCTION public.gridex_refresh_actor_certificate_statuses(p_run_type text DEFAULT 'certificate_refresh'::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_run_id uuid;
  v_checked int := 0;
  v_missing int := 0;
begin
  insert into public.platform_actor_readiness_runs(run_type, status, metadata)
  values (coalesce(p_run_type, 'certificate_refresh'), 'running', jsonb_build_object('source', 'gridex_refresh_actor_certificate_statuses'))
  returning id into v_run_id;

  update public.platform_actor_certificates c
  set status = case
      when c.status in ('missing','invalid','mismatch') then c.status
      when c.valid_to is not null and c.valid_to < now() then 'expired'
      when c.valid_to is not null and c.valid_to <= now() + interval '45 days' then 'expires_soon'
      when c.fingerprint_sha256 is not null and (c.valid_to is null or c.valid_to >= now()) then 'valid'
      else coalesce(nullif(c.status, ''), 'unknown')
    end,
    last_checked_at = coalesce(c.last_checked_at, now()),
    next_check_at = case
      when c.valid_to is not null and c.valid_to <= now() + interval '45 days' then now() + interval '7 days'
      else now() + interval '30 days'
    end,
    updated_at = now(),
    metadata = coalesce(c.metadata, '{}'::jsonb) || jsonb_build_object('status_refreshed_at', now(), 'status_refreshed_by', 'system')
  where c.next_check_at is null or c.next_check_at <= now() or c.last_checked_at is null;

  get diagnostics v_checked = row_count;

  insert into public.platform_actor_certificates(actor_id, ediel_id, environment, certificate_type, purpose, status, source, metadata, last_checked_at, next_check_at)
  select distinct v.actor_id, v.ediel_id, v.environment, 'unknown', 'encryption', 'missing', 'auto_readiness_missing_certificate',
         jsonb_build_object('reason', 'PRODAT production route requires receiver certificate before auto-send', 'created_by', 'gridex_refresh_actor_certificate_statuses'),
         now(), now() + interval '30 days'
  from public.platform_actor_send_readiness_v v
  where v.requires_certificate = true
    and v.certificate_id is null
    and not exists (
      select 1
      from public.platform_actor_certificates existing
      where existing.actor_id = v.actor_id
        and existing.environment = v.environment
        and existing.purpose = 'encryption'
        and existing.status in ('missing','unknown')
    );

  get diagnostics v_missing = row_count;

  update public.platform_actor_readiness_runs
  set status = 'completed', finished_at = now(), checked_certificate_count = v_checked + v_missing,
      metadata = metadata || jsonb_build_object('certificates_refreshed', v_checked, 'missing_certificate_placeholders_created', v_missing)
  where id = v_run_id;

  return jsonb_build_object('ok', true, 'run_id', v_run_id, 'certificates_refreshed', v_checked, 'missing_certificate_placeholders_created', v_missing);
exception when others then
  if v_run_id is not null then
    update public.platform_actor_readiness_runs
    set status = 'failed', finished_at = now(), failed_count = 1, metadata = metadata || jsonb_build_object('error', sqlerrm)
    where id = v_run_id;
  end if;
  raise;
end;
$$;

-- Klara och stoppade räknas var för sig, och det som väntar räknas efter körningen.
CREATE OR REPLACE FUNCTION public.gridex_process_ready_supplier_switch_activations(p_actor_user_id uuid, p_limit integer DEFAULT 50) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_market_date date := (now() at time zone 'Europe/Stockholm')::date;
  v_next_market_start timestamptz := ((v_market_date + 1)::timestamp at time zone 'Europe/Stockholm');
  v_row record;
  v_activation jsonb;
  v_status text;
  v_error text;
  v_activated integer := 0;
  v_already_completed integer := 0;
  v_waiting integer := 0;
  v_blocked integer := 0;
  v_failed integer := 0;
  v_scanned integer := 0;
  v_held integer := 0;
  v_oldest_due date;
  v_failures jsonb := '[]'::jsonb;
  v_activated_customers jsonb := '[]'::jsonb;
begin
  if p_actor_user_id is null then
    raise exception 'supplier_switch_activation_actor_required';
  end if;

  for v_row in
    with due as (
      select
        r.id,
        r.company_id,
        r.customer_id,
        coalesce(r.confirmed_start_date, r.requested_start_date) as due_date,
        r.created_at,
        md5(to_jsonb(r)::text) as fingerprint
      from public.supplier_switch_requests r
      where r.status = 'accepted'
        and r.company_id is not null
        and r.inbound_z04_message_id is not null
        and coalesce(r.confirmed_start_date, r.requested_start_date) is not null
        and coalesce(r.confirmed_start_date, r.requested_start_date) <= v_market_date
    ), runnable as (
      select due.*,
             row_number() over (partition by due.company_id order by due.due_date, due.created_at, due.id) as company_rank
      from due
      where not exists (
        select from gridex_switch_activation_sweep.holds h
        where h.request_id = due.id and h.held_until > now() and h.request_fingerprint = due.fingerprint
      )
    )
    select runnable.id, runnable.company_id, runnable.customer_id, runnable.fingerprint
    from runnable
    order by runnable.company_rank, runnable.due_date, runnable.created_at, runnable.id
    limit v_limit
  loop
    v_scanned := v_scanned + 1;
    v_status := null;
    v_error := null;

    begin
      v_activation := public.gridex_finalize_supplier_switch_activation(
        v_row.company_id,
        v_row.id,
        p_actor_user_id
      );
      v_status := coalesce(v_activation->>'status', 'unknown');
    exception when others then
      v_status := 'exception';
      v_error := sqlerrm;
    end;

    if v_status = 'activated' then
      v_activated := v_activated + 1;
      if not (v_activated_customers @> jsonb_build_array(v_row.customer_id::text)) then
        v_activated_customers := v_activated_customers || jsonb_build_array(v_row.customer_id::text);
      end if;
      delete from gridex_switch_activation_sweep.holds where request_id = v_row.id;
    elsif v_status = 'already_completed' then
      v_already_completed := v_already_completed + 1;
      delete from gridex_switch_activation_sweep.holds where request_id = v_row.id;
    elsif v_status = 'waiting' then
      v_waiting := v_waiting + 1;
      perform gridex_switch_activation_sweep.hold_v1(v_row.id, v_row.company_id, 'retry',
        coalesce(v_activation->>'reason_code', 'supplier_switch_activation_waiting'), v_row.fingerprint, v_next_market_start);
    elsif v_status = 'blocked' then
      v_blocked := v_blocked + 1;
      v_failures := v_failures || jsonb_build_array(jsonb_build_object(
        'requestId', v_row.id,
        'companyId', v_row.company_id,
        'code', coalesce(v_activation->>'reason_code', 'supplier_switch_activation_blocked')
      ));
      perform gridex_switch_activation_sweep.hold_v1(v_row.id, v_row.company_id, 'review',
        coalesce(v_activation->>'reason_code', 'supplier_switch_activation_blocked'), v_row.fingerprint, now() + interval '24 hours');
    elsif v_status = 'exception' then
      v_failed := v_failed + 1;
      v_failures := v_failures || jsonb_build_array(jsonb_build_object(
        'requestId', v_row.id,
        'companyId', v_row.company_id,
        'code', 'supplier_switch_activation_failed',
        'message', v_error
      ));
      perform gridex_switch_activation_sweep.hold_v1(v_row.id, v_row.company_id, 'retry',
        'supplier_switch_activation_failed', v_row.fingerprint, now() + interval '15 minutes');
    else
      v_failed := v_failed + 1;
      v_failures := v_failures || jsonb_build_array(jsonb_build_object(
        'requestId', v_row.id,
        'companyId', v_row.company_id,
        'code', coalesce(v_activation->>'reason_code', 'supplier_switch_activation_unexpected_result'),
        'status', v_status
      ));
      perform gridex_switch_activation_sweep.hold_v1(v_row.id, v_row.company_id, 'review',
        coalesce(v_activation->>'reason_code', 'supplier_switch_activation_unexpected_result'), v_row.fingerprint, now() + interval '24 hours');
    end if;
  end loop;

  select count(*) filter (where h.request_id is not null), min(d.due_date)
    into v_held, v_oldest_due
  from (
    select r.id, coalesce(r.confirmed_start_date, r.requested_start_date) as due_date,
           md5(to_jsonb(r)::text) as fingerprint
    from public.supplier_switch_requests r
    where r.status = 'accepted'
      and r.company_id is not null
      and r.inbound_z04_message_id is not null
      and coalesce(r.confirmed_start_date, r.requested_start_date) is not null
      and coalesce(r.confirmed_start_date, r.requested_start_date) <= v_market_date
  ) d
  left join gridex_switch_activation_sweep.holds h
    on h.request_id = d.id and h.held_until > now() and h.request_fingerprint = d.fingerprint;

  return jsonb_build_object(
    'marketDate', v_market_date,
    'scanned', v_scanned,
    'ready', v_activated + v_already_completed,
    'activated', v_activated,
    'alreadyCompleted', v_already_completed,
    'waiting', v_waiting,
    'blocked', v_blocked,
    'failed', v_failed,
    'failures', v_failures,
    'activatedCustomerIds', v_activated_customers,
    'held', v_held,
    'oldestDueDate', v_oldest_due
  );
end;
$$;

-- En profil eller rutt som inte gäller i dag räknas inte som redo.
CREATE OR REPLACE FUNCTION public.canonical_company_readiness(p_company_id uuid, p_configuration_snapshot_id uuid DEFAULT NULL::uuid, p_readiness_check_id uuid DEFAULT NULL::uuid, p_dry_run_id uuid DEFAULT NULL::uuid, p_target_state text DEFAULT 'prepared'::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_company_status text;
  v_snapshot_id uuid;
  v_snapshot_hash text;
  v_latest_snapshot_id uuid;
  v_active_profile_count bigint;
  v_active_route_count bigint;
  v_check public.ediel_production_readiness_checks%rowtype;
  v_dry_run public.ediel_go_live_events%rowtype;
  v_blockers jsonb := '[]'::jsonb;
  v_today date := (now() at time zone 'Europe/Stockholm')::date;
  v_profile_roles text[] := array['supplier', 'electricity_supplier'];
begin
  if (select bool_and(t.actor_role = 'esco') from gridex_ediel_readiness.approved_actor_tests_v1(p_company_id) t) then
    v_profile_roles := array['esco', 'energy_service_company'];
  end if;
  select status into v_company_status from public.companies where id = p_company_id;
  if not found then
    return jsonb_build_object('ready', false, 'company_id', p_company_id,
      'target_state', p_target_state, 'blockers', jsonb_build_array('tenant_not_found'));
  end if;

  if v_company_status <> 'active' then
    v_blockers := v_blockers || jsonb_build_array('tenant_not_active');
  end if;

  select id, configuration_hash into v_latest_snapshot_id, v_snapshot_hash
  from public.ediel_configuration_snapshots
  where company_id = p_company_id and payload ? 'active_rule_packs'
  order by snapshot_version desc
  limit 1;
  v_snapshot_id := coalesce(p_configuration_snapshot_id, v_latest_snapshot_id);
  if v_snapshot_id is null then
    v_blockers := v_blockers || jsonb_build_array('configuration_snapshot_missing');
  elsif v_snapshot_id is distinct from v_latest_snapshot_id then
    v_blockers := v_blockers || jsonb_build_array('configuration_snapshot_stale');
  end if;

  select count(*) into v_active_profile_count
  from public.ediel_actor_settings
  where company_id = p_company_id and environment = 'production' and is_active = true
    and (valid_from is null or valid_from <= v_today) and (valid_to is null or valid_to >= v_today)
    and lower(coalesce(role, actor_role)) = any(v_profile_roles);
  if v_active_profile_count <> 1 then
    v_blockers := v_blockers || jsonb_build_array('production_profile_identity_ambiguous');
  elsif not exists (
    select 1 from public.canonical_ediel_profile_identities i
    join public.ediel_actor_settings a on a.id = i.profile_id
    where i.company_id = p_company_id and i.environment = 'production'
      and i.actor_role = any(v_profile_roles)
      and a.company_id = i.company_id and a.environment = i.environment
      and lower(coalesce(a.role, a.actor_role)) = i.actor_role
      and a.is_active = true
      and (a.valid_from is null or a.valid_from <= v_today) and (a.valid_to is null or a.valid_to >= v_today)
  ) then
    v_blockers := v_blockers || jsonb_build_array('production_profile_identity_missing');
  end if;

  select count(*) into v_active_route_count
  from public.ediel_route_profiles
  where company_id = p_company_id and environment = 'production'
    and coalesce(is_active, false) and coalesce(is_enabled, false)
    and (valid_from is null or valid_from <= now()) and (valid_to is null or valid_to > now());
  if v_active_route_count = 0 then
    v_blockers := v_blockers || jsonb_build_array('production_route_missing');
  end if;

  if p_readiness_check_id is null then
    v_blockers := v_blockers || jsonb_build_array('readiness_check_missing');
  else
    select * into v_check from public.ediel_production_readiness_checks
    where id = p_readiness_check_id and company_id = p_company_id;
    if not found
       or v_check.status not in ('ready', 'warning', 'live')
       or jsonb_array_length(coalesce(v_check.blocking_issues, '[]'::jsonb)) > 0
       or coalesce(v_check.is_stale, false)
       or v_check.configuration_snapshot_id is distinct from v_snapshot_id then
      v_blockers := v_blockers || jsonb_build_array('readiness_check_invalid_or_stale');
    end if;
  end if;

  if p_target_state = 'live' then
    if p_dry_run_id is null then
      v_blockers := v_blockers || jsonb_build_array('production_dry_run_missing');
    else
      select * into v_dry_run from public.ediel_go_live_events
      where id = p_dry_run_id and company_id = p_company_id
        and event_type = 'production_dry_run';
      if not found
         or v_dry_run.to_status not in ('allowed', 'warning')
         or coalesce(v_dry_run.is_stale, false)
         or v_dry_run.configuration_snapshot_id is distinct from v_snapshot_id
         or coalesce(v_dry_run.expires_at, v_dry_run.created_at + interval '24 hours') <= now() then
        v_blockers := v_blockers || jsonb_build_array('production_dry_run_invalid_or_stale');
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'ready', jsonb_array_length(v_blockers) = 0,
    'company_id', p_company_id,
    'company_status', v_company_status,
    'target_state', p_target_state,
    'configuration_snapshot_id', v_snapshot_id,
    'configuration_hash', v_snapshot_hash,
    'readiness_check_id', p_readiness_check_id,
    'dry_run_id', p_dry_run_id,
    'active_production_profiles', v_active_profile_count,
    'active_production_routes', v_active_route_count,
    'blockers', v_blockers
  );
end;
$$;

-- När en aktörsprofil slås på igen får den ett nytt id. Rutterna som hörde till den avstängda profilen följer med i samma steg.
CREATE OR REPLACE FUNCTION public.canonical_save_ediel_actor_profile(p_command jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_company_id uuid := nullif(p_command->>'company_id', '')::uuid;
  v_actor_user_id uuid := nullif(p_command->>'actor_user_id', '')::uuid;
  v_idempotency_key text := p_command->>'idempotency_key';
  v_company public.companies%rowtype;
  v_actor_role text;
  v_environment text;
  v_profile public.ediel_actor_settings%rowtype;
  v_profile_count bigint;
  v_requested_profile_id uuid;
  v_defaults jsonb;
  v_command jsonb;
  v_hash text;
  v_existing public.canonical_command_results%rowtype;
  v_latest_snapshot public.ediel_configuration_snapshots%rowtype;
  v_result jsonb;
  v_rebound bigint;
  v_routes_rebound boolean := false;
begin
  if not public.canonical_actor_is_authorized(v_company_id, v_actor_user_id, 'ediel.profile.write', false) then
    raise exception 'actor_not_authorized_for_ediel_profile';
  end if;
  if nullif(btrim(v_idempotency_key), '') is null then raise exception 'idempotency_key_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_company_id::text || ':ediel.actor_profile.save:' || v_idempotency_key, 0));
  select * into v_company from public.companies where id = v_company_id for update;
  if not found then raise exception 'tenant_not_found'; end if;

  v_actor_role := lower(nullif(btrim(p_command->>'actor_role'), ''));
  if v_actor_role is null or v_actor_role not in (
    'supplier', 'electricity_supplier', 'grid_owner', 'energy_service_company',
    'balance_responsible_party', 'brp', 'system_supplier',
    'metering_point_operator', 'metering_data_responsible'
  ) then
    raise exception 'unsupported_actor_role:%', coalesce(v_actor_role, 'null');
  end if;

  -- Historical command replay precedes current defaults/identity binding.
  -- This immutable receipt supplies no current profile or LIVE authority.
  select * into v_existing from public.canonical_command_results
  where company_id = v_company_id and command_type = 'ediel.actor_profile.save'
    and idempotency_key = v_idempotency_key;
  if found then
    if v_existing.actor_user_id is distinct from v_actor_user_id then raise exception 'idempotency_actor_mismatch'; end if;
    v_hash := public.canonical_json_sha256((v_existing.request_payload || p_command) - 'actor_user_id');
    if v_existing.request_payload is null or v_existing.request_hash is distinct from v_hash then
      raise exception 'idempotency_key_payload_mismatch';
    end if;
    return v_existing.result_payload;
  end if;

  v_defaults := jsonb_build_object(
    'company_id', v_company_id, 'company_name', v_company.name,
    'organization_number', v_company.org_number,
    'actor_role', v_actor_role,
    'ediel_id', v_company.ediel_id,
    'test_ediel_id', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.test_ediel_id end,
    'production_ediel_id', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.production_ediel_id end,
    'test_sender_sub_address', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.test_sender_sub_address end,
    'production_sender_sub_address', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.production_sender_sub_address end,
    'test_mailbox', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.test_mailbox end,
    'production_mailbox', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.production_mailbox end,
    'test_application_reference', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.test_application_reference end,
    'production_application_reference', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.production_application_reference end,
    'test_counterparty_ediel_id', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.test_counterparty_ediel_id end,
    'production_counterparty_ediel_id', case when v_actor_role in ('supplier', 'electricity_supplier') then v_company.production_counterparty_ediel_id end,
    'brp_name', v_company.brp_name, 'brp_ediel_id', v_company.brp_ediel_id,
    'brp_status', v_company.brp_status, 'esett_status', v_company.esett_status,
    'technical_contact_name', v_company.technical_contact_name,
    'technical_contact_email', v_company.technical_contact_email,
    'support_email', v_company.support_email,
    'billing_contact_email', v_company.billing_contact_email
  );

  foreach v_environment in array array['test', 'production'] loop
    select count(*) into v_profile_count from public.ediel_actor_settings
    where company_id = v_company_id and environment = v_environment and is_active = true
      and lower(coalesce(role, actor_role)) = v_actor_role;
    if v_profile_count > 1 then
      raise exception 'active_ediel_profile_identity_ambiguous:%', v_environment;
    end if;
    select a.* into v_profile
    from public.canonical_ediel_profile_identities i
    join public.ediel_actor_settings a on a.id = i.profile_id
    where i.company_id = v_company_id and i.environment = v_environment
      and i.actor_role = v_actor_role
      and a.company_id = i.company_id and a.environment = i.environment
      and lower(coalesce(a.role, a.actor_role)) = i.actor_role
      and a.is_active = true;
    if not found and v_profile_count = 1 then
      select * into v_profile from public.ediel_actor_settings
      where company_id = v_company_id and environment = v_environment and is_active = true
        and lower(coalesce(role, actor_role)) = v_actor_role;
      insert into public.canonical_ediel_profile_identities(company_id, environment, actor_role, profile_id, bound_by)
      values(v_company_id, v_environment, v_actor_role, v_profile.id, v_actor_user_id)
      on conflict (company_id, environment, actor_role) do update
      set profile_id = excluded.profile_id, bound_at = now(), bound_by = excluded.bound_by;
    end if;
    if p_command ? (v_environment || '_profile_id') then
      v_requested_profile_id := nullif(p_command->>(v_environment || '_profile_id'), '')::uuid;
      if v_profile.id is distinct from v_requested_profile_id then
        raise exception 'canonical_profile_identity_mismatch:%', v_environment;
      end if;
    end if;
    if v_profile.id is not null then
      v_defaults := v_defaults || jsonb_build_object(
        v_environment || '_profile_id', v_profile.id,
        v_environment || '_ediel_id', coalesce(v_profile.actor_ediel_id, v_profile.ediel_id),
        v_environment || '_sender_sub_address', coalesce(v_profile.sender_sub_address, v_profile.sender_subaddress),
        v_environment || '_application_reference', coalesce(v_profile.application_reference, v_profile.default_application_reference),
        v_environment || '_mailbox', v_profile.mailbox,
        'actor_role', coalesce(v_defaults->>'actor_role', v_profile.actor_role, v_profile.role),
        'brp_name', coalesce(v_defaults->>'brp_name', v_profile.brp_name),
        'brp_ediel_id', coalesce(v_defaults->>'brp_ediel_id', v_profile.brp_ediel_id),
        'brp_status', coalesce(v_defaults->>'brp_status', v_profile.brp_status),
        'esett_status', coalesce(v_defaults->>'esett_status', v_profile.esett_status),
        'smtp_from_email', v_profile.smtp_from_email
      );
    end if;
    v_profile := null;
    v_requested_profile_id := null;
  end loop;

  v_command := v_defaults || p_command;
  v_hash := public.canonical_json_sha256(v_command - 'actor_user_id');

  v_result := public.canonical_save_ediel_actor_profile_v1_unchecked(v_command);
  update public.canonical_command_results
  set request_payload = v_command - 'actor_user_id', request_hash = v_hash
  where company_id = v_company_id and command_type = 'ediel.actor_profile.save'
    and idempotency_key = v_idempotency_key;

  foreach v_environment in array array['test', 'production'] loop
    update public.ediel_actor_settings a
    set actor_name = case when v_command ? (v_environment || '_actor_name')
          then nullif(v_command->>(v_environment || '_actor_name'), '') else a.actor_name end,
        legal_name = case when v_command ? (v_environment || '_actor_name')
          then nullif(v_command->>(v_environment || '_actor_name'), '') else a.legal_name end,
        sender_name = case when v_command ? (v_environment || '_sender_name')
          then nullif(v_command->>(v_environment || '_sender_name'), '') else a.sender_name end,
        organization_number = case when v_command ? (v_environment || '_organization_number')
          then nullif(v_command->>(v_environment || '_organization_number'), '') else a.organization_number end,
        sender_subaddress_prodat = case when v_command ? (v_environment || '_sender_subaddress_prodat')
          then nullif(v_command->>(v_environment || '_sender_subaddress_prodat'), '') else a.sender_subaddress_prodat end,
        sender_subaddress_utilts = case when v_command ? (v_environment || '_sender_subaddress_utilts')
          then nullif(v_command->>(v_environment || '_sender_subaddress_utilts'), '') else a.sender_subaddress_utilts end,
        receiver_subaddress = case when v_command ? (v_environment || '_receiver_subaddress')
          then nullif(v_command->>(v_environment || '_receiver_subaddress'), '') else a.receiver_subaddress end,
        smtp_reply_to_email = case when v_command ? (v_environment || '_smtp_reply_to_email')
          then nullif(v_command->>(v_environment || '_smtp_reply_to_email'), '') else a.smtp_reply_to_email end,
        default_transport_channel = case when v_command ? (v_environment || '_default_transport_channel')
          then nullif(v_command->>(v_environment || '_default_transport_channel'), '') else a.default_transport_channel end,
        default_timezone = case when v_command ? (v_environment || '_default_timezone')
          then (v_command->>(v_environment || '_default_timezone'))::integer else a.default_timezone end,
        default_charset = case when v_command ? (v_environment || '_default_charset')
          then nullif(upper(v_command->>(v_environment || '_default_charset')), '') else a.default_charset end,
        default_test_flag = case when v_command ? (v_environment || '_default_test_flag')
          then (v_command->>(v_environment || '_default_test_flag'))::integer else a.default_test_flag end,
        production_status = case when v_command ? (v_environment || '_production_status')
          then nullif(v_command->>(v_environment || '_production_status'), '') else a.production_status end,
        test_status = case when v_command ? (v_environment || '_test_status')
          then nullif(v_command->>(v_environment || '_test_status'), '') else a.test_status end,
        notes = case when v_command ? (v_environment || '_notes')
          then nullif(v_command->>(v_environment || '_notes'), '') else a.notes end,
        valid_from = case when v_command ? (v_environment || '_valid_from')
          then nullif(v_command->>(v_environment || '_valid_from'), '')::date else a.valid_from end,
        valid_to = case when v_command ? (v_environment || '_valid_to')
          then nullif(v_command->>(v_environment || '_valid_to'), '')::date else a.valid_to end,
        is_active = case when v_command ? (v_environment || '_is_active')
          then coalesce((v_command->>(v_environment || '_is_active'))::boolean, false) else a.is_active end,
        updated_by = v_actor_user_id,
        updated_at = now()
    from public.canonical_ediel_profile_identities i
    where i.company_id = v_company_id and i.environment = v_environment
      and i.actor_role = v_actor_role
      and i.profile_id = a.id and a.company_id = i.company_id and a.environment = i.environment;

    select count(*) into v_profile_count from public.ediel_actor_settings
    where company_id = v_company_id and environment = v_environment and is_active = true
      and lower(coalesce(role, actor_role)) = v_actor_role;
    if v_profile_count > 1 then raise exception 'active_ediel_profile_identity_ambiguous:%', v_environment; end if;
    if v_profile_count = 1 then
      select * into v_profile from public.ediel_actor_settings
      where company_id = v_company_id and environment = v_environment and is_active = true
        and lower(coalesce(role, actor_role)) = v_actor_role;
      insert into public.canonical_ediel_profile_identities(company_id, environment, actor_role, profile_id, bound_by)
      values(v_company_id, v_environment, v_actor_role, v_profile.id, v_actor_user_id)
      on conflict (company_id, environment, actor_role) do update
      set profile_id = excluded.profile_id, bound_at = now(), bound_by = excluded.bound_by;
      update public.ediel_route_profiles r set actor_setting_id = v_profile.id, updated_by = v_actor_user_id, updated_at = now()
      from public.ediel_actor_settings old_profile
      where r.company_id = v_company_id and r.environment = v_environment and r.actor_setting_id = old_profile.id
        and old_profile.id <> v_profile.id and old_profile.company_id = v_company_id and old_profile.environment = v_environment
        and coalesce(old_profile.is_active, false) = false
        and lower(coalesce(old_profile.role, old_profile.actor_role)) = v_actor_role
        and upper(btrim(coalesce(r.sender_ediel_id, r.own_ediel_id))) = upper(btrim(coalesce(v_profile.actor_ediel_id, v_profile.ediel_id)));
      get diagnostics v_rebound = row_count;
      v_routes_rebound := v_routes_rebound or v_rebound > 0;
    else
      delete from public.canonical_ediel_profile_identities
      where company_id = v_company_id and environment = v_environment
        and actor_role = v_actor_role;
    end if;
    v_profile := null;
  end loop;
  if v_command ? 'production_primary_route_id' or v_command ? 'test_primary_route_id' then
    update public.companies
    set ediel_primary_production_route_profile_id = case
          when v_command ? 'production_primary_route_id'
            then nullif(v_command->>'production_primary_route_id', '')::uuid
          else ediel_primary_production_route_profile_id end,
        ediel_primary_test_route_profile_id = case
          when v_command ? 'test_primary_route_id'
            then nullif(v_command->>'test_primary_route_id', '')::uuid
          else ediel_primary_test_route_profile_id end,
        updated_at = now()
    where id = v_company_id;
    perform public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(
      v_company_id, v_actor_user_id, 'canonical_primary_route_changed'
    );
  end if;
  if v_routes_rebound then
    perform public.canonical_capture_ediel_configuration_snapshot_v1_unchecked(
      v_company_id, v_actor_user_id, 'canonical_routes_rebound'
    );
  end if;
  select * into v_latest_snapshot from public.ediel_configuration_snapshots
  where company_id = v_company_id order by snapshot_version desc limit 1;
  if found then
    v_result := v_result || jsonb_build_object(
      'configuration_snapshot_id', v_latest_snapshot.id,
      'configuration_hash', v_latest_snapshot.configuration_hash
    );
    update public.canonical_command_results set result_payload = v_result
    where company_id = v_company_id and command_type = 'ediel.actor_profile.save'
      and idempotency_key = v_idempotency_key;
  end if;
  return v_result;
end;
$$;

-- Jobbet visar vilken version av inställningarna som bedömdes, och om en nyare hade ersatt den beställda.
ALTER TABLE public.company_provisioning_jobs
  ADD COLUMN evaluated_snapshot_id uuid,
  ADD COLUMN evaluated_snapshot_hash text,
  ADD COLUMN evaluated_snapshot_superseded boolean;
CREATE FUNCTION public.canonical_complete_company_readiness_job(p_job_id uuid,p_lease_token uuid,p_snapshot_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_job public.company_provisioning_jobs%rowtype;
  v_hash text;
  v_result jsonb;
begin
  select j.* into v_job from public.company_provisioning_jobs j where j.id=p_job_id for update;
  if not found or v_job.job_key<>'ediel_readiness_revalidate' then
    raise exception using errcode='22023', message='readiness_job_not_found';
  end if;
  select x.configuration_hash into v_hash from public.ediel_configuration_snapshots x where x.id=p_snapshot_id and x.company_id=v_job.company_id;
  if v_hash is null then
    raise exception using errcode='22023', message='readiness_job_snapshot_not_found';
  end if;
  v_result := public.canonical_complete_company_provisioning_job(p_job_id,p_lease_token,true,null,null,'{}');
  update public.company_provisioning_jobs j set evaluated_snapshot_id=p_snapshot_id,evaluated_snapshot_hash=v_hash,
    evaluated_snapshot_superseded=(p_snapshot_id::text is distinct from j.idempotency_key)
  where j.id=p_job_id;
  return v_result;
end;
$$;
REVOKE ALL ON FUNCTION public.canonical_complete_company_readiness_job(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_complete_company_readiness_job(uuid,uuid,uuid) TO service_role;
COMMIT;
