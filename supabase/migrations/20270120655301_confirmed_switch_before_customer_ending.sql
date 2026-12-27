-- En kund med ett bekräftat byte som ännu inte har börjat får inte avslutas av misstag. Bytet återtas först, eller så anger en
-- behörig person en orsak. Då står bytet kvar som bekräftat och får ett brådskande ärende. Det blir aldrig misslyckat.
-- Ett byte som redan har börjat stoppar inget: leveransen avslutas på det vanliga sättet. Inget skickas härifrån.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $guard$ BEGIN
  IF EXISTS(SELECT FROM (VALUES
      ('public.gridex_archive_customer_v1(uuid,uuid,uuid,text)','ea3933e0dc4930e9ced0c64e9b01308ae7b99b12997bc6366ac2135494881a78'),
      ('public.gridex_close_customer_lifecycle_v1(uuid,uuid,uuid,text,date,text,text,boolean)','1ac0251af2d1b674ed1ef07176af57a7e337954cbcb74f33886a7041064d045a'),
      ('public.gridex_register_customer_lifecycle_decision_v1(uuid,uuid,uuid,text,text,uuid,timestamptz,text)','c4fd4fbaf8697872ff0906f2ba987ba835bac26cf07559438f03846832f4124f')) expected(signature,hash)
    LEFT JOIN pg_catalog.pg_proc p ON p.oid=pg_catalog.to_regprocedure(expected.signature)
    WHERE encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') IS DISTINCT FROM expected.hash) THEN
    RAISE EXCEPTION 'customer_ending_prerequisite_changed' USING ERRCODE='55000';
  END IF;
END $guard$;

-- Kundens bekräftade byten som börjar senare än i dag, svensk tid. Ett byte utan startdatum räknas också.
CREATE FUNCTION public.gridex_confirmed_switch_ahead_v1(p_company_id uuid, p_customer_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='customer_lifecycle_service_role_required'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'startDate',coalesce(r.confirmed_start_date,r.requested_start_date),
      'siteId',r.site_id,'meteringPointId',r.metering_point_id) ORDER BY coalesce(r.confirmed_start_date,r.requested_start_date),r.id),'[]'::jsonb)
    FROM public.supplier_switch_requests r
    WHERE r.company_id=p_company_id AND r.customer_id=p_customer_id
      AND (r.status IN ('accepted','completed') OR (r.status IN ('cancellation_requested','cancellation_sent') AND r.confirmed_start_date IS NOT NULL))
      AND coalesce(r.confirmed_start_date,r.requested_start_date,'infinity'::date)>(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
END $$;
REVOKE ALL ON FUNCTION public.gridex_confirmed_switch_ahead_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_confirmed_switch_ahead_v1(uuid, uuid) TO service_role;

-- Körs i samma transaktion som avslutet. Svarar med de byten som ska stå kvar, eller stoppar avslutet.
CREATE FUNCTION public.gridex_check_confirmed_switch_before_ending_v1(p_company_id uuid, p_customer_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_ahead jsonb; v_keep jsonb:=nullif(current_setting('gridex.keep_confirmed_switch',true),'')::jsonb;
BEGIN
  -- Ett svar från nätägaren som sparas samtidigt väntar tills avslutet är klart.
  PERFORM 1 FROM public.supplier_switch_requests r WHERE r.company_id=p_company_id AND r.customer_id=p_customer_id ORDER BY r.id FOR UPDATE;
  v_ahead:=public.gridex_confirmed_switch_ahead_v1(p_company_id,p_customer_id);
  IF v_ahead='[]'::jsonb THEN RETURN v_ahead; END IF;
  IF v_keep->>'customerId' IS DISTINCT FROM p_customer_id::text OR coalesce(btrim(v_keep->>'reason'),'')='' THEN
    RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='customer_confirmed_switch_ahead',DETAIL=v_ahead::text;
  END IF;
  RETURN v_ahead;
END $$;
REVOKE ALL ON FUNCTION public.gridex_check_confirmed_switch_before_ending_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_open_confirmed_switch_case_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_switches jsonb) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,due_at,metadata,created_by,updated_by)
  SELECT p_company_id,p_customer_id,(s->>'siteId')::uuid,(s->>'meteringPointId')::uuid,'confirmed_switch_customer_ended','open','critical',
    'Återta det bekräftade bytet i dag',
    'Kunden är avslutad, men leverantörsbytet är bekräftat av nätägaren och börjar '||coalesce(s->>'startDate','ett datum som saknas')
      ||'. Återta bytet innan det börjar. Annars börjar leveransen. Orsak till avslutet: '||(nullif(current_setting('gridex.keep_confirmed_switch',true),'')::jsonb->>'reason'),
    now(),jsonb_build_object('switchRequestId',s->>'id','startDate',s->>'startDate','reason',nullif(current_setting('gridex.keep_confirmed_switch',true),'')::jsonb->>'reason'),
    p_actor_user_id,p_actor_user_id
  FROM jsonb_array_elements(p_switches) s
$$;
REVOKE ALL ON FUNCTION public.gridex_open_confirmed_switch_case_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- En behörig person avslutar kunden trots det bekräftade bytet och skriver varför.
CREATE FUNCTION public.gridex_end_customer_keep_switch_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_switch_reason text, p_ended_by text, p_mode text, p_reason text, p_move_out_date date DEFAULT NULL::date, p_note text DEFAULT NULL::text, p_create_follow_up_task boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_result jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='customer_lifecycle_service_role_required'; END IF;
  IF length(btrim(coalesce(p_switch_reason,'')))<5 OR length(p_switch_reason)>1000 OR p_mode IS NULL OR p_mode NOT IN ('terminate','move_out','archive') THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='customer_lifecycle_payload_invalid';
  END IF;
  IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'switching.write') IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='customer_confirmed_switch_permission_denied';
  END IF;
  PERFORM set_config('gridex.keep_confirmed_switch',jsonb_build_object('customerId',p_customer_id,'reason',btrim(p_switch_reason))::text,true);
  IF p_ended_by IN ('customer','switch') AND p_mode<>'move_out' THEN
    v_result:=public.gridex_end_customer_on_request_v1(p_company_id,p_customer_id,p_actor_user_id,p_ended_by,p_mode,p_reason,p_move_out_date,p_note,p_create_follow_up_task);
  ELSIF p_mode='archive' THEN v_result:=public.gridex_archive_customer_v1(p_company_id,p_customer_id,p_actor_user_id,p_reason);
  ELSE v_result:=public.gridex_close_customer_lifecycle_v1(p_company_id,p_customer_id,p_actor_user_id,p_mode,p_move_out_date,p_reason,p_note,p_create_follow_up_task); END IF;
  PERFORM set_config('gridex.keep_confirmed_switch','',true);
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.gridex_end_customer_keep_switch_v1(uuid, uuid, uuid, text, text, text, text, date, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_end_customer_keep_switch_v1(uuid, uuid, uuid, text, text, text, text, date, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_archive_customer_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_customer public.customers%rowtype;
  v_after public.customers%rowtype;
  v_reason text := coalesce(nullif(btrim(p_reason), ''), 'Arkiverad via kundkort.');
  v_now timestamptz := now();
  v_contract record;
  v_sites integer := 0;
  v_points integer := 0;
  v_contracts integer := 0;
  v_switch_ids uuid[] := '{}';
  v_kept jsonb;
begin
  if auth.role() <> 'service_role' then
    raise exception using errcode = '42501', message = 'customer_archive_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'customer_archive_payload_invalid';
  end if;

  select * into v_customer
  from public.customers
  where id = p_customer_id and company_id = p_company_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'customer_not_found_for_tenant';
  end if;

  if v_customer.status = 'archived' then
    return jsonb_build_object('customer', to_jsonb(v_customer), 'already_archived', true);
  end if;
  v_kept := public.gridex_check_confirmed_switch_before_ending_v1(p_company_id, p_customer_id);

  update public.customers
  set status = 'archived',
      archived_at = v_now,
      archived_by = p_actor_user_id,
      archive_reason = v_reason,
      updated_at = v_now
  where id = p_customer_id and company_id = p_company_id
  returning * into v_after;

  update public.customer_sites
  set status = 'closed', closed_at = v_now, closed_reason = v_reason, updated_at = v_now
  where company_id = p_company_id and customer_id = p_customer_id;
  get diagnostics v_sites = row_count;

  update public.metering_points mp
  set status = 'closed', closed_at = v_now, closed_reason = v_reason, updated_at = v_now
  where mp.company_id = p_company_id
    and (mp.customer_id = p_customer_id
      or mp.site_id in (
        select s.id from public.customer_sites s
        where s.company_id = p_company_id and s.customer_id = p_customer_id));
  get diagnostics v_points = row_count;

  for v_contract in
    select c.id
    from public.customer_contracts c
    where c.company_id = p_company_id
      and c.customer_id = p_customer_id
      and c.status in ('draft', 'pending_signature', 'signature_failed', 'signed', 'active')
    order by c.id
  loop
    perform public.gridex_record_customer_contract_event_v1(
      p_company_id,
      v_contract.id,
      p_customer_id,
      'cancelled',
      v_now,
      'Avtalet avslutades när kunden arkiverades.',
      jsonb_build_object(
        'ends_at', to_char(v_now at time zone 'UTC', 'YYYY-MM-DD'),
        'termination_notice_date', v_now,
        'termination_reason', 'other',
        'rejected_reason', v_reason
      ),
      p_actor_user_id,
      null,
      'customer-archive:' || p_customer_id::text || ':' || v_contract.id::text
    );
    v_contracts := v_contracts + 1;
  end loop;

  with failed as (
    update public.supplier_switch_requests
    set status = 'failed', failed_at = v_now, failure_reason = v_reason, updated_at = v_now
    where company_id = p_company_id
      and customer_id = p_customer_id
      and status in ('draft', 'queued', 'submitted',
        'cancellation_requested', 'cancellation_sent', 'manual_followup_required')
      -- Ett bekräftat byte gäller hos nätägaren och blir aldrig misslyckat här.
      and not (status in ('cancellation_requested', 'cancellation_sent') and confirmed_start_date is not null)
    returning id
  )
  select coalesce(array_agg(id order by id), '{}') into v_switch_ids from failed;
  perform public.gridex_open_confirmed_switch_case_v1(p_company_id, p_customer_id, p_actor_user_id, v_kept);

  insert into public.audit_logs (
    actor_user_id, company_id, entity_type, entity_id, action,
    old_values, new_values, metadata, previous_status, new_status
  ) values (
    p_actor_user_id, p_company_id, 'customer', p_customer_id::text, 'customer.archived',
    to_jsonb(v_customer), to_jsonb(v_after),
    jsonb_build_object(
      'label', 'Arkiverade kund',
      'reason', v_reason,
      'retainedData', true,
      'hardDelete', false,
      'closedSites', v_sites,
      'closedMeteringPoints', v_points,
      'cancelledContracts', v_contracts,
      'failedSwitchRequests', coalesce(array_length(v_switch_ids, 1), 0),
      'keptConfirmedSwitches', v_kept,
      'source', 'gridex_archive_customer_v1'
    ),
    v_customer.status, 'archived'
  );

  return jsonb_build_object(
    'customer', to_jsonb(v_after),
    'already_archived', false,
    'closed_sites', v_sites,
    'closed_metering_points', v_points,
    'cancelled_contracts', v_contracts,
    'failed_switch_request_ids', to_jsonb(v_switch_ids)
  );
end
$$;

CREATE OR REPLACE FUNCTION public.gridex_close_customer_lifecycle_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_mode text, p_move_out_date date, p_reason text, p_note text, p_create_follow_up_task boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
    AS $$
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
  v_kept jsonb;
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
  v_kept := public.gridex_check_confirmed_switch_before_ending_v1(p_company_id, p_customer_id);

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
      -- Ett bekräftat byte gäller hos nätägaren och blir aldrig misslyckat här.
      and status in ('draft', 'queued', 'submitted')
    returning id
  )
  select coalesce(array_agg(id order by id), '{}') into v_switch_ids from failed;

  -- Open work for the customer is cancelled before the follow-up tasks are created.
  update public.customer_operation_tasks
  set status = 'cancelled', resolved_at = v_now, updated_by = p_actor_user_id
  where company_id = p_company_id
    and customer_id = p_customer_id
    and task_type is distinct from 'ediel_actor_test_watch'
    and status in ('open', 'in_progress', 'blocked');
  perform public.gridex_open_confirmed_switch_case_v1(p_company_id, p_customer_id, p_actor_user_id, v_kept);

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
      'keptConfirmedSwitches', v_kept,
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
$$;

CREATE OR REPLACE FUNCTION public.gridex_register_customer_lifecycle_decision_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_decision_type text, p_scope_type text, p_scope_id uuid, p_received_at timestamp with time zone, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_hold jsonb; v_result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='lifecycle_decision_service_role_required'; END IF;
 IF p_decision_type='withdrawal' THEN PERFORM set_config('gridex.customer_asked_to_end',p_customer_id::text,true);
  -- Kundens ånger får aldrig stoppas. Ett bekräftat byte står kvar och får ett brådskande ärende.
  PERFORM set_config('gridex.keep_confirmed_switch',jsonb_build_object('customerId',p_customer_id,'reason',coalesce(nullif(btrim(p_reason),''),'Kunden har ångrat sig.'))::text,true);
 ELSIF EXISTS(SELECT FROM public.customer_contracts c WHERE c.company_id=p_company_id AND c.customer_id=p_customer_id AND c.status IN ('signed','active') AND (p_scope_type IS DISTINCT FROM 'contract' OR c.id=p_scope_id)) THEN
  v_hold:=gridex_ediel_readiness.new_business_hold_v1(p_company_id,p_customer_id,'contract_terminate_by_company');
  IF v_hold IS NOT NULL THEN PERFORM gridex_ediel_readiness.raise_new_business_hold_v1(v_hold); END IF;
 END IF;
 v_result:=public.gridex_register_customer_decision_before_new_business_v1(p_company_id,p_customer_id,p_actor_user_id,p_decision_type,p_scope_type,p_scope_id,p_received_at,p_reason);
 PERFORM set_config('gridex.customer_asked_to_end','',true);
 PERFORM set_config('gridex.keep_confirmed_switch','',true);
 RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.gridex_archive_customer_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_archive_customer_v1(uuid,uuid,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_close_customer_lifecycle_v1(uuid,uuid,uuid,text,date,text,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_close_customer_lifecycle_v1(uuid,uuid,uuid,text,date,text,text,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_register_customer_lifecycle_decision_v1(uuid,uuid,uuid,text,text,uuid,timestamptz,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_register_customer_lifecycle_decision_v1(uuid,uuid,uuid,text,text,uuid,timestamptz,text) TO service_role;
COMMIT;
