-- Sidan Ärenden: alla pågående och lösta ärenden i en lista, byggd på arbetsköns befintliga tabeller.
-- Ingen ny ärendetabell. gridex_case_overview.resolutions är bara kvittot på när och av vem ett ärende löstes.
-- Läsfunktionen körs med den inloggades egna rättigheter. Bolagsgräns, skyddade kunder och spärrade bolag
-- avgörs därför av samma radregler som i dag.
CREATE SCHEMA gridex_case_overview;
REVOKE ALL ON SCHEMA gridex_case_overview FROM PUBLIC;
GRANT USAGE ON SCHEMA gridex_case_overview TO authenticated, service_role;

CREATE TABLE gridex_case_overview.resolutions (
  source text NOT NULL,
  source_id uuid NOT NULL,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  resolved_at timestamptz NOT NULL,
  -- Känd person: den inloggade, eller den som skrevs in i samma ändring.
  resolved_by uuid,
  -- Den som senast stod på ärendet när det löstes av systemet eller utan namngiven person.
  last_editor uuid,
  -- Bara för hinder, som läsaren inte kan läsa själv. Följer hindrets kund när kunder slås ihop.
  customer_id uuid REFERENCES public.customers(id) ON DELETE CASCADE,
  PRIMARY KEY (source, source_id)
);
CREATE INDEX case_resolutions_company_idx ON gridex_case_overview.resolutions (company_id);
CREATE INDEX case_resolutions_customer_idx ON gridex_case_overview.resolutions (customer_id);
ALTER TABLE gridex_case_overview.resolutions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_case_overview.resolutions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON gridex_case_overview.resolutions TO authenticated, service_role;
CREATE POLICY case_resolutions_company_read ON gridex_case_overview.resolutions FOR SELECT TO authenticated
  USING ((SELECT public.gridex_is_current_session_allowed()) AND ((SELECT public.gridex_user_is_platform_admin())
    OR company_id IN (SELECT public.gridex_user_company_ids())));
-- Kvittot syns bara för den som får läsa själva ärendet. En skyddad kunds ärende syns därför inte heller här (R19).
-- Hindertabellen läses bara av servern. Hindrets kvitto prövas därför på kunden, med samma regel som tabellens egen spärr.
CREATE POLICY protected_customer_select_guard ON gridex_case_overview.resolutions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE source
    WHEN 'customer_operation_tasks' THEN EXISTS (SELECT FROM public.customer_operation_tasks x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'customer_info_requests' THEN EXISTS (SELECT FROM public.customer_info_requests x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'customer_cases' THEN EXISTS (SELECT FROM public.customer_cases x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'grid_owner_data_requests' THEN EXISTS (SELECT FROM public.grid_owner_data_requests x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'grid_owner_information_requests' THEN EXISTS (SELECT FROM public.grid_owner_information_requests x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'supplier_switch_requests' THEN EXISTS (SELECT FROM public.supplier_switch_requests x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'customer_blockers' THEN customer_id IS NOT NULL AND customer_id NOT IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))
    ELSE false END);
CREATE POLICY protected_customer_update_guard ON gridex_case_overview.resolutions AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (CASE source
    WHEN 'customer_operation_tasks' THEN EXISTS (SELECT FROM public.customer_operation_tasks x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'customer_info_requests' THEN EXISTS (SELECT FROM public.customer_info_requests x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'customer_cases' THEN EXISTS (SELECT FROM public.customer_cases x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'grid_owner_data_requests' THEN EXISTS (SELECT FROM public.grid_owner_data_requests x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'grid_owner_information_requests' THEN EXISTS (SELECT FROM public.grid_owner_information_requests x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'supplier_switch_requests' THEN EXISTS (SELECT FROM public.supplier_switch_requests x WHERE x.id = source_id AND x.company_id = resolutions.company_id)
    WHEN 'customer_blockers' THEN customer_id IS NOT NULL AND customer_id NOT IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))
    ELSE false END) WITH CHECK (true);

-- Lägen som alltid är avslutade, oavsett tabell. "rejected" och "failed" står inte här: ett nej eller ett fel är inte löst.
CREATE FUNCTION gridex_case_overview.final_v1() RETURNS text[]
  LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT ARRAY['completed','done','resolved','closed','cancelled','cancelled_before_start','skipped','archived','dismissed','answered','replaced']
$$;

-- Samma indelning som lib/operations/actionableStatus.ts, utom att ett nekat ärende är kvar som åtgärd tills det har en uppföljare.
-- Ett okänt läge visas som åtgärd, aldrig som löst.
CREATE FUNCTION gridex_case_overview.tab_v1(p_source text, p_status text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE
    WHEN p_source = 'grid_owner_data_requests' AND p_status = 'received' THEN 'arkiv'
    WHEN p_source = 'ediel_inbound_cases' AND p_status = 'applied' THEN 'arkiv'
    WHEN p_source = 'ediel_inbound_cases' AND p_status = 'approved' THEN 'pagar'
    WHEN p_status = ANY(gridex_case_overview.final_v1()) THEN 'arkiv'
    WHEN p_status IN ('sent','waiting_response','sent_to_grid_owner','waiting_grid_owner_response','waiting_for_contrl',
      'waiting_for_aperak','waiting_for_z02','manual_email_sent','waiting_manual_response','awaiting_external_response',
      'submitted','cancellation_sent','process_waiting') THEN 'vantar'
    WHEN p_status IN ('pending','ready','queued','prepared','accepted','running','in_progress','active','z02_received',
      'ready_to_send_manual_email','manual_email_queued','manual_response_received','manual_response_parsed',
      'response_received','cancellation_requested') THEN 'pagar'
    ELSE 'atgard' END
$$;

CREATE FUNCTION gridex_case_overview.type_v1(p_kind text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE
    WHEN p_kind LIKE 'route\_%' THEN 'ovrigt'
    WHEN p_kind ~ '(withdraw|rescission|confirmed_switch_customer_ended|supplier_switch_cancellation)' THEN 'anger'
    WHEN p_kind ~ '(invoice|billing|underlay|credit|compensation|vat_)' THEN 'faktura'
    WHEN p_kind ~ '(meter_value|metering_value|metering_access|utilts|e66|e73|meter_reading)' THEN 'matvarden'
    WHEN p_kind ~ '(switch|supply_end|supply_reception|termination|move_|onboarding_aborted|binding_period)' THEN 'byte'
    WHEN p_kind ~ '(facility|metering_point|grid_owner|grid_area|site_data|masterdata|customer_data|grid_contract|ai_list|current_supplier)' THEN 'anlaggning'
    WHEN p_kind ~ '(support|portal|contact_customer|customer_contact)' THEN 'kundkontakt'
    ELSE 'ovrigt' END
$$;

-- Kvittot skrivs när ett ärende går från öppet till löst. Öppnas det igen och löses på nytt gäller den nya tiden.
CREATE FUNCTION gridex_case_overview.record_resolution_v1() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := to_jsonb(OLD);
  v_actor uuid := auth.uid();
  v_editor uuid := nullif(v_new->>'updated_by', '')::uuid;
BEGIN
  IF gridex_case_overview.tab_v1(TG_TABLE_NAME, v_new->>'status') = 'arkiv'
    AND gridex_case_overview.tab_v1(TG_TABLE_NAME, v_old->>'status') <> 'arkiv'
    AND v_new->>'company_id' IS NOT NULL THEN
    -- Ett namn som stod kvar från förra gången ärendet löstes räknas inte.
    v_actor := coalesce(v_actor, CASE WHEN v_new->>'resolved_by' IS DISTINCT FROM v_old->>'resolved_by' THEN nullif(v_new->>'resolved_by', '')::uuid END,
      CASE WHEN v_editor IS DISTINCT FROM nullif(v_old->>'updated_by', '')::uuid THEN v_editor END);
    INSERT INTO gridex_case_overview.resolutions(source, source_id, company_id, resolved_at, resolved_by, last_editor, customer_id)
    VALUES (TG_TABLE_NAME, (v_new->>'id')::uuid, (v_new->>'company_id')::uuid, now(), v_actor, v_editor,
      CASE WHEN TG_TABLE_NAME = 'customer_blockers' THEN (v_new->>'customer_id')::uuid END)
    ON CONFLICT (source, source_id) DO UPDATE SET company_id = excluded.company_id, resolved_at = excluded.resolved_at,
      resolved_by = excluded.resolved_by, last_editor = excluded.last_editor, customer_id = excluded.customer_id;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_case_overview.record_resolution_v1() FROM PUBLIC;

CREATE FUNCTION gridex_case_overview.follow_blocker_customer_v1() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  UPDATE gridex_case_overview.resolutions r SET customer_id = NEW.customer_id
    WHERE r.source = 'customer_blockers' AND r.source_id = NEW.id AND r.company_id = NEW.company_id;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_case_overview.follow_blocker_customer_v1() FROM PUBLIC;
CREATE TRIGGER case_overview_blocker_customer AFTER UPDATE OF customer_id ON public.customer_blockers FOR EACH ROW
  WHEN (old.customer_id IS DISTINCT FROM new.customer_id) EXECUTE FUNCTION gridex_case_overview.follow_blocker_customer_v1();

DO $migration$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['customer_operation_tasks','customer_info_requests','customer_cases','grid_owner_data_requests',
    'grid_owner_information_requests','supplier_switch_requests','customer_blockers'] LOOP
    EXECUTE format('CREATE TRIGGER case_overview_resolution AFTER UPDATE OF status ON public.%I FOR EACH ROW
      WHEN (old.status IS DISTINCT FROM new.status) EXECUTE FUNCTION gridex_case_overview.record_resolution_v1()', v_table);
  END LOOP;
END
$migration$;

-- p_filter: tab, type, search, gridOwnerId, from, to (svenska datum), protectedIds (kunder som bara får hittas på helt kundnummer), finalInvoiceWarnDays,
-- part: "oppna" läser bara det som inte är löst, "arkiv" bara det som är löst. Utan part läses båda.
-- p_extra: rader från registrerade ärendekällor i appen (lib/cases/caseSources.ts). "replaces" är en lista med "<tabell>:<id>" som byts ut.
CREATE FUNCTION public.gridex_case_overview_v1(
  p_company_id uuid, p_customer_id uuid, p_sources text[], p_filter jsonb, p_extra jsonb, p_limit integer, p_offset integer
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO '' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_platform boolean := public.gridex_user_is_platform_admin();
  v_tab text := coalesce(p_filter->>'tab', 'atgard');
  v_type text := nullif(p_filter->>'type', '');
  v_search text := lower(nullif(btrim(p_filter->>'search'), ''));
  v_grid_owner uuid := nullif(p_filter->>'gridOwnerId', '')::uuid;
  v_from date := nullif(p_filter->>'from', '')::date;
  v_to date := nullif(p_filter->>'to', '')::date;
  v_protected uuid[] := ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(coalesce(p_filter->'protectedIds', '[]')) x);
  v_part text := nullif(p_filter->>'part', '');
  -- Hur många dagar före sista dagen slutfakturan ska lyftas fram. Bestäms i lib/admin/supplyEndTaskReview.ts.
  v_warn_days integer := (p_filter->>'finalInvoiceWarnDays')::integer;
  v_final text[] := gridex_case_overview.final_v1();
  -- Lägen som kan vara lösta först när uppföljaren eller svaret räknas in.
  v_maybe text[] := ARRAY['failed','rejected','negative_aperak','received','timeout','grid_owner_rejected_request','negative_aperak_received','z02_rejected'];
  v_linked uuid[] := '{}';
  v_result jsonb;
BEGIN
  -- Ett bolag som läsaren inte hör till ger inget svar alls, varken rader eller antal.
  IF p_company_id IS NOT NULL AND NOT v_platform AND NOT EXISTS (SELECT FROM public.gridex_user_company_ids() AS own(id) WHERE own.id = p_company_id) THEN
    RETURN NULL;
  END IF;
  -- Begäran som hör till ett utskick som gick fel. Den behövs även när den är löst, för att utskicket inte ska visas i onödan.
  IF v_part = 'oppna' AND 'outbound_requests' = ANY(p_sources) THEN
    SELECT coalesce(array_agg(x.id), '{}') INTO v_linked FROM public.outbound_requests r
      CROSS JOIN LATERAL unnest(ARRAY[r.source_id, r.grid_owner_information_request_id, r.customer_case_id]) x(id)
      WHERE r.status IN ('failed','waiting_attention','syntax_rejected','application_rejected','functional_rejected','queued','prepared')
        AND (p_company_id IS NULL OR r.company_id = p_company_id) AND (p_customer_id IS NULL OR r.customer_id = p_customer_id) AND x.id IS NOT NULL;
  END IF;
  WITH own AS (
    SELECT 'customer_operation_tasks' AS source, t.id AS source_id, t.company_id, t.customer_id, t.site_id, NULL::uuid AS grid_owner_id,
      NULL::uuid AS operation_id, t.task_type AS kind, NULL::text AS party, t.title,
      -- Svaret har kommit: uppgiften väntar inte längre på någon.
      CASE WHEN t.task_type = 'ediel_ack_overdue' AND EXISTS (SELECT FROM public.gridex_ediel_ack_deadline_task_context_v1 a
        WHERE a.id = t.id AND a.company_id = t.company_id AND a.answered) THEN 'answered' ELSE t.status END AS status,
      CASE WHEN t.task_type = 'final_invoice_pending' AND t.due_at < now() + make_interval(days => v_warn_days) THEN 'critical' ELSE t.priority END AS priority,
      gridex_case_overview.type_v1(t.task_type) AS type, t.created_at, t.updated_at, t.resolved_at, NULL::uuid AS resolved_by, t.due_at,
      t.description AS detail
    FROM public.customer_operation_tasks t
    WHERE 'customer_operation_tasks' = ANY(p_sources) AND (p_company_id IS NULL OR t.company_id = p_company_id)
      AND (p_customer_id IS NULL OR t.customer_id = p_customer_id)
      AND (v_part IS NULL OR (v_part = 'oppna' AND (t.status <> ALL(v_final) OR t.id = ANY(v_linked))) OR (v_part = 'arkiv' AND (t.status = ANY(v_final) OR t.task_type = 'ediel_ack_overdue')))
    UNION ALL
    SELECT 'customer_info_requests', r.id, r.company_id, r.customer_id, r.site_id, r.grid_owner_id, r.operation_id, r.request_type,
      r.target_party_type, NULL,
      -- Ett nekat eller misslyckat ärende är avklarat först när ett nytt av samma slag har skapats efteråt för samma anläggning.
      -- Saknas både plats och mätpunkt vet vi inte vilken anläggning det gäller, och ärendet ligger kvar.
      CASE WHEN r.status IN ('failed','rejected','negative_aperak') AND EXISTS (SELECT FROM public.customer_info_requests n WHERE n.company_id = r.company_id
        AND n.customer_id = r.customer_id AND n.created_at > r.created_at AND n.status NOT IN ('cancelled','cancelled_before_start')
        AND n.request_type = r.request_type AND n.target_party_type IS NOT DISTINCT FROM r.target_party_type
        AND (n.site_id, n.metering_point_id) IS NOT DISTINCT FROM (r.site_id, r.metering_point_id)
        AND coalesce(r.site_id, r.metering_point_id) IS NOT NULL) THEN 'replaced' ELSE r.status END,
      CASE WHEN r.status IN ('missing_authorization','blocked','negative_aperak','route_missing') THEN 'high' ELSE 'normal' END,
      gridex_case_overview.type_v1(r.request_type), r.created_at, r.updated_at, NULL, NULL, NULL, coalesce(r.blocker_reason, r.notes)
    FROM public.customer_info_requests r
    WHERE 'customer_info_requests' = ANY(p_sources) AND (p_company_id IS NULL OR r.company_id = p_company_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND (v_part IS NULL OR (v_part = 'oppna' AND (r.status <> ALL(v_final) OR r.id = ANY(v_linked))) OR (v_part = 'arkiv' AND (r.status = ANY(v_final) OR r.status = ANY(v_maybe))))
    UNION ALL
    SELECT 'grid_owner_data_requests', r.id, r.company_id, r.customer_id, r.site_id, r.grid_owner_id, r.operation_id, r.request_scope,
      'grid_owner', NULL,
      CASE WHEN r.status IN ('failed') AND EXISTS (SELECT FROM public.grid_owner_data_requests n WHERE n.company_id = r.company_id
        AND n.customer_id = r.customer_id AND n.created_at > r.created_at AND n.status NOT IN ('cancelled','cancelled_before_start')
        AND n.request_scope = r.request_scope AND (n.site_id, n.metering_point_id, n.requested_period_start, n.requested_period_end)
          IS NOT DISTINCT FROM (r.site_id, r.metering_point_id, r.requested_period_start, r.requested_period_end)
        AND coalesce(r.site_id, r.metering_point_id) IS NOT NULL) THEN 'replaced' ELSE r.status END,
      CASE WHEN r.status = 'failed' THEN 'high' ELSE 'normal' END,
      gridex_case_overview.type_v1(r.request_scope), r.created_at, r.updated_at,
      CASE WHEN r.status = 'received' THEN r.received_at END, NULL, NULL, coalesce(r.failure_reason, r.notes)
    FROM public.grid_owner_data_requests r
    WHERE 'grid_owner_data_requests' = ANY(p_sources) AND (p_company_id IS NULL OR r.company_id = p_company_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND (v_part IS NULL OR (v_part = 'oppna' AND (r.status <> ALL(v_final) OR r.id = ANY(v_linked))) OR (v_part = 'arkiv' AND (r.status = ANY(v_final) OR r.status = ANY(v_maybe))))
    UNION ALL
    SELECT 'grid_owner_information_requests', r.id, r.company_id, r.customer_id, r.customer_site_id, r.grid_owner_id, r.operation_id,
      r.request_type, 'grid_owner', NULL,
      CASE WHEN r.status IN ('failed','timeout','grid_owner_rejected_request','negative_aperak_received','z02_rejected') AND EXISTS (SELECT FROM public.grid_owner_information_requests n WHERE n.company_id = r.company_id
        AND n.customer_id = r.customer_id AND n.created_at > r.created_at AND n.status NOT IN ('cancelled','cancelled_before_start')
        AND n.request_type = r.request_type AND (n.customer_site_id, n.metering_point_id) IS NOT DISTINCT FROM (r.customer_site_id, r.metering_point_id)
        AND coalesce(r.customer_site_id::text, nullif(btrim(r.metering_point_id), '')) IS NOT NULL) THEN 'replaced'
        WHEN r.status <> ALL(v_final) AND r.dispatch_status = 'failed' THEN 'failed'
        WHEN r.status IN ('draft','ready_to_send') AND r.dispatch_status IN ('queued','sent','waiting_response') THEN r.dispatch_status
        ELSE r.status END,
      'normal', gridex_case_overview.type_v1(r.request_type), r.created_at, r.updated_at,
      CASE WHEN r.status = 'completed' THEN r.completed_at END, NULL, r.due_at, r.dispatch_error_code
    FROM public.grid_owner_information_requests r
    WHERE 'grid_owner_information_requests' = ANY(p_sources) AND (p_company_id IS NULL OR r.company_id = p_company_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND (v_part IS NULL OR (v_part = 'oppna' AND (r.status <> ALL(v_final) OR r.id = ANY(v_linked))) OR (v_part = 'arkiv' AND (r.status = ANY(v_final) OR r.status = ANY(v_maybe))))
    UNION ALL
    SELECT 'supplier_switch_requests', r.id, r.company_id, r.customer_id, r.site_id, r.grid_owner_id, r.operation_id, r.request_type,
      'grid_owner', NULL,
      -- Ett misslyckat eller nekat byte är avklarat när ett nyare byte för samma mätpunkt finns.
      CASE WHEN r.status IN ('failed','rejected') AND EXISTS (SELECT FROM public.supplier_switch_requests n WHERE n.company_id = r.company_id
        AND n.customer_id = r.customer_id AND n.metering_point_id = r.metering_point_id AND n.created_at > r.created_at
        AND n.status NOT IN ('cancelled','cancelled_before_start')) THEN 'replaced'
        ELSE r.status END,
      CASE WHEN r.status IN ('failed','rejected','manual_followup_required') THEN 'high' ELSE 'normal' END, 'byte', r.created_at, r.updated_at,
      CASE WHEN r.status = 'completed' THEN r.completed_at END, NULL, NULL, coalesce(r.failure_reason, r.rejection_reason_text)
    FROM public.supplier_switch_requests r
    WHERE 'supplier_switch_requests' = ANY(p_sources) AND (p_company_id IS NULL OR r.company_id = p_company_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND (v_part IS NULL OR (v_part = 'oppna' AND (r.status <> ALL(v_final) OR r.id = ANY(v_linked))) OR (v_part = 'arkiv' AND (r.status = ANY(v_final) OR r.status = ANY(v_maybe))))
    UNION ALL
    SELECT 'customer_cases', r.id, r.company_id, r.customer_id, r.site_id, NULL, NULL,
      CASE WHEN coalesce(r.source, '') <> 'ediel_inbound_state_machine' AND (r.source LIKE 'tenant\_support\_%' OR r.metadata->'support_case' = 'true')
        THEN 'support' ELSE r.case_type END,
      NULL, r.title, r.status, CASE r.priority WHEN 'urgent' THEN 'critical' ELSE r.priority END,
      CASE WHEN r.case_type = 'withdrawal' THEN 'anger'
        WHEN r.source LIKE 'tenant\_support\_%' OR r.metadata->'support_case' = 'true' OR r.source = 'customer_portal'
          THEN CASE WHEN r.reason_category ILIKE '%faktur%' THEN 'faktura' ELSE 'kundkontakt' END
        ELSE gridex_case_overview.type_v1(r.case_type) END,
      r.created_at, r.updated_at, coalesce(r.resolved_at, r.closed_at), NULL, r.next_action_due_at, r.next_action
    FROM public.customer_cases r
    WHERE 'customer_cases' = ANY(p_sources) AND (r.tenant_visible OR v_platform) AND (p_company_id IS NULL OR r.company_id = p_company_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND (v_part IS NULL OR (v_part = 'oppna' AND (r.status <> ALL(v_final) OR r.id = ANY(v_linked))) OR (v_part = 'arkiv' AND (r.status = ANY(v_final))))
    UNION ALL
    -- Bara superadmin: inkommande meddelanden som någon ska granska. Ett avfärdat meddelande är löst när en person har beslutat det.
    SELECT 'ediel_inbound_cases', r.id, r.company_id, r.customer_id, r.site_id, NULL, NULL, r.case_type, NULL, NULL,
      CASE WHEN r.status = 'rejected' AND r.reviewed_by IS NOT NULL THEN 'dismissed' ELSE r.status END,
      CASE WHEN r.status IN ('failed','rejected') THEN 'high' ELSE 'normal' END,
      gridex_case_overview.type_v1(concat_ws(' ', r.case_type, lower(r.message_family), lower(r.message_code))), r.created_at, r.updated_at,
      coalesce(r.applied_at, r.reviewed_at), r.reviewed_by, NULL, r.failure_reason
    FROM public.ediel_inbound_cases r
    WHERE v_platform AND 'ediel_inbound_cases' = ANY(p_sources) AND (p_company_id IS NULL OR r.company_id = p_company_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND (v_part IS NULL OR (v_part = 'oppna' AND r.status <> 'applied') OR (v_part = 'arkiv' AND r.status IN ('applied','rejected')))
    UNION ALL
    SELECT 'customer_operation_events', r.id, r.company_id, r.customer_id, r.customer_site_id, NULL, r.operation_id, r.event_code, NULL,
      r.title, 'action_required', CASE r.severity WHEN 'critical' THEN 'critical' WHEN 'info' THEN 'normal' ELSE 'high' END,
      gridex_case_overview.type_v1(r.event_code), r.occurred_at, r.occurred_at, NULL, NULL, NULL, r.status
    FROM public.customer_operation_events r
    WHERE 'customer_operation_events' = ANY(p_sources) AND v_part IS DISTINCT FROM 'arkiv' AND r.action_required AND (p_company_id IS NULL OR r.company_id = p_company_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
    UNION ALL
    -- Av automatiska steg visas bara det som behöver en person, och det som en person har granskat klart.
    SELECT 'customer_operation_jobs', r.id, r.company_id, r.customer_id, r.customer_site_id, NULL, r.operation_id, r.job_type, NULL,
      NULL, CASE WHEN r.review_resolved_at IS NOT NULL THEN 'resolved' ELSE r.status END,
      CASE WHEN r.status = 'failed' THEN 'high' ELSE 'normal' END, gridex_case_overview.type_v1(r.job_type), r.created_at, r.updated_at,
      r.review_resolved_at, NULL, r.review_sla_due_at, r.last_error
    FROM public.customer_operation_jobs r
    WHERE 'customer_operation_jobs' = ANY(p_sources) AND (p_company_id IS NULL OR r.company_id = p_company_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND ((r.review_resolved_at IS NOT NULL AND v_part IS DISTINCT FROM 'oppna')
        OR (r.review_resolved_at IS NULL AND v_part IS DISTINCT FROM 'arkiv' AND r.status IN ('needs_review','blocked','delivery_uncertain','failed')))
  ), stuck AS (
    -- Ett utskick som inte kom iväg eller nekades syns när begäran själv inte redan kräver åtgärd eller är löst, och inget nytt utskick har gjorts.
    SELECT 'outbound_requests' AS source, r.id AS source_id, r.company_id, r.customer_id, coalesce(r.site_id, r.customer_site_id) AS site_id,
      r.grid_owner_id, r.operation_id, r.request_type AS kind, 'grid_owner' AS party, NULL::text AS title,
      CASE WHEN r.status LIKE '%\_rejected' THEN 'rejected' ELSE 'failed' END AS status, 'high' AS priority,
      gridex_case_overview.type_v1(r.request_type) AS type, r.created_at, r.updated_at, NULL::timestamptz AS resolved_at, NULL::uuid AS resolved_by,
      NULL::timestamptz AS due_at, r.failure_reason AS detail
    FROM public.outbound_requests r
    WHERE 'outbound_requests' = ANY(p_sources) AND v_part IS DISTINCT FROM 'arkiv'
      AND (r.status IN ('failed','waiting_attention','syntax_rejected','application_rejected','functional_rejected') OR (r.channel_type = 'unresolved' AND r.status IN ('queued','prepared')))
      AND (p_company_id IS NULL OR r.company_id = p_company_id) AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND NOT EXISTS (SELECT FROM public.outbound_requests n WHERE n.company_id = r.company_id AND n.source_id = r.source_id
        AND n.request_type = r.request_type AND n.created_at > r.created_at AND n.status <> 'cancelled')
      AND NOT EXISTS (SELECT FROM own o WHERE o.source_id IN (r.source_id, r.grid_owner_information_request_id, r.customer_case_id)
        AND o.company_id = r.company_id AND gridex_case_overview.tab_v1(o.source, o.status) IN ('atgard','arkiv'))
  ), added AS (
    SELECT x.value->>'source' AS source, x.value->>'id' AS row_key, (x.value->>'companyId')::uuid AS company_id, (x.value->>'customerId')::uuid AS customer_id,
      NULL::uuid AS site_id,
      -- Känner källan inte nätägaren tas den från begäran som raden ersätter.
      coalesce((x.value->>'gridOwnerId')::uuid, (SELECT g.grid_owner_id FROM public.grid_owner_data_requests g WHERE g.id =
        CASE WHEN x.value->'replaces'->>0 LIKE 'grid\_owner\_data\_requests:%' THEN split_part(x.value->'replaces'->>0, ':', 2)::uuid END)) AS grid_owner_id, NULL::uuid AS operation_id, x.value->>'kind' AS kind, NULL::text AS party,
      x.value->>'title' AS title, x.value->>'status' AS status, coalesce(x.value->>'priority', 'normal') AS priority, x.value->>'type' AS type,
      (x.value->>'createdAt')::timestamptz AS created_at, (x.value->>'updatedAt')::timestamptz AS updated_at,
      (x.value->>'resolvedAt')::timestamptz AS resolved_at, (x.value->>'resolvedBy')::uuid AS resolved_by, (x.value->>'dueAt')::timestamptz AS due_at,
      x.value->>'detail' AS detail, x.value AS extra, x.value->>'tab' AS tab, coalesce(x.value->'replaces', '[]') AS replaces
    FROM jsonb_array_elements(coalesce(p_extra, '[]')) x
    WHERE (p_company_id IS NULL OR (x.value->>'companyId')::uuid = p_company_id)
      AND (p_customer_id IS NULL OR (x.value->>'customerId')::uuid = p_customer_id)
  ), united AS (
    SELECT o.source, o.source_id::text AS row_key, o.company_id, o.customer_id, o.site_id, o.grid_owner_id, o.operation_id, o.kind, o.party, o.title,
      o.status, o.priority, o.type, o.created_at, o.updated_at, coalesce(l.resolved_at, o.resolved_at) AS resolved_at,
      CASE WHEN l.source IS NULL THEN o.resolved_by ELSE l.resolved_by END AS resolved_by, l.last_editor, l.source IS NOT NULL AS recorded, o.due_at, o.detail,
      NULL::jsonb AS extra, gridex_case_overview.tab_v1(o.source, o.status) AS tab
    FROM (SELECT * FROM own UNION ALL SELECT * FROM stuck) o
    LEFT JOIN gridex_case_overview.resolutions l ON l.source = o.source AND l.source_id = o.source_id
    WHERE NOT EXISTS (SELECT FROM added a WHERE a.company_id = o.company_id AND a.replaces ? (o.source || ':' || o.source_id::text))
    UNION ALL
    SELECT a.source, a.row_key, a.company_id, a.customer_id, a.site_id, a.grid_owner_id, a.operation_id, a.kind, a.party, a.title, a.status,
      a.priority, a.type, a.created_at, a.updated_at, coalesce(l.resolved_at, a.resolved_at), CASE WHEN l.source IS NULL THEN a.resolved_by ELSE l.resolved_by END, l.last_editor,
      l.source IS NOT NULL, a.due_at, a.detail, a.extra, a.tab
    FROM added a LEFT JOIN gridex_case_overview.resolutions l ON l.source = a.source AND l.source_id::text = a.row_key AND l.company_id = a.company_id
  ), ranked AS (
    SELECT u.*, CASE u.priority WHEN 'critical' THEN 4 WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'low' THEN 1 ELSE 2 END AS rank FROM united u
  ), single AS (
    -- Ett pågående förlopp ger en rad: automatiska steg visas bara när de är det viktigaste som återstår.
    SELECT r.*, CASE WHEN r.operation_id IS NOT NULL AND r.tab = 'atgard' THEN row_number() OVER (
        PARTITION BY r.company_id, r.customer_id, r.operation_id, r.tab
        ORDER BY r.rank DESC, r.source = 'customer_operation_jobs', r.updated_at DESC, r.row_key) ELSE 1 END AS place
    FROM ranked r
  ), base AS MATERIALIZED (
    SELECT s.*, c.customer_number, c.status AS customer_status, coalesce(nullif(btrim(c.company_name), ''), nullif(btrim(c.full_name), ''),
        nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), nullif(btrim(c.email), ''), c.customer_number) AS customer_name,
      c.email AS customer_email, site.facility_id, coalesce(s.grid_owner_id, site.grid_owner_id) AS owner_id,
      (CASE WHEN s.tab = 'arkiv' THEN coalesce(s.resolved_at, s.updated_at) ELSE s.updated_at END) AS moment
    FROM single s
    LEFT JOIN public.customers c ON c.id = s.customer_id AND c.company_id = s.company_id
    LEFT JOIN public.customer_sites site ON site.id = s.site_id AND site.company_id = s.company_id
    WHERE (s.place = 1 OR s.source NOT IN ('customer_operation_events','customer_operation_jobs'))
      -- En kund som läsaren inte får se ger ingen rad. Ett ärende utan kund är bolagets eget.
      AND (s.customer_id IS NULL OR c.id IS NOT NULL) AND s.tab IN ('atgard','pagar','vantar','arkiv')
      AND (v_part IS NULL OR (s.tab = 'arkiv') = (v_part = 'arkiv'))
      AND coalesce(c.source, '') <> 'ediel_portal_test'
      -- En arkiverad kund kan ha en slutfaktura kvar. Bara borttagna kunder döljs.
      AND (s.tab = 'arkiv' OR p_customer_id IS NOT NULL OR coalesce(c.status, '') NOT IN ('deleted','deleted_test_only','pending_deletion'))
  ), filtered AS MATERIALIZED (
    SELECT b.* FROM base b
    WHERE (v_type IS NULL OR b.type = v_type) AND (v_grid_owner IS NULL OR b.owner_id = v_grid_owner)
      AND (v_from IS NULL OR (b.moment AT TIME ZONE 'Europe/Stockholm')::date >= v_from)
      AND (v_to IS NULL OR (b.moment AT TIME ZONE 'Europe/Stockholm')::date <= v_to)
      AND (v_search IS NULL OR lower(b.customer_number) = v_search OR (b.customer_id IS NULL OR b.customer_id <> ALL(v_protected)) AND (
        strpos(lower(concat_ws(' ', b.customer_number, b.customer_name, b.customer_email, b.title)), v_search) > 0
        OR lower(b.facility_id) = v_search))
  ), page AS (
    SELECT f.*, row_number() OVER (ORDER BY CASE WHEN v_tab = 'arkiv' THEN 0 ELSE f.rank END DESC, f.moment DESC NULLS LAST, f.source, f.row_key) AS position
    FROM filtered f WHERE f.tab = v_tab
    ORDER BY position LIMIT least(greatest(coalesce(p_limit, 50), 0), 100) OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'counts', (SELECT jsonb_build_object('atgard', count(*) FILTER (WHERE f.tab = 'atgard'), 'pagar', count(*) FILTER (WHERE f.tab = 'pagar'),
      'vantar', count(*) FILTER (WHERE f.tab = 'vantar'), 'arkiv', count(*) FILTER (WHERE f.tab = 'arkiv')) FROM filtered f),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'source', p.source, 'id', p.row_key, 'company_id', p.company_id, 'bolag', company.name, 'customer_id', p.customer_id,
      'customer_name', p.customer_name, 'customer_number', p.customer_number, 'customer_status', p.customer_status, 'site_id', p.site_id, 'type', p.type, 'tab', p.tab, 'kind', p.kind, 'party', p.party,
      'title', p.title, 'status', p.status, 'priority', p.priority, 'grid_owner_id', p.owner_id,
      'created_at', p.created_at, 'updated_at', p.updated_at, 'due_at', p.due_at,
      'resolved_at', CASE WHEN p.tab = 'arkiv' THEN p.resolved_at END, 'resolved_by', CASE WHEN p.tab = 'arkiv' THEN p.resolved_by END,
      'last_editor', CASE WHEN p.tab = 'arkiv' THEN p.last_editor END, 'recorded', p.recorded, 'extra', p.extra,
      'ref', CASE WHEN p.source = 'ediel_inbound_cases' THEN (SELECT i.ediel_message_id FROM public.ediel_inbound_cases i WHERE i.id::text = p.row_key) END,
      -- Texterna skrivs om till vanliga ord i appen. Råa fel från automatiska steg och utskick lämnas bara till superadmin.
      'message', CASE WHEN v_platform OR p.source IN ('supplier_switch_requests','grid_owner_data_requests','customer_operation_tasks','customer_cases') THEN p.detail END) ORDER BY p.position)
      FROM page p LEFT JOIN public.companies company ON company.id = p.company_id), '[]'),
    -- Bara id. Gemensamma nätägare syns inte för bolagets roll, så appen slår upp namnen för just dessa id.
    'gridOwners', coalesce((SELECT jsonb_agg(DISTINCT b.owner_id) FROM base b WHERE b.owner_id IS NOT NULL), '[]'),
    'companyId', (SELECT b.company_id FROM base b LIMIT 1)
  ) INTO v_result;
  RETURN v_result;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_case_overview_v1(uuid, uuid, text[], jsonb, jsonb, integer, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_case_overview_v1(uuid, uuid, text[], jsonb, jsonb, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION gridex_case_overview.final_v1(), gridex_case_overview.tab_v1(text, text), gridex_case_overview.type_v1(text) TO authenticated, service_role;
