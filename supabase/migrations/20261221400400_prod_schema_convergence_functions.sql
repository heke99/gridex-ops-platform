-- Prod-konvergens mot main (18 appanropade funktioner till mains exakta definition (kropp, config, ACL); guard: md5(pg_get_functiondef) = förväntat prodvärde eller redan main).
--
-- Produktion (Gridex Ops Dev) har glidit från main; staging och en ren replay har redan
-- mains definitioner. Varje objekt nedan klassificeras först:
--   * katalogen är redan main (eller dokumenterat mål)        -> no-op
--   * katalogen är exakt den förväntade prodavvikelsen         -> åtgärdas
--     (jämförs mot den read-only-avläsning av prod som gjordes 2026-12-21; för
--      definitioner längre än 200 tecken jämförs de första 200 tecknen)
--   * något annat                                             -> hela migreringen stoppas
-- Ny eller skärpt constraint kräver att befintliga rader redan uppfyller den (räknas,
-- annars stopp). Ingen data ändras. Efter åtgärd verifieras varje objekt mot main.
-- Objekt per typ: fgr-any=18, fn-exact=18

-- Prod: vänta högst 5 s på lås; vid konflikt avbryts hela filen i stället för att köa trafik.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.gridex_prod_conv_repr(p_kind text, p_sch text, p_rel text, p_obj text, p_canon boolean)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO public, extensions
AS $repr$
DECLARE
  v_rel oid;
  v_out text;
BEGIN
  IF p_kind = 'fgr' THEN
    SELECT coalesce(string_agg(g, ',' ORDER BY g COLLATE "C"), '') INTO v_out
      FROM (SELECT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END) || ':' || a.privilege_type AS g
              FROM pg_catalog.pg_proc p,
                   LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
             WHERE p.oid = pg_catalog.to_regprocedure(p_rel)
               AND a.grantee <> p.proowner
               AND (a.grantee = 0 OR pg_catalog.pg_get_userbyid(a.grantee) NOT IN ('postgres', 'supabase_admin'))) z
     WHERE pg_catalog.to_regprocedure(p_rel) IS NOT NULL;
    IF pg_catalog.to_regprocedure(p_rel) IS NULL THEN RETURN NULL; END IF;
    RETURN v_out;
  END IF;

  IF p_kind = 'fn' THEN
    IF pg_catalog.to_regprocedure(p_rel) IS NULL THEN RETURN NULL; END IF;
    RETURN md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(p_rel)));
  END IF;

  SELECT c.oid INTO v_rel FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = p_sch AND c.relname = p_rel;
  IF v_rel IS NULL THEN RETURN NULL; END IF;

  IF p_kind = 'col' THEN
    SELECT concat_ws('|', pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull,
                     coalesce(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid, true), ''), a.attidentity, a.attgenerated)
      INTO v_out
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
     WHERE a.attrelid = v_rel AND a.attname = p_obj AND a.attnum > 0 AND NOT a.attisdropped;
  ELSIF p_kind = 'con' THEN
    SELECT concat_ws('|', con.contype, pg_catalog.pg_get_constraintdef(con.oid, true), con.convalidated) INTO v_out
      FROM pg_catalog.pg_constraint con WHERE con.conrelid = v_rel AND con.conname = p_obj;
  ELSIF p_kind = 'idx' THEN
    SELECT pg_catalog.pg_get_indexdef(i.indexrelid) INTO v_out
      FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
     WHERE i.indrelid = v_rel AND ic.relname = p_obj;
  ELSIF p_kind = 'trg' THEN
    SELECT pg_catalog.pg_get_triggerdef(t.oid, true) || '|' || t.tgenabled::text INTO v_out
      FROM pg_catalog.pg_trigger t WHERE t.tgrelid = v_rel AND t.tgname = p_obj AND NOT t.tgisinternal;
  ELSIF p_kind IN ('pol', 'polw') THEN
    SELECT concat_ws('|', p.polcmd, p.polpermissive,
                     coalesce(pg_catalog.pg_get_expr(p.polqual, p.polrelid, true), ''),
                     coalesce(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid, true), ''),
                     CASE WHEN p_canon THEN
                       (SELECT string_agg(rn, ',' ORDER BY rn COLLATE "C") FROM
                          (SELECT CASE WHEN x = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x) END AS rn
                             FROM unnest(p.polroles) x) rr)
                     ELSE
                       (SELECT string_agg(CASE WHEN x = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x) END, ',' ORDER BY 1)
                          FROM unnest(p.polroles) x)
                     END)
      INTO v_out
      FROM pg_catalog.pg_policy p WHERE p.polrelid = v_rel AND p.polname = p_obj;
  ELSIF p_kind = 'rgr' THEN
    SELECT CASE WHEN p_canon THEN
             coalesce((SELECT string_agg(g, ',' ORDER BY g COLLATE "C") FROM
               (SELECT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END) || ':' || a.privilege_type AS g
                  FROM pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
                 WHERE a.grantee <> c.relowner AND pg_catalog.pg_get_userbyid(a.grantee) NOT IN ('postgres', 'supabase_admin')) z), '')
           ELSE
             coalesce((SELECT string_agg(g, ',' ORDER BY g) FROM
               (SELECT (CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee) END) || ':' || a.privilege_type AS g
                  FROM pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
                 WHERE a.grantee <> c.relowner AND pg_catalog.pg_get_userbyid(a.grantee) NOT IN ('postgres', 'supabase_admin')) z), '')
           END INTO v_out
      FROM pg_catalog.pg_class c WHERE c.oid = v_rel;
  ELSE
    RAISE EXCEPTION 'prod_schema_convergence_unknown_kind: %', p_kind;
  END IF;
  RETURN v_out;
END
$repr$;

DO $conv$
DECLARE
  v_items text[] := ARRAY[
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.canonical_authenticated_tenant_context(uuid)$q$, $q$$q$, $q$9987847d8ec0c6954335e1addb3e6ba8$q$, $q$9987847d8ec0c6954335e1addb3e6ba8$q$, $q$exact$q$, $q$1a823c321e6d02c9c0d414aa9cb4da3f$q$, $q$CREATE OR REPLACE FUNCTION public.canonical_authenticated_tenant_context(p_selected_company_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
begin
  -- The scoped implementation filters roles and permissions by
  -- user_role.company_id = selected company. Permissions never span companies.
  return public.canonical_authenticated_tenant_context_v1_scoped(p_selected_company_id);
end
$function$
$q$, NULL, $q$fn:public.canonical_authenticated_tenant_context(p_selected_company_id uuid)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.canonical_authenticated_tenant_context(uuid)$q$, $q$$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$any$q$, NULL, $q$authenticated:EXECUTE,service_role:EXECUTE$q$, NULL, $q$fgr:public.canonical_authenticated_tenant_context(uuid)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.canonical_transition_ediel_production(uuid,text,bigint,uuid,uuid,uuid,text,uuid,text)$q$, $q$$q$, $q$04eb49aa10015525356dd79042282a8c$q$, $q$d76b5f5981726911af5b0ffbbf12d4c4$q$, $q$exact$q$, $q$ad100b60cfdb7be8a4966f5dc15e8e7a$q$, $q$CREATE OR REPLACE FUNCTION public.canonical_transition_ediel_production(p_company_id uuid, p_target_state text, p_expected_state_version bigint, p_configuration_snapshot_id uuid, p_readiness_check_id uuid, p_dry_run_id uuid, p_reason text, p_actor_user_id uuid, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_permission text := case when p_target_state = 'paused' then 'ediel.production.pause' else 'ediel.production.activate' end;
  v_request jsonb := jsonb_build_object(
    'target_state', p_target_state, 'expected_state_version', p_expected_state_version,
    'configuration_snapshot_id', p_configuration_snapshot_id,
    'readiness_check_id', p_readiness_check_id, 'dry_run_id', p_dry_run_id,
    'reason', p_reason
  );
  v_hash text;
  v_existing public.canonical_command_results%rowtype;
  v_readiness jsonb;
  v_result jsonb;
begin
  if not public.canonical_actor_is_authorized(p_company_id, p_actor_user_id, v_permission, false) then
    raise exception 'actor_not_authorized_for_ediel_production_transition';
  end if;
  if nullif(btrim(p_idempotency_key), '') is null then raise exception 'idempotency_key_required'; end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_company_id::text || ':ediel.production.transition:' || p_idempotency_key, 0)
  );
  v_hash := public.canonical_json_sha256(v_request);

  select * into v_existing
  from public.canonical_command_results
  where company_id = p_company_id
    and command_type = 'ediel.production.transition'
    and idempotency_key = p_idempotency_key;

  if found then
    if v_existing.actor_user_id is distinct from p_actor_user_id then raise exception 'idempotency_actor_mismatch'; end if;
    if v_existing.request_hash <> v_hash then raise exception 'idempotency_key_payload_mismatch'; end if;
    return v_existing.result_payload;
  end if;

  if p_target_state in ('prepared', 'live') then
    v_readiness := public.canonical_company_readiness(
      p_company_id,
      p_configuration_snapshot_id,
      p_readiness_check_id,
      p_dry_run_id,
      p_target_state
    );
    if coalesce((v_readiness->>'ready')::boolean, false) is not true then
      raise exception 'canonical_readiness_blocked:%', v_readiness->'blockers';
    end if;
  end if;

  v_result := public.canonical_transition_ediel_production_v1_unchecked(
    p_company_id,
    p_target_state,
    p_expected_state_version,
    p_configuration_snapshot_id,
    p_readiness_check_id,
    p_dry_run_id,
    p_reason,
    p_actor_user_id,
    p_idempotency_key
  );

  -- checked_live_untouched_capability_projection_v1
  if p_target_state='live'
    and v_result->>'changed'='true'
    and v_result->>'company_id'=p_company_id::text
    and v_result->>'state'='live'
    and coalesce((v_readiness->>'ready')::boolean,false)
    and v_readiness->>'company_id'=p_company_id::text
    and v_readiness->>'configuration_snapshot_id'=p_configuration_snapshot_id::text
    and exists (
      select 1 from public.ediel_production_state s
      where s.company_id=p_company_id and s.state='live'
        and s.state_version=(v_result->>'state_version')::bigint
        and s.configuration_snapshot_id=p_configuration_snapshot_id
        and s.readiness_check_id=p_readiness_check_id
        and s.dry_run_id=p_dry_run_id
    )
    and coalesce((public.canonical_ediel_production_evidence_readiness(p_company_id)->>'ready')::boolean,false)
  then
    insert into public.company_capabilities as capability (
      company_id,capability_code,enabled,readiness_status,
      last_verified_at,last_verified_by,created_by,updated_by
    ) values (
      p_company_id,'ediel_production',true,'ready',
      now(),p_actor_user_id,p_actor_user_id,p_actor_user_id
    ) on conflict (company_id,capability_code) do update
    set enabled=true,readiness_status='ready',last_verified_at=now(),
        last_verified_by=p_actor_user_id,updated_by=p_actor_user_id,updated_at=now()
    where capability.enabled=false and capability.readiness_status='not_configured'
      and capability.configuration='{}'::jsonb and capability.blockers='{}'::text[]
      and capability.last_verified_at is null and capability.last_verified_by is null
      and capability.created_by is null and capability.updated_by is null
      and capability.updated_at is not distinct from capability.created_at;
  end if;

  update public.canonical_command_results
  set request_payload = v_request,
      request_hash = v_hash
  where company_id = p_company_id
    and command_type = 'ediel.production.transition'
    and idempotency_key = p_idempotency_key;

  return v_result;
end;
$function$
$q$, NULL, $q$fn:public.canonical_transition_ediel_production(p_company_id uuid, p_target_state text, p_expected_state_version bigint, p_configuration_snapshot_id uuid, p_readiness_check_id uuid, p_dry_run_id uuid, p_reason text, p_actor_user_id uuid, p_idempotency_key text)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.canonical_transition_ediel_production(uuid,text,bigint,uuid,uuid,uuid,text,uuid,text)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.canonical_transition_ediel_production(uuid,text,bigint,uuid,uuid,uuid,text,uuid,text)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_close_customer_lifecycle_v1(uuid,uuid,uuid,text,date,text,text,boolean)$q$, $q$$q$, $q$8dd01700b6d21c027fa0859a1d53750e$q$, $q$8dd01700b6d21c027fa0859a1d53750e$q$, $q$exact$q$, $q$e21ee4829b1c292e0a12e4fb767bd2d7$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_close_customer_lifecycle_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_mode text, p_move_out_date date, p_reason text, p_note text, p_create_follow_up_task boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_before public.customers%rowtype;
  v_after public.customers%rowtype;
  v_now timestamptz := now();
  v_terminate boolean := p_mode = 'terminate';
  v_close_reason text;
  v_site_ids uuid[];
  v_points integer := 0;
  v_contract record;
  v_event_type text;
  v_contracts integer := 0;
  v_switch_ids uuid[] := '{}';
  v_metadata jsonb;
  v_supply_ended integer := 0;
  v_supply_cancelled integer := 0;
begin
  if auth.role() <> 'service_role' then
    raise exception using errcode = '42501', message = 'customer_lifecycle_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_actor_user_id is null
     or p_mode not in ('move_out', 'terminate') or p_move_out_date is null then
    raise exception using errcode = '22023', message = 'customer_lifecycle_payload_invalid';
  end if;

  select * into v_before
  from public.customers
  where id = p_customer_id and company_id = p_company_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'customer_not_found_for_tenant';
  end if;
  if v_before.status in ('archived', 'moved', 'terminated') then
    raise exception using errcode = '23514', message = 'customer_lifecycle_already_closed';
  end if;

  v_close_reason := coalesce(nullif(btrim(p_reason), ''),
    case when v_terminate then 'Kund avslutad.' else 'Kunden har flyttat.' end);
  v_metadata := jsonb_build_object(
    'mode', p_mode,
    'moveOutDate', p_move_out_date,
    'reason', p_reason,
    'source', 'admin_customer_card',
    'legalHandling', 'Soft close only. Customer records are retained for Ediel, metering, billing and audit traceability.'
  );

  update public.customers
  set status = case when v_terminate then 'terminated' else 'moved' end,
      moved_out_at = p_move_out_date,
      lifecycle_closed_at = v_now,
      lifecycle_closed_by = p_actor_user_id,
      lifecycle_status_reason = p_reason,
      updated_at = v_now
  where id = p_customer_id and company_id = p_company_id
  returning * into v_after;

  with closed as (
    update public.customer_sites
    set status = 'closed', move_out_date = p_move_out_date, closed_at = v_now,
        closed_reason = v_close_reason, updated_by = p_actor_user_id
    where company_id = p_company_id and customer_id = p_customer_id
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_site_ids from closed;

  update public.metering_points
  set status = 'closed', end_date = p_move_out_date, closed_at = v_now,
      closed_reason = v_close_reason, updated_by = p_actor_user_id
  where company_id = p_company_id and site_id = any (v_site_ids);
  get diagnostics v_points = row_count;

  -- Billing follows customer_supply_periods. Supply ends on the move-out date
  -- (inclusive) so the period up to the move is still invoiced and nothing
  -- after it. A period that had not started yet is cancelled. The grid owner's
  -- end-of-supply message later confirms the actual date.
  update public.customer_supply_periods
  set end_date = p_move_out_date,
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'planned_end_source', 'customer_lifecycle_close',
        'planned_end_reason', p_mode,
        'planned_end_recorded_at', v_now
      ),
      updated_at = v_now
  where company_id = p_company_id
    and customer_id = p_customer_id
    and status in ('active', 'confirmed_by_grid_owner')
    and start_date <= p_move_out_date
    and (end_date is null or end_date > p_move_out_date);
  get diagnostics v_supply_ended = row_count;

  update public.customer_supply_periods
  set status = 'cancelled',
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'cancelled_by', 'customer_lifecycle_close',
        'cancelled_reason', p_mode,
        'cancelled_at', v_now
      ),
      updated_at = v_now
  where company_id = p_company_id
    and customer_id = p_customer_id
    and status in ('active', 'confirmed_by_grid_owner')
    and start_date > p_move_out_date;
  get diagnostics v_supply_cancelled = row_count;

  for v_contract in
    select c.id, c.status
    from public.customer_contracts c
    where c.company_id = p_company_id
      and c.customer_id = p_customer_id
      and c.status in ('draft', 'pending_signature', 'signature_failed', 'signed', 'active')
    order by c.id
  loop
    v_event_type := case when v_contract.status in ('signed', 'active') then 'terminated' else 'cancelled' end;
    perform public.gridex_record_customer_contract_event_v1(
      p_company_id,
      v_contract.id,
      p_customer_id,
      v_event_type,
      v_now,
      case
        when v_terminate then
          case when v_event_type = 'terminated' then 'Avtalet avslutades' else 'Avtalsprocessen avbröts' end
          || ' via kundens livscykelåtgärd.'
        else
          case when v_event_type = 'terminated' then 'Avtalet avslutades' else 'Avtalsprocessen avbröts' end
          || ' eftersom kunden registrerades som utflyttad.'
      end,
      v_metadata || jsonb_build_object(
        'ends_at', p_move_out_date,
        'termination_notice_date', v_now,
        'termination_reason', 'move_out'
      ),
      p_actor_user_id,
      null,
      'customer-lifecycle-close:' || p_customer_id::text || ':' || v_contract.id::text
    );
    v_contracts := v_contracts + 1;
  end loop;

  with failed as (
    update public.supplier_switch_requests
    set status = 'failed',
        failed_at = v_now,
        failure_reason = case when v_terminate
          then 'Kunden avslutades innan switchen slutfördes.'
          else 'Kunden registrerades som utflyttad innan switchen slutfördes.' end,
        updated_by = p_actor_user_id
    where company_id = p_company_id
      and customer_id = p_customer_id
      and status in ('draft', 'queued', 'submitted', 'accepted')
    returning id
  )
  select coalesce(array_agg(id order by id), '{}') into v_switch_ids from failed;

  -- Open work for the customer is cancelled before the follow-up tasks are created.
  update public.customer_operation_tasks
  set status = 'cancelled', resolved_at = v_now, updated_by = p_actor_user_id
  where company_id = p_company_id
    and customer_id = p_customer_id
    and status in ('open', 'in_progress', 'blocked');

  if cardinality(v_switch_ids) > 0 then
    insert into public.customer_operation_tasks (
      company_id, customer_id, site_id, metering_point_id, task_type, status, priority,
      title, description, metadata, created_by, updated_by
    ) values (
      p_company_id, p_customer_id, v_site_ids[1], null, 'supplier_switch_stopped_followup', 'open', 'high',
      case when v_terminate then 'Följ upp stoppat leverantörsbyte vid avslut'
           else 'Följ upp stoppat leverantörsbyte vid flytt' end,
      coalesce(p_reason, case when v_terminate
        then 'Kunden avslutades innan leverantörsbytet slutfördes.'
        else 'Kunden flyttade innan leverantörsbytet slutfördes.' end),
      jsonb_build_object('lifecycleMetadata', v_metadata, 'activeSwitchIds', to_jsonb(v_switch_ids)),
      p_actor_user_id, p_actor_user_id
    );
  end if;

  if p_create_follow_up_task then
    insert into public.customer_operation_tasks (
      company_id, customer_id, site_id, metering_point_id, task_type, status, priority,
      title, description, metadata, created_by, updated_by
    ) values (
      p_company_id, p_customer_id, v_site_ids[1], null, 'move_out_confirmation_pending', 'open', 'high',
      'Följ upp utflytt och slutunderlag',
      'Bekräfta att nätägaren har registrerat utflytt/avslut, invänta Z05LK vid relevant flöde och säkerställ slutliga mätvärden/faktureringsunderlag.',
      v_metadata, p_actor_user_id, p_actor_user_id
    );
  end if;

  insert into public.customer_internal_notes (company_id, customer_id, body, created_by, updated_by)
  values (p_company_id, p_customer_id, p_note, p_actor_user_id, p_actor_user_id);

  insert into public.customer_lifecycle_events (
    company_id, customer_id, event_type, event_status, effective_date, reason, payload, created_by
  ) values (
    p_company_id, p_customer_id, p_mode, 'completed', p_move_out_date, p_reason,
    v_metadata || jsonb_build_object(
      'affectedSites', cardinality(v_site_ids),
      'affectedMeteringPoints', v_points,
      'supplyPeriodsEnded', v_supply_ended,
      'supplyPeriodsCancelled', v_supply_cancelled,
      'terminatedContracts', v_contracts,
      'cancelledSwitchRequests', cardinality(v_switch_ids),
      'followUpTaskCreated', p_create_follow_up_task
    ),
    p_actor_user_id
  );

  return jsonb_build_object(
    'customer_before', to_jsonb(v_before),
    'customer', to_jsonb(v_after),
    'closed_sites', cardinality(v_site_ids),
    'closed_metering_points', v_points,
    'supply_periods_ended', v_supply_ended,
    'supply_periods_cancelled', v_supply_cancelled,
    'closed_contracts', v_contracts,
    'failed_switch_request_ids', to_jsonb(v_switch_ids),
    'lifecycle', v_metadata
  );
end
$function$
$q$, NULL, $q$fn:public.gridex_close_customer_lifecycle_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_mode text, p_move_out_date date, p_reason text, p_note text, p_create_follow_up_task boolean)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_close_customer_lifecycle_v1(uuid,uuid,uuid,text,date,text,text,boolean)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_close_customer_lifecycle_v1(uuid,uuid,uuid,text,date,text,text,boolean)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_create_customer_site_with_address(uuid,uuid,text,text,text,text,text,text,text,text,text,jsonb)$q$, $q$$q$, $q$e9202d8f06e7ae29e10c9f7070a7966d$q$, $q$e9202d8f06e7ae29e10c9f7070a7966d$q$, $q$exact$q$, $q$19f65e757078fc3ef210a54f1ef52536$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_create_customer_site_with_address(p_company_id uuid, p_customer_id uuid, p_site_name text, p_facility_id text, p_street text, p_postal_code text, p_city text, p_country text, p_address_normalized text, p_address_hash text, p_source text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_site_id uuid;
  v_now timestamptz := now();
  v_country text := coalesce(nullif(btrim(p_country), ''), 'SE');
  v_site_name text := coalesce(nullif(btrim(p_site_name), ''), 'Anläggning');
  v_claimed_grid_area_code text := nullif(btrim(p_metadata ->> 'claimed_grid_area_code'), '');
  v_claimed_price_area_code text := upper(nullif(btrim(p_metadata ->> 'claimed_price_area_code'), ''));
  v_claimed_grid_owner_id uuid := null;
begin
  if p_company_id is null then
    raise exception 'company_id_required' using errcode = '22023';
  end if;
  if p_customer_id is null then
    raise exception 'customer_id_required' using errcode = '22023';
  end if;
  if p_address_hash is null or btrim(p_address_hash) = '' then
    raise exception 'address_hash_required' using errcode = '22023';
  end if;

  if (p_metadata ->> 'claimed_grid_owner_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_claimed_grid_owner_id := (p_metadata ->> 'claimed_grid_owner_id')::uuid;
  end if;

  select id
    into v_site_id
    from public.customer_sites
   where company_id = p_company_id
     and customer_id = p_customer_id
     and address_hash = p_address_hash
     and coalesce(is_active, true) = true
   order by created_at asc
   limit 1
   for update;

  if v_site_id is not null then
    update public.customer_sites
       set site_name = coalesce(nullif(btrim(site_name), ''), v_site_name),
           facility_id = coalesce(nullif(btrim(facility_id), ''), nullif(btrim(p_facility_id), '')),
           street = coalesce(nullif(btrim(street), ''), p_street),
           postal_code = coalesce(nullif(btrim(postal_code), ''), p_postal_code),
           city = coalesce(nullif(btrim(city), ''), p_city),
           country = coalesce(nullif(btrim(country), ''), v_country),
           address_normalized = coalesce(nullif(btrim(address_normalized), ''), p_address_normalized),
           address_hash = coalesce(nullif(btrim(address_hash), ''), p_address_hash),
           address_source = coalesce(nullif(btrim(address_source), ''), coalesce(nullif(btrim(p_source), ''), 'website')),
           address_received_at = coalesce(address_received_at, v_now),
           address_status = case when p_source = 'grid_owner_response' then 'verified' else coalesce(address_status, 'candidate') end,
           address_quality_status = coalesce(address_quality_status, 'complete'),
           facility_data_status = coalesce(facility_data_status, case when p_source = 'grid_owner_response' then 'verified' else 'unverified' end),
           resolution_status = coalesce(resolution_status, 'needs_review'),
           grid_owner_id = coalesce(grid_owner_id, v_claimed_grid_owner_id),
           selected_grid_owner_id = coalesce(selected_grid_owner_id, v_claimed_grid_owner_id),
           grid_area_code = coalesce(nullif(btrim(grid_area_code), ''), v_claimed_grid_area_code),
           price_area_code = coalesce(nullif(btrim(price_area_code), ''), v_claimed_price_area_code),
           bidding_zone_code = coalesce(nullif(btrim(bidding_zone_code), ''), v_claimed_price_area_code),
           metadata = coalesce(metadata, '{}'::jsonb) || coalesce(p_metadata, '{}'::jsonb),
           updated_at = v_now
     where id = v_site_id
       and company_id = p_company_id
       and customer_id = p_customer_id;
    return v_site_id;
  end if;

  insert into public.customer_sites (
    company_id,
    customer_id,
    site_name,
    facility_id,
    site_type,
    status,
    street,
    postal_code,
    city,
    country,
    address_normalized,
    address_hash,
    address_source,
    address_received_at,
    address_status,
    address_quality_status,
    address_quality_warnings,
    facility_data_status,
    resolution_status,
    grid_owner_id,
    selected_grid_owner_id,
    grid_area_code,
    price_area_code,
    bidding_zone_code,
    metadata,
    created_at,
    updated_at
  ) values (
    p_company_id,
    p_customer_id,
    v_site_name,
    nullif(btrim(p_facility_id), ''),
    'consumption',
    'draft',
    p_street,
    p_postal_code,
    p_city,
    v_country,
    p_address_normalized,
    p_address_hash,
    coalesce(nullif(btrim(p_source), ''), 'website'),
    v_now,
    case when p_source = 'grid_owner_response' then 'verified' else 'candidate' end,
    'complete',
    '[]'::jsonb,
    case when p_source = 'grid_owner_response' then 'verified' else 'unverified' end,
    'needs_review',
    v_claimed_grid_owner_id,
    v_claimed_grid_owner_id,
    v_claimed_grid_area_code,
    v_claimed_price_area_code,
    v_claimed_price_area_code,
    coalesce(p_metadata, '{}'::jsonb),
    v_now,
    v_now
  ) returning id into v_site_id;

  insert into public.customer_addresses (
    company_id, customer_id, type, street_1, postal_code, city, country,
    is_active, metadata, created_at, updated_at
  ) values (
    p_company_id, p_customer_id, 'facility', p_street, p_postal_code, p_city,
    v_country, true,
    jsonb_build_object('customer_site_id', v_site_id, 'address_hash', p_address_hash, 'source', p_source),
    v_now, v_now
  );

  insert into public.customer_site_address_history (
    company_id, customer_id, customer_site_id, address_hash, source,
    source_reference, actor_user_id, snapshot
  ) values (
    p_company_id, p_customer_id, v_site_id, p_address_hash,
    coalesce(nullif(btrim(p_source), ''), 'website'), null, null,
    jsonb_build_object(
      'street', p_street,
      'postal_code', p_postal_code,
      'city', p_city,
      'country', v_country,
      'address_hash', p_address_hash,
      'source', p_source,
      'claimed_grid_owner_id', v_claimed_grid_owner_id,
      'claimed_grid_area_code', v_claimed_grid_area_code,
      'claimed_price_area_code', v_claimed_price_area_code
    )
  );

  return v_site_id;
end;
$function$
$q$, NULL, $q$fn:public.gridex_create_customer_site_with_address(p_company_id uuid, p_customer_id uuid, p_site_name text, p_facility_id text, p_street text, p_postal_code text, p_city text, p_country text, p_address_normalized text, p_address_hash text, p_source text, p_metadata jsonb)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_create_customer_site_with_address(uuid,uuid,text,text,text,text,text,text,text,text,text,jsonb)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_create_customer_site_with_address(uuid,uuid,text,text,text,text,text,text,text,text,text,jsonb)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_create_grid_owner_data_request_v1(uuid,jsonb)$q$, $q$$q$, $q$244936825e018ada4b0559328dbc6f86$q$, $q$244936825e018ada4b0559328dbc6f86$q$, $q$exact$q$, $q$3ce43028ee781a40a1d7e87bfadad6f5$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_create_grid_owner_data_request_v1(p_company_id uuid, p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_customer_id uuid := nullif(p_request->>'customer_id', '')::uuid;
  v_site_id uuid := nullif(p_request->>'site_id', '')::uuid;
  v_point_id uuid := nullif(p_request->>'metering_point_id', '')::uuid;
  v_grid_owner_id uuid := nullif(p_request->>'grid_owner_id', '')::uuid;
  v_operation_id uuid := nullif(p_request->>'operation_id', '')::uuid;
  v_scope text := coalesce(nullif(p_request->>'request_scope', ''), 'customer_masterdata');
  v_key text := nullif(p_request->>'automation_key', '');
  v_existing public.grid_owner_data_requests%rowtype;
  v_row public.grid_owner_data_requests%rowtype;
  v_payload jsonb;
  v_columns text;
begin
  if auth.role() <> 'service_role' then
    raise exception using errcode = '42501', message = 'grid_owner_data_request_service_role_required';
  end if;
  if p_company_id is null or v_customer_id is null then
    raise exception using errcode = '22023', message = 'grid_owner_data_request_payload_invalid';
  end if;

  perform 1 from public.customers
  where id = v_customer_id and company_id = p_company_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'customer_not_found_for_tenant';
  end if;
  if v_site_id is not null then
    perform 1 from public.customer_sites
    where id = v_site_id and company_id = p_company_id and customer_id = v_customer_id;
    if not found then
      raise exception using errcode = 'P0002', message = 'site_not_found_for_customer';
    end if;
  end if;
  if v_point_id is not null then
    perform 1 from public.metering_points mp
    where mp.id = v_point_id
      and mp.company_id = p_company_id
      and (mp.customer_id = v_customer_id or mp.site_id = v_site_id
           or mp.site_id in (select s.id from public.customer_sites s
                             where s.customer_id = v_customer_id and s.company_id = p_company_id));
    if not found then
      raise exception using errcode = 'P0002', message = 'metering_point_not_found_for_customer';
    end if;
  end if;

  -- Serialise concurrent creates of the same logical request.
  if v_key is not null or v_operation_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(
      'grid_owner_data_request:' || p_company_id::text || ':' || coalesce(v_key, v_operation_id::text || ':' || v_scope), 0));
  end if;

  if v_key is not null then
    select * into v_existing
    from public.grid_owner_data_requests
    where company_id = p_company_id and automation_key = v_key and status in ('pending', 'sent')
    order by created_at desc
    limit 1;
    if found then
      return jsonb_build_object('request', to_jsonb(v_existing), 'existing', true);
    end if;
  end if;

  if v_operation_id is not null then
    select * into v_existing
    from public.grid_owner_data_requests
    where company_id = p_company_id
      and operation_id = v_operation_id
      and customer_id = v_customer_id
      and request_scope = v_scope
      and site_id is not distinct from v_site_id
      and metering_point_id is not distinct from v_point_id
      and grid_owner_id is not distinct from v_grid_owner_id
    order by created_at desc
    limit 1;
    if found then
      return jsonb_build_object('request', to_jsonb(v_existing), 'existing', true);
    end if;
  end if;

  v_payload := (p_request - array['id', 'company_id', 'status', 'created_at', 'updated_at'])
    || jsonb_build_object('company_id', p_company_id, 'status', 'pending', 'request_scope', v_scope);
  select string_agg(quote_ident(key), ', ' order by key) into v_columns
  from jsonb_object_keys(v_payload) as key
  where key in (
    select attname from pg_attribute
    where attrelid = 'public.grid_owner_data_requests'::regclass and attnum > 0 and not attisdropped
  );
  execute format(
    'insert into public.grid_owner_data_requests (%1$s) select %1$s from jsonb_populate_record(null::public.grid_owner_data_requests, $1) returning *',
    v_columns
  ) into v_row using v_payload;

  return jsonb_build_object('request', to_jsonb(v_row), 'existing', false);
end
$function$
$q$, NULL, $q$fn:public.gridex_create_grid_owner_data_request_v1(p_company_id uuid, p_request jsonb)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_create_grid_owner_data_request_v1(uuid,jsonb)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_create_grid_owner_data_request_v1(uuid,jsonb)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_create_supplier_switch_v1(uuid,jsonb,jsonb)$q$, $q$$q$, $q$71aca18c02490c8eda3b672a891a0ca7$q$, $q$71aca18c02490c8eda3b672a891a0ca7$q$, $q$exact$q$, $q$3bb66641bec56c4af8725d92194ff4cb$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_create_supplier_switch_v1(p_company_id uuid, p_request jsonb, p_event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_row public.supplier_switch_requests%rowtype;
  v_existing public.supplier_switch_requests%rowtype;
  v_key text := nullif(p_request->>'automation_key', '');
  v_payload jsonb;
  v_columns text;
begin
  perform public.gridex_assert_switch_writer_v1(p_company_id);

  if v_key is not null then
    select * into v_existing
    from public.supplier_switch_requests
    where company_id = p_company_id
      and automation_key = v_key
      and status in ('draft', 'queued', 'submitted', 'accepted', 'cancellation_requested',
        'cancellation_sent', 'manual_followup_required', 'pending', 'ready', 'prepared',
        'in_progress', 'sent', 'waiting_response', 'awaiting_confirmation', 'confirmed')
    limit 1;
    if found then
      return jsonb_build_object('request', to_jsonb(v_existing), 'existing', true);
    end if;
  end if;

  -- Insert only the columns the caller sent so table defaults still apply;
  -- the tenant always comes from p_company_id.
  v_payload := (p_request - 'company_id') || jsonb_build_object('company_id', p_company_id);
  select string_agg(quote_ident(key), ', ' order by key) into v_columns
  from jsonb_object_keys(v_payload) as key
  where key in (
    select attname from pg_attribute
    where attrelid = 'public.supplier_switch_requests'::regclass and attnum > 0 and not attisdropped
  );
  execute format(
    'insert into public.supplier_switch_requests (%1$s) select %1$s from jsonb_populate_record(null::public.supplier_switch_requests, $1) returning *',
    v_columns
  ) into v_row using v_payload;

  insert into public.supplier_switch_events (
    switch_request_id, event_type, event_status, message, payload, company_id, created_by
  ) values (
    v_row.id,
    coalesce(p_event->>'event_type', 'created'),
    coalesce(p_event->>'event_status', 'success'),
    p_event->>'message',
    coalesce(p_event->'payload', '{}'::jsonb),
    p_company_id,
    nullif(p_event->>'created_by', '')::uuid
  );

  return jsonb_build_object('request', to_jsonb(v_row), 'existing', false);
end
$function$
$q$, NULL, $q$fn:public.gridex_create_supplier_switch_v1(p_company_id uuid, p_request jsonb, p_event jsonb)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_create_supplier_switch_v1(uuid,jsonb,jsonb)$q$, $q$$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$any$q$, NULL, $q$authenticated:EXECUTE,service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_create_supplier_switch_v1(uuid,jsonb,jsonb)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_dependency_circuit_record_v1(text,text,text,integer,integer)$q$, $q$$q$, $q$b9ce1c9d44dcbf1f81a0f3414cb7a9ad$q$, $q$b9ce1c9d44dcbf1f81a0f3414cb7a9ad$q$, $q$exact$q$, $q$bdb3ad20d803a76a0367aa8d5d2c61eb$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_dependency_circuit_record_v1(p_dependency_key text, p_outcome text, p_error_code text DEFAULT NULL::text, p_failure_threshold integer DEFAULT 5, p_open_seconds integer DEFAULT 60)
 RETURNS public.dependency_circuit_state
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_key text:=lower(btrim(coalesce(p_dependency_key,''))); v_outcome text:=lower(btrim(coalesce(p_outcome,''))); v_result public.dependency_circuit_state%rowtype;
begin
  if v_key !~ '^[a-z0-9._:-]{2,100}$' or v_outcome not in ('success','failure') or p_failure_threshold<1 or p_failure_threshold>100 or p_open_seconds<5 or p_open_seconds>3600 then raise exception using errcode='22023',message='dependency_circuit_input_invalid'; end if;
  insert into public.dependency_circuit_state(dependency_key) values(v_key) on conflict(dependency_key) do nothing;
  if v_outcome='success' then update public.dependency_circuit_state set state='closed',consecutive_failures=0,opened_at=null,half_open_after=null,probe_lease_expires_at=null,last_success_at=now(),last_attempt_at=now(),last_error_code=null,updated_at=now() where dependency_key=v_key returning * into v_result;
  else update public.dependency_circuit_state set consecutive_failures=consecutive_failures+1,state=case when state='half_open' or consecutive_failures+1>=p_failure_threshold then 'open' else state end,opened_at=case when state='half_open' or consecutive_failures+1>=p_failure_threshold then now() else opened_at end,half_open_after=case when state='half_open' or consecutive_failures+1>=p_failure_threshold then now()+make_interval(secs=>p_open_seconds) else half_open_after end,probe_lease_expires_at=null,last_failure_at=now(),last_attempt_at=now(),last_error_code=nullif(left(btrim(coalesce(p_error_code,'')),100),''),updated_at=now() where dependency_key=v_key returning * into v_result; end if;
  return v_result;
end $function$
$q$, NULL, $q$fn:public.gridex_dependency_circuit_record_v1(p_dependency_key text, p_outcome text, p_error_code text, p_failure_threshold integer, p_open_seconds integer)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_dependency_circuit_record_v1(text,text,text,integer,integer)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_dependency_circuit_record_v1(text,text,text,integer,integer)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_import_grid_area_master_row(text,text,text,text,text,jsonb)$q$, $q$$q$, $q$56a16052d7a2c3366b8ee5aa11631e35$q$, $q$56a16052d7a2c3366b8ee5aa11631e35$q$, $q$exact$q$, $q$c903e31725e89aac9d8745f2094a6743$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_import_grid_area_master_row(p_grid_owner_name text, p_grid_area_name text, p_grid_area_code text, p_price_area text, p_source text DEFAULT 'svk_esett'::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions'
AS $function$
declare
  v_owner_id uuid;
  v_area_id uuid;
  v_code text := upper(nullif(trim(p_grid_area_code), ''));
  v_price_area text := upper(nullif(trim(p_price_area), ''));
  v_owner_key text := public.gridex_grid_owner_name_key(p_grid_owner_name);
  v_canonical_count integer := 0;
begin
  if v_code is null then
    raise exception 'grid_area_code is required';
  end if;
  if v_price_area not in ('SE1','SE2','SE3','SE4') then
    v_price_area := null;
  end if;

  select min(pgo.id::text)::uuid, count(*)::integer
    into v_owner_id, v_canonical_count
    from public.platform_grid_owners pgo
   where coalesce(pgo.is_active, true) = true
     and public.gridex_grid_owner_name_key(pgo.name) = v_owner_key
     and nullif(btrim(pgo.ediel_id), '') is not null
     and pgo.ops_grid_owner_id is not null;

  if v_canonical_count <> 1 then
    v_owner_id := null;
  end if;

  if v_owner_id is null then
    insert into public.platform_grid_owners(name, source, metadata, updated_at)
    values (
      nullif(trim(coalesce(p_grid_owner_name, 'Okänd nätägare')), ''),
      p_source,
      p_metadata,
      now()
    )
    on conflict (lower(name)) do update
      set updated_at = now(),
          metadata = public.platform_grid_owners.metadata || excluded.metadata
    returning id into v_owner_id;
  end if;

  insert into public.platform_grid_areas(
    grid_area_code,
    grid_area_name,
    grid_owner_id,
    grid_owner_name,
    price_area,
    source,
    metadata,
    updated_at
  )
  values (
    v_code,
    nullif(trim(p_grid_area_name), ''),
    v_owner_id,
    nullif(trim(p_grid_owner_name), ''),
    v_price_area,
    p_source,
    p_metadata,
    now()
  )
  on conflict (grid_area_code) do update set
    grid_area_name = coalesce(excluded.grid_area_name, public.platform_grid_areas.grid_area_name),
    grid_owner_id = coalesce(excluded.grid_owner_id, public.platform_grid_areas.grid_owner_id),
    grid_owner_name = coalesce(excluded.grid_owner_name, public.platform_grid_areas.grid_owner_name),
    price_area = coalesce(excluded.price_area, public.platform_grid_areas.price_area),
    source = excluded.source,
    metadata = public.platform_grid_areas.metadata || excluded.metadata,
    updated_at = now()
  returning id into v_area_id;

  return v_area_id;
end;
$function$
$q$, NULL, $q$fn:public.gridex_import_grid_area_master_row(p_grid_owner_name text, p_grid_area_name text, p_grid_area_code text, p_price_area text, p_source text, p_metadata jsonb)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_import_grid_area_master_row(text,text,text,text,text,jsonb)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_import_grid_area_master_row(text,text,text,text,text,jsonb)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_ops_health_checks_v5()$q$, $q$$q$, $q$714f1aeaf89f0529ee0dda20b35aac9c$q$, $q$714f1aeaf89f0529ee0dda20b35aac9c$q$, $q$exact$q$, $q$3d8faede46e41b215dd403d74e29b70e$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_ops_health_checks_v5()
 RETURNS TABLE(check_key text, status text, issue_count bigint, details jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
with
base as (
  select h.check_key, h.status, h.issue_count, h.details
  from public.gridex_ops_health_checks_v4() h
  where h.check_key not in (
    'masterdata:grid_owner_prodat_readiness_missing',
    'masterdata:grid_area_ops_owner_mapping_missing',
    'route:candidate_receiver_or_mailbox_missing',
    'route:candidate_receiver_certificate_invalid_or_missing'
  )
),
prodat_action_required as (
  select v.*
  from public.gridex_verified_grid_owners_v v
  where coalesce(v.can_use_for_prodat, false) = false
    and coalesce(v.is_electricity_grid_owner_scope, false) = true
    and coalesce(v.excluded_from_electricity_scope, false) = false
),
prodat_out_of_scope as (
  select v.*
  from public.gridex_verified_grid_owners_v v
  where coalesce(v.can_use_for_prodat, false) = false
    and (
      coalesce(v.excluded_from_electricity_scope, false) = true
      or coalesce(v.is_electricity_grid_owner_scope, false) = false
    )
),
unmapped_areas as (
  select
    a.id,
    a.grid_area_code,
    a.grid_area_name,
    a.grid_owner_id,
    o.name as platform_grid_owner_name
  from public.platform_grid_areas a
  join public.platform_grid_owners o
    on o.id = a.grid_owner_id
  where coalesce(a.is_active, true)
    and (a.valid_to is null or a.valid_to >= current_date)
    and o.ops_grid_owner_id is null
),
candidate_profiles as (
  select
    rp.*,
    cr.target_email as communication_target_email,
    cr.is_active as communication_route_is_active,
    c.id as resolved_certificate_id,
    c.status as resolved_certificate_status,
    c.valid_from as resolved_certificate_valid_from,
    c.valid_to as resolved_certificate_valid_to,
    c.environment as resolved_certificate_environment,
    c.owner_ediel_id as resolved_certificate_owner_ediel_id,
    c.public_certificate_pem as resolved_certificate_pem
  from public.ediel_route_profiles rp
  join public.communication_routes cr
    on cr.id = rp.communication_route_id
  left join public.ediel_certificates c
    on c.id = coalesce(rp.receiver_certificate_id, rp.certificate_id)
  where rp.environment = 'production'
    and coalesce(rp.is_enabled, false) = true
    and coalesce(cr.is_active, false) = true
    and not (
      coalesce(rp.is_production_ready, false) = true
      and coalesce(rp.production_mode, 'disabled') = 'live'
    )
),
dynamic_candidate_templates as (
  select cp.*
  from candidate_profiles cp
  where cp.receiver_source in ('dynamic_grid_owner', 'selected_metering_point_grid_owner')
    and nullif(btrim(coalesce(cp.dynamic_receiver_strategy, '')), '') is not null
    and nullif(btrim(coalesce(cp.smtp_to, cp.communication_target_email, '')), '') is not null
),
invalid_dynamic_candidate_templates as (
  select cp.*
  from candidate_profiles cp
  where cp.receiver_source in ('dynamic_grid_owner', 'selected_metering_point_grid_owner')
    and (
      nullif(btrim(coalesce(cp.dynamic_receiver_strategy, '')), '') is null
      or nullif(btrim(coalesce(cp.smtp_to, cp.communication_target_email, '')), '') is null
    )
),
invalid_static_candidate_receivers as (
  select cp.*
  from candidate_profiles cp
  where coalesce(cp.production_mode, 'disabled') <> 'disabled'
    and coalesce(cp.receiver_source, 'static') not in ('dynamic_grid_owner', 'selected_metering_point_grid_owner')
    and (
      nullif(btrim(coalesce(cp.receiver_ediel_id, '')), '') is null
      or nullif(btrim(coalesce(cp.smtp_to, cp.communication_target_email, '')), '') is null
    )
),
invalid_candidate_certificates as (
  select cp.*
  from candidate_profiles cp
  where (
      coalesce(cp.certificate_required, false) = true
      or coalesce(cp.encryption_mode, '') = 'smime'
    )
    and (
      coalesce(cp.receiver_certificate_id, cp.certificate_id) is null
      or cp.resolved_certificate_id is null
      or coalesce(cp.resolved_certificate_status, '') not in ('valid', 'active', 'renewal_available')
      or (cp.resolved_certificate_valid_from is not null and cp.resolved_certificate_valid_from > now())
      or (cp.resolved_certificate_valid_to is not null and cp.resolved_certificate_valid_to <= now())
      or (cp.resolved_certificate_environment is not null and cp.resolved_certificate_environment <> cp.environment)
      or (
        cp.resolved_certificate_owner_ediel_id is not null
        and cp.resolved_certificate_owner_ediel_id <> cp.receiver_ediel_id
      )
      or nullif(btrim(coalesce(cp.resolved_certificate_pem, '')), '') is null
    )
),
non_live_certificate_inventory as (
  select ic.*
  from invalid_candidate_certificates ic
  where coalesce(ic.production_mode, 'disabled') = 'disabled'
     or ic.receiver_source in ('dynamic_grid_owner', 'selected_metering_point_grid_owner')
),
actionable_static_candidate_certificates as (
  select ic.*
  from invalid_candidate_certificates ic
  where coalesce(ic.production_mode, 'disabled') <> 'disabled'
    and coalesce(ic.receiver_source, 'static') not in ('dynamic_grid_owner', 'selected_metering_point_grid_owner')
)
select b.check_key, b.status, b.issue_count, b.details
from base b

union all

select
  'masterdata:grid_owner_prodat_action_required'::text,
  case when count(*) > 0 then 'warning' else 'ok' end::text,
  count(*)::bigint,
  jsonb_build_object(
    'health_class', 'actionable_warning',
    'scope', 'electricity_grid_owner_supplier_switch',
    'manual_review_count', count(*) filter (where coalesce(manual_review_required, false)),
    'certificate_blocker_count', count(*) filter (where 'missing_or_invalid_certificate'=any(coalesce(role_aware_blocking_reasons,'{}'::text[]))),
    'sample', coalesce((
      select jsonb_agg(to_jsonb(s))
      from (
        select
          name,
          ediel_id,
          supplier_switch_readiness_status,
          manual_review_required,
          manual_review_reason,
          role_aware_blocking_reasons
        from prodat_action_required
        order by name
        limit 20
      ) s
    ), '[]'::jsonb)
  )
from prodat_action_required

union all

select
  'masterdata:grid_owner_prodat_out_of_scope_inventory'::text,
  'ok'::text,
  count(*)::bigint,
  jsonb_build_object(
    'health_class', 'inventory_info',
    'scope', 'excluded_or_non_electricity_grid_owner',
    'sample', coalesce((
      select jsonb_agg(to_jsonb(s))
      from (
        select name, ediel_id, primary_role_group, supplier_switch_readiness_status
        from prodat_out_of_scope
        order by name
        limit 20
      ) s
    ), '[]'::jsonb)
  )
from prodat_out_of_scope

union all

select
  'masterdata:grid_area_ops_owner_mapping_review'::text,
  case when count(*) > 0 then 'warning' else 'ok' end::text,
  count(*)::bigint,
  jsonb_build_object(
    'health_class', 'masterdata_review',
    'distinct_platform_grid_owners', count(distinct grid_owner_id),
    'reconciliation_engine', 'gridex_reconcile_grid_owner_mappings_v1',
    'automatic_write_policy', 'deterministic_verified_identity_only',
    'sample', coalesce((
      select jsonb_agg(to_jsonb(s))
      from (
        select grid_area_code, grid_area_name, platform_grid_owner_name, grid_owner_id
        from unmapped_areas
        order by grid_area_code
        limit 20
      ) s
    ), '[]'::jsonb)
  )
from unmapped_areas

union all

select
  'route:dynamic_receiver_candidate_templates'::text,
  'ok'::text,
  count(*)::bigint,
  jsonb_build_object(
    'health_class', 'inventory_info',
    'receiver_semantics', 'resolved_at_operation_time',
    'sample', coalesce((
      select jsonb_agg(to_jsonb(s))
      from (
        select route_name, production_mode, receiver_source, dynamic_receiver_strategy, message_family
        from dynamic_candidate_templates
        order by route_name
        limit 20
      ) s
    ), '[]'::jsonb)
  )
from dynamic_candidate_templates

union all

select
  'route:dynamic_receiver_candidate_template_invalid'::text,
  case when count(*) > 0 then 'warning' else 'ok' end::text,
  count(*)::bigint,
  jsonb_build_object(
    'health_class', 'actionable_warning',
    'reason', 'dynamic receiver candidates require a resolver strategy and mailbox',
    'sample', coalesce((
      select jsonb_agg(to_jsonb(s))
      from (
        select route_name, production_mode, receiver_source, dynamic_receiver_strategy
        from invalid_dynamic_candidate_templates
        order by route_name
        limit 20
      ) s
    ), '[]'::jsonb)
  )
from invalid_dynamic_candidate_templates

union all

select
  'route:static_candidate_receiver_or_mailbox_missing'::text,
  case when count(*) > 0 then 'warning' else 'ok' end::text,
  count(*)::bigint,
  jsonb_build_object(
    'health_class', 'actionable_warning',
    'reason', 'non-disabled static candidates require a receiver and mailbox',
    'sample', coalesce((
      select jsonb_agg(to_jsonb(s))
      from (
        select route_name, production_mode, receiver_source, receiver_ediel_id
        from invalid_static_candidate_receivers
        order by route_name
        limit 20
      ) s
    ), '[]'::jsonb)
  )
from invalid_static_candidate_receivers

union all

select
  'route:non_live_certificate_candidate_inventory'::text,
  'ok'::text,
  count(*)::bigint,
  jsonb_build_object(
    'health_class', 'inventory_info',
    'disabled_count', count(*) filter (where coalesce(production_mode, 'disabled') = 'disabled'),
    'dynamic_receiver_count', count(*) filter (where receiver_source in ('dynamic_grid_owner', 'selected_metering_point_grid_owner')),
    'reason', 'disabled profiles and dynamic receiver templates defer or do not require a static production recipient certificate'
  )
from non_live_certificate_inventory

union all

select
  'route:static_candidate_receiver_certificate_invalid_or_missing'::text,
  case when count(*) > 0 then 'warning' else 'ok' end::text,
  count(*)::bigint,
  jsonb_build_object(
    'health_class', 'actionable_warning',
    'reason', 'non-disabled static candidate requires a usable recipient certificate',
    'sample', coalesce((
      select jsonb_agg(to_jsonb(s))
      from (
        select route_name, production_mode, receiver_source, receiver_ediel_id, resolved_certificate_status
        from actionable_static_candidate_certificates
        order by route_name
        limit 20
      ) s
    ), '[]'::jsonb)
  )
from actionable_static_candidate_certificates;
$function$
$q$, NULL, $q$fn:public.gridex_ops_health_checks_v5()$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_ops_health_checks_v5()$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_ops_health_checks_v5()$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_outbound_dispatch_v1(jsonb)$q$, $q$$q$, $q$d18d65b088033672adbda85d31d2e18b$q$, $q$d18d65b088033672adbda85d31d2e18b$q$, $q$exact$q$, $q$afe498be532ed72024e48a73585f59ce$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_outbound_dispatch_v1(p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$ BEGIN
 IF current_user<>'service_role' THEN RAISE EXCEPTION 'outbound_dispatch_service_required' USING ERRCODE='42501';END IF;
 RETURN gridex_outbound_dispatch.mutate_v1(p_input);
END $function$
$q$, NULL, $q$fn:public.gridex_outbound_dispatch_v1(p_input jsonb)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_outbound_dispatch_v1(jsonb)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_outbound_dispatch_v1(jsonb)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_platform_dashboard_summary_v1()$q$, $q$$q$, $q$4a34949eafb051f356e251bf31852366$q$, $q$4a34949eafb051f356e251bf31852366$q$, $q$exact$q$, $q$df680658e3663569d39a9cdc8cf1a0b7$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_platform_dashboard_summary_v1()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
        select base.summary || jsonb_build_object(
          'pending_customer_applications',public.gridex_pending_website_application_count(null),
          'missing_metering_values',(select count(*) from public.gridex_actionable_data_quality_issues_v where issue_type='missing_metering_values'))
        from (
with
customer_stats as (
  select count(*) filter (
    where company_id is not null
      and (source is null or source <> 'ediel_portal_test')
      and (status is null or status not in ('archived','deleted','deleted_test_only','pending_deletion'))
  )::bigint as customers_total
  from public.customers
),
contract_stats as (
  select
    count(*)::bigint as contracts_total,
    count(*) filter (
      where ends_at >= current_date
        and ends_at <= current_date + interval '30 days'
    )::bigint as upcoming_terminations
  from public.customer_contracts
),
site_stats as (
  select count(*)::bigint as sites_total
  from public.customer_sites
),
metering_point_stats as (
  select count(*)::bigint as metering_points_total
  from public.metering_points
),
task_stats as (
  select
    count(*) filter (where status = 'open')::bigint as open_tasks,
    count(*) filter (where status in ('open','in_progress','blocked'))::bigint as customers_action_required
  from public.customer_operation_tasks
),
grid_owner_request_stats as (
  select
    count(*) filter (where status = 'sent')::bigint as open_grid_owner_requests,
    count(*) filter (where status in ('sent','waiting_response','queued'))::bigint as waiting_for_grid_owner
  from public.grid_owner_data_requests
),
switch_stats as (
  select
    count(*) filter (where status = 'open')::bigint as open_switches,
    count(*) filter (
      where status in (
        'draft','queued','submitted','accepted','cancellation_requested',
        'cancellation_sent','manual_followup_required'
      )
    )::bigint as ongoing_supplier_switches
  from public.supplier_switch_requests
),
outbound_stats as (
  select count(*)::bigint as outbound_requests_total
  from public.outbound_requests
),
metering_value_stats as (
  select
    count(*)::bigint as metering_values_total,
    count(*) filter (where created_at >= now() - interval '7 days')::bigint as latest_metering_values
  from public.metering_values
),
billing_stats as (
  select count(*)::bigint as billing_underlays_total
  from public.billing_underlays
),
data_quality_stats as (
  select count(*) filter (
    where status = 'open' and issue_type = 'missing_metering_values'
  )::bigint as missing_metering_values
  from public.data_quality_issues
),
intake_stats as (
  select count(*) filter (
    where status in ('needs_review','partially_created','failed')
  )::bigint as pending_customer_applications
  from public.external_contract_intakes
),
ediel_message_stats as (
  select
    count(*)::bigint as total_messages,
    count(*) filter (where direction = 'inbound')::bigint as inbound_messages,
    count(*) filter (where direction = 'outbound')::bigint as outbound_messages,
    count(*) filter (where status = 'draft')::bigint as draft_messages,
    count(*) filter (where status = 'failed')::bigint as failed_messages,
    count(*) filter (where status = 'queued')::bigint as queued_messages,
    count(*) filter (where status = 'prepared')::bigint as prepared_messages,
    count(*) filter (where status = 'sent')::bigint as sent_messages,
    count(*) filter (
      where contrl_status = 'pending' or aperak_status = 'pending'
    )::bigint as ack_pending_messages,
    count(*) filter (
      where (contrl_status = 'pending' or aperak_status = 'pending')
        and ack_due_at < now()
    )::bigint as ack_overdue_messages,
    count(*) filter (where ack_outcome = 'negative')::bigint as negative_acknowledgements
  from public.ediel_messages
),
route_stats as (
  select count(*) filter (
    where is_active = true
      and (
        route_type = 'ediel_partner'
        or target_system ilike '%ediel%'
        or target_email ilike '%ediel%'
      )
  )::bigint as active_routes
  from public.communication_routes
),
profile_stats as (
  select count(*)::bigint as configured_profiles
  from public.ediel_route_profiles
),
test_stats as (
  select count(*) filter (where status in ('draft','running'))::bigint as active_test_runs
  from public.ediel_test_runs
),
platform_stats as (
  select
    (select count(*)::bigint from public.companies) as companies_total,
    (select count(*)::bigint from public.grid_owners) as grid_owners_total,
    (select count(*)::bigint from public.electricity_suppliers) as electricity_suppliers_total
)
select jsonb_build_object(
  'generated_at', now(),
  'customers_total', cs.customers_total,
  'contracts_total', cts.contracts_total,
  'sites_total', ss.sites_total,
  'metering_points_total', mps.metering_points_total,
  'open_tasks', ts.open_tasks,
  'open_grid_owner_requests', gos.open_grid_owner_requests,
  'open_switches', sws.open_switches,
  'outbound_requests_total', os.outbound_requests_total,
  'metering_values_total', mvs.metering_values_total,
  'billing_underlays_total', bs.billing_underlays_total,
  'ongoing_supplier_switches', sws.ongoing_supplier_switches,
  'waiting_for_grid_owner', gos.waiting_for_grid_owner,
  'negative_acknowledgements', ems.negative_acknowledgements,
  'missing_metering_values', dqs.missing_metering_values,
  'customers_action_required', ts.customers_action_required,
  'latest_metering_values', mvs.latest_metering_values,
  'upcoming_terminations', cts.upcoming_terminations,
  'pending_customer_applications', ins.pending_customer_applications,
  'companies_total', ps.companies_total,
  'grid_owners_total', ps.grid_owners_total,
  'electricity_suppliers_total', ps.electricity_suppliers_total,
  'ediel', jsonb_build_object(
    'total_messages', ems.total_messages,
    'inbound_messages', ems.inbound_messages,
    'outbound_messages', ems.outbound_messages,
    'draft_messages', ems.draft_messages,
    'failed_messages', ems.failed_messages,
    'queued_messages', ems.queued_messages,
    'prepared_messages', ems.prepared_messages,
    'sent_messages', ems.sent_messages,
    'ack_pending_messages', ems.ack_pending_messages,
    'ack_overdue_messages', ems.ack_overdue_messages,
    'active_routes', rs.active_routes,
    'configured_profiles', prs.configured_profiles,
    'active_test_runs', tes.active_test_runs,
    'running_tests', tes.active_test_runs
  )
)
from customer_stats cs
cross join contract_stats cts
cross join site_stats ss
cross join metering_point_stats mps
cross join task_stats ts
cross join grid_owner_request_stats gos
cross join switch_stats sws
cross join outbound_stats os
cross join metering_value_stats mvs
cross join billing_stats bs
cross join data_quality_stats dqs
cross join intake_stats ins
cross join ediel_message_stats ems
cross join route_stats rs
cross join profile_stats prs
cross join test_stats tes
cross join platform_stats ps) as base(summary)
      $function$
$q$, NULL, $q$fn:public.gridex_platform_dashboard_summary_v1()$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_platform_dashboard_summary_v1()$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_platform_dashboard_summary_v1()$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_record_legacy_api_key_use_v1(uuid,text)$q$, $q$$q$, $q$df829fbb6f24251f1c9be70261adb2b2$q$, $q$df829fbb6f24251f1c9be70261adb2b2$q$, $q$exact$q$, $q$d7cc5107a2680fe6b46c9e5106e03570$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_record_legacy_api_key_use_v1(p_api_client_id uuid, p_route text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 update public.integration_api_clients set legacy_api_key_request_count=legacy_api_key_request_count+1,last_legacy_api_key_used_at=now(),last_legacy_api_key_route=left(nullif(btrim(coalesce(p_route,'')),''),500),legacy_api_key_migration_status=case when legacy_api_key_migration_status='migrated' then 'in_progress' when legacy_api_key_migration_status='unknown' then 'not_started' else legacy_api_key_migration_status end,updated_at=now() where id=p_api_client_id;
$function$
$q$, NULL, $q$fn:public.gridex_record_legacy_api_key_use_v1(p_api_client_id uuid, p_route text)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_record_legacy_api_key_use_v1(uuid,text)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_record_legacy_api_key_use_v1(uuid,text)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_record_staff_identity_delivery_v1(jsonb)$q$, $q$$q$, $q$2971daf4336407de219680a301d6322f$q$, $q$2971daf4336407de219680a301d6322f$q$, $q$exact$q$, $q$4feccd2de44dceae02391ebb0dcac54c$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_record_staff_identity_delivery_v1(p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE registration jsonb; i public.company_invitations%rowtype; d public.tenant_staff_identity_deliveries%rowtype; b public.tenant_staff_identity_bindings%rowtype; r jsonb:=p_command->'verified_receipt'; subject uuid;
BEGIN
 registration:=public.gridex_staff_identity_registration_v1(p_command,true); i:=public.gridex_staff_identity_invitation_v1(p_command,true);
 SELECT * INTO d FROM public.tenant_staff_identity_deliveries WHERE id=(p_command->>'delivery_id')::uuid AND invitation_id=i.id AND company_id=i.company_id FOR UPDATE;
 subject:=nullif(r->>'local_auth_subject','')::uuid;
 IF NOT FOUND OR subject IS NULL OR subject=d.actor_user_id OR d.api_client_id<>(p_command->>'api_client_id')::uuid OR d.provider_id<>(p_command->>'provider_id')::uuid
  OR d.local_auth_issuer<>registration->>'auth_issuer' OR r IS DISTINCT FROM jsonb_build_object('request_hash',d.request_hash,'company_id',d.company_id,'api_client_id',d.api_client_id,
   'provider_id',d.provider_id,'invitation_id',d.invitation_id,'delivery_id',d.id,'local_auth_subject',subject,'auth_issuer',d.local_auth_issuer,'email',d.recipient_email,'status','sent')
 THEN RAISE EXCEPTION 'staff_identity_delivery_receipt_invalid' USING ERRCODE='42501'; END IF;
 IF d.status='sent' AND d.receipt_payload IS DISTINCT FROM r THEN RAISE EXCEPTION 'staff_identity_delivery_receipt_changed' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM public.tenant_staff_identity_bindings WHERE invitation_id=i.id FOR UPDATE;
 IF FOUND THEN
  IF b.status='revoked' OR b.api_client_id<>d.api_client_id OR b.provider_id<>d.provider_id OR b.local_auth_issuer<>d.local_auth_issuer OR b.local_user_id<>subject OR b.actor_user_id<>d.actor_user_id
  THEN RAISE EXCEPTION 'staff_identity_binding_mismatch' USING ERRCODE='42501'; END IF;
 ELSE
  -- No email or UUID lookup, no conflict-upsert/remap. Duplicate external pairs
  -- must be resolved explicitly by an operator rather than merged implicitly.
  INSERT INTO public.tenant_staff_identity_bindings(company_id,api_client_id,provider_id,local_auth_issuer,local_user_id,actor_user_id,provider_configuration,invitation_id,delivery_id)
  VALUES(d.company_id,d.api_client_id,d.provider_id,d.local_auth_issuer,subject,d.actor_user_id,p_command->'verified_provider',d.invitation_id,d.id) RETURNING * INTO b;
 END IF;
 IF d.status='prepared' THEN UPDATE public.tenant_staff_identity_deliveries SET status='sent',receipt_payload=r,sent_at=now() WHERE id=d.id; END IF;
 UPDATE public.company_invitations SET invited_user_id=d.actor_user_id,metadata=metadata||jsonb_build_object('provider_delivery_status','sent','tenant_staff_delivery_id',d.id),updated_at=now() WHERE id=i.id;
 RETURN jsonb_build_object('actor_user_id',b.actor_user_id,'binding_id',b.id,'binding_version',b.version);
END $function$
$q$, NULL, $q$fn:public.gridex_record_staff_identity_delivery_v1(p_command jsonb)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_record_staff_identity_delivery_v1(jsonb)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_record_staff_identity_delivery_v1(jsonb)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_save_website_application_review_v1(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb)$q$, $q$$q$, $q$3dea090b6c95f7fb6cfa8509509d4ad8$q$, $q$3dea090b6c95f7fb6cfa8509509d4ad8$q$, $q$exact$q$, $q$aee3e882c01e170d4f2580e78e21662e$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_save_website_application_review_v1(p_company_id uuid, p_application_id uuid, p_site jsonb DEFAULT NULL::jsonb, p_metering_point jsonb DEFAULT NULL::jsonb, p_contract jsonb DEFAULT NULL::jsonb, p_application jsonb DEFAULT '{}'::jsonb, p_customer jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_app public.website_customer_applications%rowtype;
  v_site_id uuid;
  v_mp_id uuid;
  v_contract_id uuid;
  v_contract_created boolean := false;
  v_values jsonb;
  v_result jsonb;
begin
  if auth.role() <> 'service_role' then
    raise exception using errcode = '42501', message = 'website_application_review_service_role_required';
  end if;
  if p_company_id is null or p_application_id is null then
    raise exception using errcode = '22023', message = 'website_application_review_payload_invalid';
  end if;

  select * into v_app
    from public.website_customer_applications
   where id = p_application_id and company_id = p_company_id
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'website_application_not_found_for_company';
  end if;

  v_site_id := v_app.customer_site_id;
  v_mp_id := v_app.metering_point_id;
  v_contract_id := v_app.contract_id;

  if v_app.customer_id is not null then
    -- Site: update the linked site, or create it for the application's customer.
    if jsonb_typeof(p_site) = 'object' then
      v_values := p_site || jsonb_build_object('customer_id', v_app.customer_id, 'updated_at', now());
      v_site_id := public.gridex_internal_write_tenant_row_v1(
        'public.customer_sites', p_company_id, v_site_id, v_values,
        array['customer_id','site_name','site_type','status','facility_id','street','postal_code','city','country',
              'grid_owner_id','grid_area_code','price_area_code','resolution_status','facility_data_verified_at',
              'move_in_date','metadata','updated_at']);
    end if;

    -- Metering point: needs a site.
    if jsonb_typeof(p_metering_point) = 'object' and v_site_id is not null then
      v_values := p_metering_point || jsonb_build_object(
        'customer_id', v_app.customer_id, 'site_id', v_site_id, 'customer_site_id', v_site_id, 'updated_at', now());
      v_mp_id := public.gridex_internal_write_tenant_row_v1(
        'public.metering_points', p_company_id, v_mp_id, v_values,
        array['customer_id','site_id','customer_site_id','metering_point_id','meter_point_id','ediel_metering_point_id',
              'anlage_id','site_facility_id','measurement_type','reading_frequency','price_area_code','grid_area_code',
              'facility_data_verified_at','start_date','status','verification_status','onboarding_status',
              'data_quality_status','is_settlement_relevant','metadata','updated_at']);
    end if;

    -- Contract: only when the application has none yet; reuse one already
    -- created for this application (idempotent re-save).
    if v_contract_id is null and jsonb_typeof(p_contract) = 'object' and p_contract->>'mode' = 'existing' then
      -- A matching contract found by the application; it must be this customer's.
      select id into v_contract_id
        from public.customer_contracts
       where id = nullif(p_contract->>'contract_id', '')::uuid
         and company_id = p_company_id
         and customer_id = v_app.customer_id;
      if v_contract_id is null then
        raise exception using errcode = 'P0002', message = 'website_application_contract_not_found_for_customer';
      end if;
    end if;

    if v_contract_id is null and jsonb_typeof(p_contract) = 'object' then
      select id into v_contract_id
        from public.customer_contracts
       where company_id = p_company_id
         and customer_id = v_app.customer_id
         and (website_application_id = v_app.id or metadata->>'application_id' = v_app.id::text)
       order by created_at desc
       limit 1;

      if v_contract_id is null then
        v_values := (p_contract->'payload') || jsonb_build_object(
          'customer_id', v_app.customer_id,
          'site_id', v_site_id, 'customer_site_id', v_site_id,
          'metering_point_id', v_mp_id,
          'website_application_id', v_app.id);
        if p_contract->>'mode' = 'published' then
          -- Bound to the locked public offer through the canonical contract RPC.
          v_result := public.gridex_create_website_customer_contract(
            p_company_id, v_values, nullif(p_contract->>'customer_number', ''));
          v_contract_id := nullif(v_result->'contract'->>'id', '')::uuid;
          if v_contract_id is null then
            raise exception using errcode = 'P0001', message = 'website_contract_rpc_returned_no_id';
          end if;
        elsif p_contract->>'mode' = 'draft' then
          v_contract_id := public.gridex_internal_write_tenant_row_v1(
            'public.customer_contracts', p_company_id, null, v_values,
            array['customer_id','site_id','customer_site_id','metering_point_id','source_type','status','contract_name',
                  'contract_type','starts_at','expected_start_at','requested_start_date','requested_start_mode',
                  'calculated_earliest_start_date','price_area_used','grid_area_code_used','resolution_status',
                  'confirmed_start_date','actual_start_date','agreement_channel','metadata','website_application_id',
                  'updated_at']);
        else
          raise exception using errcode = '22023', message = 'website_application_contract_mode_invalid';
        end if;
        v_contract_created := true;
      end if;
    end if;

    if jsonb_typeof(p_customer) = 'object' then
      perform public.gridex_internal_write_tenant_row_v1(
        'public.customers', p_company_id, v_app.customer_id, p_customer || jsonb_build_object('updated_at', now()),
        array['intake_status','intake_missing_fields','intake_quality_score','intake_warnings','updated_at']);
    end if;
  end if;

  v_values := coalesce(p_application, '{}'::jsonb) || jsonb_build_object(
    'customer_site_id', v_site_id, 'metering_point_id', v_mp_id, 'contract_id', v_contract_id, 'updated_at', now());
  if jsonb_typeof(p_application->'audit_log') = 'array' and jsonb_array_length(p_application->'audit_log') > 0 then
    -- The review's own audit entry (the last one) records the ids actually written.
    v_values := v_values || jsonb_build_object('audit_log', jsonb_set(
      p_application->'audit_log',
      array[(jsonb_array_length(p_application->'audit_log') - 1)::text, 'new_values'],
      coalesce(p_application->'audit_log'->-1->'new_values', '{}'::jsonb) || jsonb_build_object(
        'customer_site_id', v_site_id, 'metering_point_id', v_mp_id, 'contract_id', v_contract_id)));
  end if;
  if jsonb_typeof(p_application->'response_payload') = 'object' then
    -- The API status response carries the same ids the application row does.
    v_values := v_values || jsonb_build_object('response_payload',
      (p_application->'response_payload') || jsonb_build_object(
        'customer_site_id', v_site_id, 'metering_point_id', v_mp_id, 'contract_id', v_contract_id));
  end if;
  perform public.gridex_internal_write_tenant_row_v1(
    'public.website_customer_applications', p_company_id, v_app.id, v_values,
    array['status','payload','response_payload','customer_site_id','metering_point_id','contract_id','missing_fields',
          'blocking_reasons','next_step','requested_start_date','confirmed_start_date','actual_start_date',
          'requested_start_mode','calculated_earliest_start_date','grid_area_code','price_area_code','resolution_status',
          'facility_data_verified_at','warnings','timeline','audit_log','assigned_to','admin_note','updated_at']);

  return jsonb_build_object(
    'ok', true,
    'application_id', v_app.id,
    'customer_site_id', v_site_id,
    'metering_point_id', v_mp_id,
    'contract_id', v_contract_id,
    'contract_created', v_contract_created);
end;
$function$
$q$, NULL, $q$fn:public.gridex_save_website_application_review_v1(p_company_id uuid, p_application_id uuid, p_site jsonb, p_metering_point jsonb, p_contract jsonb, p_application jsonb, p_customer jsonb)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_save_website_application_review_v1(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_save_website_application_review_v1(uuid,uuid,jsonb,jsonb,jsonb,jsonb,jsonb)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)$q$, $q$$q$, $q$50d80d2dc6b515d24c7cb3cfc0130614$q$, $q$50d80d2dc6b515d24c7cb3cfc0130614$q$, $q$exact$q$, $q$e0001f0d9743903bd7fe1e16d4b27511$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_set_metering_billing_gate(p_company_id uuid, p_metering_value_id uuid, p_normalized_value_id uuid, p_gate jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE b jsonb;legal_basis jsonb;planned_move_out boolean:=false;v_close_evidence jsonb;basis_digest text;n public.normalized_metering_values%rowtype;sp public.customer_supply_periods%rowtype;ct public.customer_contracts%rowtype;
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' AND current_user<>'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_company_id IS NULL OR p_metering_value_id IS NULL OR p_normalized_value_id IS NULL OR p_gate IS NULL THEN RAISE EXCEPTION 'billing_gate_scope_required' USING ERRCODE='22023'; END IF;

 IF jsonb_typeof(p_gate->'billing_gate_snapshot')='object' AND ((p_gate->'billing_gate_snapshot')?'administrative_close_basis') THEN
  p_gate:=jsonb_set(p_gate,'{billing_gate_snapshot}',(p_gate->'billing_gate_snapshot')-'administrative_close_basis');
 END IF;
 -- Use the market owner order before any source message lock. One E66
 -- envelope may contain measurements for both active and ended supplies.
 IF p_gate->>'billing_status'='billable' OR p_gate->>'billing_gate_status'='eligible' THEN
  PERFORM gridex_bilateral_prodat.lock_supply_v1();
  PERFORM gridex_regulated_supply.lock_graph_v1();
 END IF;
 PERFORM gridex_billing_source.lock_values_v1(p_company_id,ARRAY[p_normalized_value_id],nullif(p_gate->>'supply_period_id','')::uuid);
 SELECT * INTO n FROM public.normalized_metering_values WHERE company_id=p_company_id AND id=p_normalized_value_id AND source_metering_value_id=p_metering_value_id;
 IF n.id IS NULL THEN RAISE EXCEPTION 'billing_gate_value_scope_mismatch'; END IF;
 IF p_gate->>'billing_status'='billable' OR p_gate->>'billing_gate_status'='eligible' THEN
  b:=gridex_billing_source.basis_v1(p_company_id,n.id);
  IF b->'qualified' IS DISTINCT FROM 'true'::jsonb OR b->'qualityEstablished' IS DISTINCT FROM 'true'::jsonb OR b->'quality' IS DISTINCT FROM 'null'::jsonb
   OR p_gate->>'source_message_id' IS DISTINCT FROM n.source_message_id::text THEN RAISE EXCEPTION 'billing_gate_qualified_final_source_required' USING ERRCODE='23514'; END IF;
  SELECT * INTO sp FROM public.customer_supply_periods WHERE id=(p_gate->>'supply_period_id')::uuid AND company_id=p_company_id FOR SHARE;
  SELECT * INTO ct FROM public.customer_contracts WHERE id=sp.contract_id AND company_id=p_company_id FOR SHARE;

  planned_move_out:=CASE WHEN n.direction='consumption' AND n.quantity_kwh>=0
    AND ct.status='terminated' AND ct.termination_reason='move_out'
    THEN gridex_received_sources.planned_move_out_supply_window_v1(sp,ct,n.period_start,n.period_end)
    ELSE false END;
  IF sp.id IS NULL OR ct.id IS NULL OR NOT (planned_move_out OR coalesce(sp.status IN ('active','confirmed_by_grid_owner') AND ct.status IN ('signed','active'),false)
   OR coalesce(n.direction='consumption' AND n.quantity_kwh>=0 AND gridex_billing_source.ordinary_ended_supply_v1(sp,ct,n.period_start,n.period_end),false))
   OR sp.customer_id IS DISTINCT FROM n.customer_id OR sp.metering_point_id IS DISTINCT FROM n.metering_point_id OR ct.customer_id IS DISTINCT FROM n.customer_id OR ct.metering_point_id IS DISTINCT FROM n.metering_point_id
   OR sp.start_date IS NULL OR (sp.start_date::timestamp AT TIME ZONE 'Europe/Stockholm')>n.period_start
   OR (sp.end_date IS NOT NULL AND ((sp.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<n.period_end)
   OR (coalesce(ct.actual_start_date,ct.actual_start_at,ct.confirmed_start_date,ct.confirmed_start_at,
        ct.grid_owner_confirmed_start_at,ct.ediel_confirmed_start_at,sp.actual_start_date,sp.start_date)::timestamp
       AT TIME ZONE 'Europe/Stockholm')>n.period_start
   OR (nullif(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),'') IS NOT NULL AND ((left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<n.period_end)
   THEN RAISE EXCEPTION 'billing_gate_supply_contract_scope_mismatch' USING ERRCODE='23514'; END IF;
  legal_basis:=gridex_received_sources.billing_supply_basis_v1(p_company_id,sp.id,n.period_start,n.period_end);
  IF legal_basis IS NULL OR legal_basis->'qualified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'billing_gate_qualified_supply_source_required' USING ERRCODE='23514'; END IF;

  IF planned_move_out THEN
   v_close_evidence:=gridex_billing_source.planned_move_out_close_receipt_v1(sp,ct);
   IF v_close_evidence IS NULL THEN RAISE EXCEPTION 'billing_gate_planned_move_out_receipt_required' USING ERRCODE='23514'; END IF;
   basis_digest:=encode(sha256(convert_to(b::text,'UTF8')),'hex');
   INSERT INTO gridex_billing_source.planned_move_out_receipts
     (company_id,normalized_value_id,meter_value_id,source_message_id,supply_period_id,contract_id,source_basis_sha256,supply_source_basis,close_evidence)
   VALUES(p_company_id,n.id,p_metering_value_id,n.source_message_id,sp.id,ct.id,basis_digest,legal_basis,v_close_evidence)
   ON CONFLICT(company_id,normalized_value_id) DO NOTHING;
   IF NOT EXISTS(SELECT FROM gridex_billing_source.planned_move_out_receipts r
    WHERE (r.company_id,r.normalized_value_id,r.meter_value_id,r.source_message_id,r.supply_period_id,r.contract_id,
           r.source_basis_sha256,r.supply_source_basis,r.close_evidence)
          =(p_company_id,n.id,p_metering_value_id,n.source_message_id,sp.id,ct.id,basis_digest,legal_basis,v_close_evidence)) THEN
    RAISE EXCEPTION 'billing_gate_planned_move_out_receipt_conflict' USING ERRCODE='23514';
   END IF;
  END IF;
  p_gate:=p_gate||jsonb_build_object('billing_gate_snapshot',coalesce(p_gate->'billing_gate_snapshot','{}')||jsonb_build_object('source_basis',b,'supply_source_basis',legal_basis));
 END IF;
 RETURN gridex_billing_source.gridex_set_metering_billing_gate_before_source_v2(p_company_id,p_metering_value_id,p_normalized_value_id,p_gate);
END $function$
$q$, NULL, $q$fn:public.gridex_set_metering_billing_gate(p_company_id uuid, p_metering_value_id uuid, p_normalized_value_id uuid, p_gate jsonb)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_transition_customer_application_workflow(uuid,uuid,text,text,text,jsonb,uuid,integer,text)$q$, $q$$q$, $q$3dee9b68c1c281426f704e78847a90e3$q$, $q$3dee9b68c1c281426f704e78847a90e3$q$, $q$exact$q$, $q$2fa861e05c8c4b029146a3989fcc2964$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_transition_customer_application_workflow(p_company_id uuid, p_customer_application_id uuid, p_to_state text, p_event_code text, p_reason_code text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb, p_actor_user_id uuid DEFAULT NULL::uuid, p_expected_version integer DEFAULT NULL::integer, p_idempotency_key text DEFAULT NULL::text)
 RETURNS TABLE(workflow_id uuid, operation_id uuid, state text, workflow_version integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_row public.customer_application_workflows%rowtype;
  v_key text;
begin
  select * into v_row
  from public.customer_application_workflows
  where company_id=p_company_id and customer_application_id=p_customer_application_id
  for update;

  if not found then
    raise exception 'customer_application_workflow_not_found' using errcode='P0002';
  end if;
  if p_expected_version is not null and v_row.workflow_version <> p_expected_version then
    raise exception 'customer_application_workflow_version_conflict' using errcode='40001';
  end if;
  if p_to_state is null or btrim(p_to_state) = '' then
    raise exception 'customer_application_workflow_state_required' using errcode='22023';
  end if;

  if v_row.state in ('completed','cancelled')
     and p_to_state <> v_row.state
     and coalesce(p_event_code,'') <> 'workflow.reopened' then
    raise exception 'customer_application_workflow_terminal' using errcode='23514';
  end if;

  v_key := coalesce(nullif(btrim(p_idempotency_key), ''),
    format('workflow:%s:%s:%s:%s', v_row.id, v_row.workflow_version + 1, p_to_state, coalesce(p_event_code,'transition')));

  if exists (
    select 1 from public.customer_application_workflow_events
    where company_id=p_company_id and idempotency_key=v_key
  ) then
    return query
    select w.id,w.operation_id,w.state,w.workflow_version
    from public.customer_application_workflows w where w.id=v_row.id;
    return;
  end if;

  insert into public.customer_application_workflow_events(
    company_id,workflow_id,customer_application_id,operation_id,from_state,to_state,
    event_code,reason_code,actor_user_id,metadata,idempotency_key
  ) values (
    p_company_id,v_row.id,p_customer_application_id,v_row.operation_id,v_row.state,p_to_state,
    coalesce(nullif(btrim(p_event_code),''),'workflow.transitioned'),nullif(btrim(p_reason_code),''),
    p_actor_user_id,coalesce(p_metadata,'{}'::jsonb),v_key
  ) on conflict (company_id,idempotency_key) do nothing;

  update public.customer_application_workflows workflow
      set state=p_to_state,
          next_action=coalesce(p_metadata->>'next_action',workflow.next_action),
          snapshot=coalesce(workflow.snapshot,'{}'::jsonb) || coalesce(p_metadata,'{}'::jsonb),
          failure_code=case when p_to_state='failed' then coalesce(nullif(btrim(p_reason_code),''),workflow.failure_code) else null end,
          completed_at=case when p_to_state in ('completed','cancelled') then now() else null end,
          last_transition_at=now(),
          workflow_version=workflow.workflow_version+1,
          updated_at=now()
      where workflow.id=v_row.id;

  return query
  select w.id,w.operation_id,w.state,w.workflow_version
  from public.customer_application_workflows w where w.id=v_row.id;
end;
$function$
$q$, NULL, $q$fn:public.gridex_transition_customer_application_workflow(p_company_id uuid, p_customer_application_id uuid, p_to_state text, p_event_code text, p_reason_code text, p_metadata jsonb, p_actor_user_id uuid, p_expected_version integer, p_idempotency_key text)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_transition_customer_application_workflow(uuid,uuid,text,text,text,jsonb,uuid,integer,text)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_transition_customer_application_workflow(uuid,uuid,text,text,text,jsonb,uuid,integer,text)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.gridex_transition_supplier_switch_v1(uuid,uuid,jsonb,jsonb)$q$, $q$$q$, $q$939d4e1744aa12aeb39c6f5d33b01993$q$, $q$939d4e1744aa12aeb39c6f5d33b01993$q$, $q$exact$q$, $q$fd331cf06598dce06ac0a0908a8db4d7$q$, $q$CREATE OR REPLACE FUNCTION public.gridex_transition_supplier_switch_v1(p_company_id uuid, p_request_id uuid, p_patch jsonb, p_event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_before public.supplier_switch_requests%rowtype;
  v_after public.supplier_switch_requests%rowtype;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb) - 'updated_at';
  v_key text;
  v_set text;
  v_allowed constant text[] := array[
    'status', 'requested_start_date', 'confirmed_start_date', 'submitted_at', 'completed_at',
    'failed_at', 'failure_reason', 'external_reference', 'validation_snapshot', 'metadata',
    'lifecycle_blocked', 'lifecycle_block_source', 'lifecycle_block_id', 'pause_reason',
    'paused_at', 'paused_by', 'inbound_z04_message_id', 'updated_by',
    'authorization_document_id', 'power_of_attorney_id', 'operation_id'
  ];
begin
  perform public.gridex_assert_switch_writer_v1(p_company_id);

  select * into v_before
  from public.supplier_switch_requests
  where id = p_request_id and company_id = p_company_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'supplier_switch_not_found_for_tenant';
  end if;

  for v_key in select jsonb_object_keys(v_patch) loop
    if not v_key = any (v_allowed) then
      raise exception using errcode = '22023', message = 'supplier_switch_patch_column_not_allowed', detail = v_key;
    end if;
  end loop;

  -- Only the keys the caller sent are written; identity and tenant columns never move.
  select string_agg(format('%1$I = patch.%1$I', key), ', ')
  into v_set
  from jsonb_object_keys(v_patch) as key;
  v_set := concat_ws(', ', v_set, 'updated_at = now()');

  execute format(
    'update public.supplier_switch_requests target set %s
       from jsonb_populate_record(null::public.supplier_switch_requests, $3) as patch
      where target.id = $1 and target.company_id = $2
      returning target.*',
    v_set
  ) into v_after using p_request_id, p_company_id, v_patch;

  if p_event is not null then
    insert into public.supplier_switch_events (
      switch_request_id, event_type, event_status, message, payload, company_id, created_by
    ) values (
      p_request_id,
      coalesce(p_event->>'event_type', 'status_changed'),
      coalesce(p_event->>'event_status', 'success'),
      p_event->>'message',
      coalesce(p_event->'payload', '{}'::jsonb)
        || jsonb_build_object('previous_status', v_before.status, 'new_status', v_after.status),
      p_company_id,
      nullif(p_event->>'created_by', '')::uuid
    );
  end if;

  return jsonb_build_object('before', to_jsonb(v_before), 'request', to_jsonb(v_after));
end
$function$
$q$, NULL, $q$fn:public.gridex_transition_supplier_switch_v1(p_company_id uuid, p_request_id uuid, p_patch jsonb, p_event jsonb)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.gridex_transition_supplier_switch_v1(uuid,uuid,jsonb,jsonb)$q$, $q$$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$e24b146746f907fa2bb7d414f19f990e$q$, $q$any$q$, NULL, $q$authenticated:EXECUTE,service_role:EXECUTE$q$, NULL, $q$fgr:public.gridex_transition_supplier_switch_v1(uuid,uuid,jsonb,jsonb)$q$]::text[],
    ARRAY[$q$fn$q$, $q$public$q$, $q$public.public_contract_feed_fingerprint_v1(uuid,text,text)$q$, $q$$q$, $q$62d3812fd6cca0cc00874fcdb5221a40$q$, $q$62d3812fd6cca0cc00874fcdb5221a40$q$, $q$exact$q$, $q$d70e39a2dc0b319dfc1e8c47ac5f13b5$q$, $q$CREATE OR REPLACE FUNCTION public.public_contract_feed_fingerprint_v1(p_company_id uuid, p_customer_type text DEFAULT NULL::text, p_channel text DEFAULT 'website'::text)
 RETURNS TABLE(fingerprint text, publication_revision bigint, publication_updated_at timestamp with time zone, stockholm_date date)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  select
    md5(concat_ws(
      ':',
      p_company_id::text,
      p_channel,
      coalesce(p_customer_type,'all'),
      (current_timestamp at time zone 'Europe/Stockholm')::date::text,
      coalesce(r.revision,0)::text,
      coalesce(r.revision_token::text,'initial')
    )) as fingerprint,
    coalesce(r.revision,0)::bigint as publication_revision,
    r.updated_at as publication_updated_at,
    (current_timestamp at time zone 'Europe/Stockholm')::date as stockholm_date
  from (select 1) seed
  left join public.contract_publication_revisions r
    on r.company_id=p_company_id and r.channel=p_channel;
$function$
$q$, NULL, $q$fn:public.public_contract_feed_fingerprint_v1(p_company_id uuid, p_customer_type text, p_channel text)$q$]::text[],
    ARRAY[$q$fgr$q$, $q$public$q$, $q$public.public_contract_feed_fingerprint_v1(uuid,text,text)$q$, $q$$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$892b8ae782c1cda04df3378937694ec0$q$, $q$any$q$, NULL, $q$service_role:EXECUTE$q$, NULL, $q$fgr:public.public_contract_feed_fingerprint_v1(uuid,text,text)$q$]::text[]
  ];
  v_n integer := array_length(v_items, 1);
  v_cur text;
  v_canon text;
  v_hash text;
  v_match boolean;
  v_apply integer[] := '{}';
  v_bad text[] := '{}';
  v_viol text[] := '{}';
  v_cnt bigint;
  v_stmt text;
  v_g text;
  v_have text[];
  v_want text[];
  v_obj text;
  i integer;
BEGIN
  -- 1. Klassificera varje objekt: redan main/mål (no-op), exakt förväntad prodavvikelse (åtgärda) eller okänt (stopp).
  FOR i IN 1 .. v_n LOOP
    v_cur := pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], false);
    v_canon := pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], true);
    v_hash := md5(coalesce(v_canon, '<absent>'));
    CONTINUE WHEN v_hash = v_items[i][5] OR v_hash = v_items[i][6];
    v_cur := translate(v_cur, E'\n\r\t', '   ');
    v_match := CASE v_items[i][7]
      WHEN 'absent' THEN v_cur IS NULL
      WHEN 'exact' THEN v_cur = v_items[i][8]
      WHEN 'prefix' THEN left(v_cur, 200) = v_items[i][8]
      WHEN 'any' THEN true
      ELSE false END;
    IF NOT coalesce(v_match, false) THEN
      v_bad := v_bad || format('%s => %s', v_items[i][11], coalesce(left(v_cur, 240), '<absent>'));
      CONTINUE;
    END IF;
    IF v_items[i][1] = 'polw' THEN
      -- Prod-only-policy: tas bara bort om den gäller någon annan roll än service_role (BYPASSRLS).
      CONTINUE WHEN NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_policy p
         WHERE p.polrelid = format('%I.%I', v_items[i][2], v_items[i][3])::regclass
           AND p.polname = v_items[i][4]
           AND (0 = ANY (p.polroles) OR EXISTS (SELECT 1 FROM unnest(p.polroles) r
                                                 WHERE pg_catalog.pg_get_userbyid(r) <> 'service_role')));
    END IF;
    v_apply := v_apply || i;
  END LOOP;
  IF cardinality(v_bad) > 0 THEN
    RAISE EXCEPTION 'prod_schema_convergence_unexpected_definition (% objekt): %', cardinality(v_bad), array_to_string(v_bad, E'\n');
  END IF;

  -- 2. Åtgärda i ordning. Före varje ny eller skärpt constraint räknas rader som bryter mot
  --    den; sådana objekt hoppas över och hela migreringen avbryts efter loopen med full lista
  --    (transaktionen rullas tillbaka; ingen data ändras).
  FOREACH i IN ARRAY v_apply LOOP
    IF v_items[i][10] IS NOT NULL THEN
      EXECUTE v_items[i][10] INTO v_cnt;
      IF v_cnt <> 0 THEN
        v_viol := v_viol || format('%s: %s rader', v_items[i][11], v_cnt);
        CONTINUE;
      END IF;
    END IF;
    IF v_items[i][1] IN ('rgr', 'fgr') THEN
      v_obj := CASE WHEN v_items[i][1] = 'rgr' THEN format('TABLE %I.%I', v_items[i][2], v_items[i][3])
                    ELSE format('FUNCTION %s', pg_catalog.to_regprocedure(v_items[i][3])::text) END;
      v_have := string_to_array(nullif(pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], true), ''), ',');
      v_want := string_to_array(nullif(v_items[i][9], ''), ',');
      FOREACH v_g IN ARRAY coalesce(v_have, '{}') LOOP
        CONTINUE WHEN v_g = ANY (coalesce(v_want, '{}'));
        EXECUTE format('REVOKE %s ON %s FROM %s', split_part(v_g, ':', 2), v_obj,
                       CASE WHEN split_part(v_g, ':', 1) = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(split_part(v_g, ':', 1)) END);
      END LOOP;
      FOREACH v_g IN ARRAY coalesce(v_want, '{}') LOOP
        CONTINUE WHEN v_g = ANY (coalesce(v_have, '{}'));
        EXECUTE format('GRANT %s ON %s TO %s', split_part(v_g, ':', 2), v_obj,
                       CASE WHEN split_part(v_g, ':', 1) = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(split_part(v_g, ':', 1)) END);
      END LOOP;
    ELSE
      FOREACH v_stmt IN ARRAY string_to_array(v_items[i][9], E'\n;;\n') LOOP
        EXECUTE v_stmt;
      END LOOP;
    END IF;
  END LOOP;

  IF cardinality(v_viol) > 0 THEN
    RAISE EXCEPTION 'prod_schema_convergence_data_violates_constraint: %', array_to_string(v_viol, E'\n');
  END IF;

  -- 3. Efterkontroll: varje åtgärdat objekt ska nu vara exakt main (eller dokumenterat mål).
  FOREACH i IN ARRAY v_apply LOOP
    v_hash := md5(coalesce(pg_temp.gridex_prod_conv_repr(v_items[i][1], v_items[i][2], v_items[i][3], v_items[i][4], true), '<absent>'));
    IF v_hash <> v_items[i][6] THEN
      RAISE EXCEPTION 'prod_schema_convergence_postcondition_failed: %', v_items[i][11];
    END IF;
  END LOOP;
  RAISE NOTICE 'prod_schema_convergence %: % av % objekt åtgärdade', 'function', cardinality(v_apply), v_n;
END
$conv$;

DROP FUNCTION pg_temp.gridex_prod_conv_repr(text, text, text, text, boolean);

RESET lock_timeout;
