-- SV.07, NY.47, J03, T26 (från 2027-01-01) och NY.13, T17 (gäller nu): när bolaget säger upp ett avtal
-- om uttag är uppsägningen antingen en hävning eller en annan uppsägning.
-- Hävning: Z08H sänds samma dag som avtalet sägs upp. Dagen efter sänds den bara om en behörig person
-- skriver varför. Efter hävningsdagen sänds den aldrig. Uppgiften stängs av positivt APERAK.
-- Annan uppsägning: skriftlig anmälan till nätföretaget samma dag, på en godkänd kontaktväg. Ingen Z08.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Uppsägningens slag och villkoren för hävning
-- ---------------------------------------------------------------------------

-- Prövningen av klagomål och tvist (C01/C05) för en uppsägning. Den görs på uppsägningsdagen och gäller den dag
-- åtgärden får verkan: vid hävning dygnet efter sista leveransdagen, samma dag som mandatet för Z08H börjar
-- gälla, annars uppsägningsdagen. Då räcker en prövning för registrering, köning och sändning samma dag.
-- Den strängare regeln av de två dagarna gäller. Klagomål, tvist, betalning och ärenden efter prövningen
-- stoppar som tidigare.
-- Samma tidpunkt som prövningen räknas som efter. Allt utom de två dagarna är som gridex_complaint_block_gaps_v1 efter
-- 20261227600000. v1 ändras inte här: den migreringen har ett högre nummer men är redan körd i drift.
CREATE FUNCTION public.gridex_complaint_block_gaps_v2(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_metering_point_id uuid,
  p_assessed_on date, p_action_on date, p_matter text) RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_rule constant text := CASE WHEN greatest(p_assessed_on, p_action_on) < DATE '2027-01-01' THEN 'C01' ELSE 'C05' END;
  v_count integer;
  r public.customer_disconnection_reviews%ROWTYPE;
  v_gaps text[] := '{}';
BEGIN
  IF p_company_id IS NULL OR p_customer_id IS NULL OR p_contract_id IS NULL OR p_metering_point_id IS NULL OR p_assessed_on IS NULL OR p_action_on IS NULL THEN
    RETURN ARRAY[v_rule || '_provning_saknas'];
  END IF;
  SELECT count(*) INTO v_count FROM public.customer_disconnection_reviews x
   WHERE x.company_id = p_company_id AND x.customer_id = p_customer_id AND x.contract_id = p_contract_id
     AND x.metering_point_id = p_metering_point_id AND x.superseded_at IS NULL;
  IF v_count = 0 THEN RETURN ARRAY[v_rule || '_provning_saknas']; END IF;
  IF v_count > 1 THEN RETURN ARRAY['flera_oppna_avbrottsprovningar']; END IF;
  SELECT * INTO r FROM public.customer_disconnection_reviews x
   WHERE x.company_id = p_company_id AND x.customer_id = p_customer_id AND x.contract_id = p_contract_id
     AND x.metering_point_id = p_metering_point_id AND x.superseded_at IS NULL;
  IF r.action_on IS DISTINCT FROM p_action_on OR r.action_rule IS DISTINCT FROM v_rule THEN
    RETURN ARRAY[v_rule || '_provning_avser_annan_atgardsdag'];
  END IF;
  IF r.assessed_on IS DISTINCT FROM p_assessed_on THEN RETURN ARRAY[v_rule || '_provning_inaktuell']; END IF;
  IF r.applicable_law_reviewed IS NOT TRUE OR btrim(coalesce(r.source, '')) = '' OR r.created_by IS NULL THEN
    RETURN ARRAY[v_rule || '_provning_ofullstandig'];
  END IF;
  IF r.matter IS DISTINCT FROM p_matter THEN RETURN ARRAY[v_rule || '_provning_avser_annan_omstandighet']; END IF;
  -- Samma efterhandskontroll som Z08H (lib/customer-legal/disconnectionReview.ts): en status som
  -- ändrar fordran för avtalet eller utan avtal, eller ett kundärende för kunden som skapats,
  -- ändrats eller fått en händelse efter prövningen, kräver en ny prövning.
  IF EXISTS (SELECT 1 FROM public.invoice_export_items i
      WHERE i.company_id = p_company_id AND i.customer_id = p_customer_id
        AND (i.customer_contract_id IS NULL OR i.customer_contract_id = p_contract_id) AND i.updated_at >= r.created_at
        AND (i.provider_status IN ('partially_paid', 'paid', 'credited', 'cancelled', 'disputed')
          OR i.status IN ('cancelled', 'credited', 'disputed')))
    OR EXISTS (SELECT 1 FROM public.customer_invoices i
      WHERE i.company_id = p_company_id AND i.customer_id = p_customer_id
        AND coalesce(i.customer_contract_id, i.contract_id, p_contract_id) = p_contract_id AND i.updated_at >= r.created_at
        AND i.status IN ('paid', 'cancelled', 'credited')) THEN
    v_gaps := v_gaps || 'betalningsstatus_andrad_efter_provning'::text;
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_cases c WHERE c.company_id = p_company_id AND c.customer_id = p_customer_id
        AND (c.created_at >= r.created_at OR c.updated_at >= r.created_at))
    OR EXISTS (SELECT 1 FROM public.customer_case_events e WHERE e.company_id = p_company_id AND e.customer_id = p_customer_id
        AND e.created_at >= r.created_at)
    OR EXISTS (SELECT 1 FROM public.audit_logs a JOIN public.customer_cases c
          ON c.company_id = p_company_id AND c.customer_id = p_customer_id AND a.entity_id = c.id::text
        WHERE a.company_id = p_company_id AND a.entity_type = 'customer_cases' AND a.created_at >= r.created_at) THEN
    v_gaps := v_gaps || 'kundarende_efter_provning'::text;
  END IF;
  IF r.complaint = 'unanswered' AND NOT r.complaint_abuse_established THEN v_gaps := v_gaps || (v_rule || '_klagomal_obesvarat'); END IF;
  IF r.resolution = 'pending' AND NOT r.resolution_abuse_established THEN v_gaps := v_gaps || (v_rule || '_tvistlosning_pagar'); END IF;
  IF cardinality(v_gaps) = 0 AND r.decision IS DISTINCT FROM 'proceed' THEN v_gaps := ARRAY['manuellt_beslut_saknas']; END IF;
  RETURN v_gaps;
END;
$$;

-- NY.13: ett anvisat avtal får inte hävas, och efter en frånkoppling ska sex månader ha gått. Tiden räknas från den
-- bekräftade frånkopplingsdagen, inte från begäran. En anvisad leverans som börjar efter uppsägningen är en annan leverans. Saknas dagen går det inte att veta, och då stoppas hävningen.
CREATE FUNCTION public.gridex_rescission_bars_v1(p_company_id uuid, p_customer_id uuid, p_metering_point_id uuid, p_day date,
  p_disconnection_requested boolean, p_disconnected_on date) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN EXISTS (SELECT 1 FROM public.customer_supply_periods p WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id
        AND p.metering_point_id = p_metering_point_id AND p.source_process = 'assigned_supply' AND p.source_end_message_id IS NULL
        AND p.status IN ('active','confirmed_by_grid_owner') AND coalesce(p.actual_start_date, p.start_date) <= p_day AND (p.end_date IS NULL OR p.end_date >= p_day)) THEN 'NY13_anvisat_avtal' END,
    CASE WHEN p_disconnection_requested AND p_disconnected_on IS NULL THEN 'NY13_franskopplingsdag_saknas'
      WHEN p_disconnection_requested AND (p_disconnected_on + interval '6 months')::date > p_day THEN 'NY13_franskoppling_under_sex_manader' END
  ], NULL)
$$;

-- Uppgiftens text följer slaget. Tiden för sen anmälan ligger i due_at; texten hittar inte på någon slutminut.
CREATE FUNCTION public.gridex_termination_notice_text_v1(p_task public.customer_operation_tasks, p_kind text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT CASE p_kind WHEN 'rescission' THEN jsonb_build_object(
      'title', 'Hävning: granska och sänd Z08H i dag',
      'description', format('Leverantören hävde uttagsavtalet %s den %s svensk tid. Sista leveransdagen är %s. Z08H sänds till %s (Ediel-ID %s) samma dag som avtalet hävdes. Arkivera beslutet och låt en annan behörig person godkänna det. Uppgiften stängs när nätföretaget har svarat med positivt APERAK.',
        p_task.metadata ->> 'contractId', x.terminated, p_task.metadata ->> 'supplyEndOn', x.owner, x.ediel))
    ELSE jsonb_build_object(
      'title', 'Anmäl uppsägningen skriftligt till nätföretaget i dag',
      'description', format('Leverantören sade upp uttagsavtalet %s den %s svensk tid. Anmäl uppsägningen skriftligt till %s (Ediel-ID %s) samma dag, till den kontaktväg som är godkänd för nätföretaget. Spara tid, mottagare och innehåll. Ingen Z-kod används. Ett internt köbesked räcker inte.',
        p_task.metadata ->> 'contractId', x.terminated, x.owner, x.ediel)) END
  FROM (SELECT to_char((p_task.metadata ->> 'terminatedAt')::timestamptz AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI') AS terminated,
    coalesce(p_task.metadata ->> 'gridOwnerName', 'nätföretaget') AS owner, coalesce(p_task.metadata ->> 'gridOwnerEdielId', 'saknas') AS ediel) x
$$;

-- Skriver slaget på händelsen och på uppgiften. Prövar villkoren för hävning. Mandatet för Z08H är bundet
-- till händelsens innehåll, så en rättelse gör att ett redan godkänt mandat slutar gälla.
CREATE FUNCTION public.gridex_apply_termination_kind_v1(p_company_id uuid, p_event_id uuid, p_kind text, p_supply_end_on date,
  p_disconnection_requested boolean, p_disconnected_on date, p_disconnection_source text, p_actor_user_id uuid, p_at timestamp with time zone) RETURNS public.customer_contract_events
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_event public.customer_contract_events%ROWTYPE;
  v_task public.customer_operation_tasks%ROWTYPE;
  v_today date := (p_at AT TIME ZONE 'Europe/Stockholm')::date;
  v_source text := nullif(btrim(p_disconnection_source), '');
  v_day date;
  v_bars text[];
  v_facts jsonb;
  v_text jsonb;
  v_closed boolean;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('rescission','other') THEN
    RAISE EXCEPTION 'supplier_termination_kind_required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO STRICT v_event FROM public.customer_contract_events e WHERE e.company_id = p_company_id AND e.id = p_event_id
    AND e.event_type = 'supplier_termination_withdrawal' FOR UPDATE;
  v_day := (v_event.happened_at AT TIME ZONE 'Europe/Stockholm')::date;
  IF p_kind = 'rescission' THEN
    IF p_supply_end_on IS NULL THEN
      RAISE EXCEPTION 'supplier_termination_end_required' USING ERRCODE = '22023';
    END IF;
    IF p_supply_end_on < greatest(v_today, v_day) THEN
      RAISE EXCEPTION 'supplier_termination_end_in_past' USING ERRCODE = '22023';
    END IF;
    IF p_disconnection_requested IS NULL OR NOT p_disconnection_requested AND (p_disconnected_on IS NOT NULL OR v_source IS NOT NULL) THEN
      RAISE EXCEPTION 'supplier_termination_disconnection_answer_required' USING ERRCODE = '22023';
    END IF;
    IF p_disconnection_requested AND (p_disconnected_on IS NULL OR p_disconnected_on > v_today OR v_source IS NULL OR length(v_source) > 300) THEN
      RAISE EXCEPTION 'supplier_termination_disconnection_day_required' USING ERRCODE = '22023';
    END IF;
    v_bars := public.gridex_rescission_bars_v1(p_company_id, v_event.customer_id, (v_event.metadata ->> 'meteringPointId')::uuid, v_day,
      p_disconnection_requested, p_disconnected_on);
    IF cardinality(v_bars) > 0 THEN
      RAISE EXCEPTION 'supplier_termination_blocked:%', array_to_string(v_bars, ',') USING ERRCODE = '23514';
    END IF;
  ELSIF p_supply_end_on < v_day THEN
    RAISE EXCEPTION 'supplier_termination_invalid_input' USING ERRCODE = '22023';
  END IF;
  v_facts := jsonb_build_object('termination_kind', p_kind, 'supplyEndOn', p_supply_end_on,
    'disconnectionRequested', CASE WHEN p_kind = 'rescission' THEN p_disconnection_requested END,
    'disconnectedOn', CASE WHEN p_kind = 'rescission' THEN p_disconnected_on END,
    'disconnectionSource', CASE WHEN p_kind = 'rescission' THEN v_source END,
    'terminationKindSetBy', p_actor_user_id, 'terminationKindSetAt', p_at);
  UPDATE public.customer_contract_events e SET metadata = e.metadata || v_facts WHERE e.company_id = p_company_id AND e.id = v_event.id
    RETURNING * INTO v_event;
  SELECT * INTO v_task FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'grid_termination_notice'
    AND t.metadata ->> 'eventId' = v_event.id::text FOR UPDATE;
  IF FOUND THEN
    -- En uppgift som stängdes innan slaget efterfrågades behåller sin text. Var det en hävning återstår Z08H, så den öppnas igen.
    v_closed := v_task.status IN ('done','completed','cancelled');
    -- En rättelse gör att ett tidigare beslut om sen sändning inte längre gäller. Svaret på en avvisad Z08H gäller
    -- den gamla uppgiften: det tas bort, så att uppgiften bevakas och larmar på nytt. Svarets id blir kvar.
    v_task.metadata := (v_task.metadata - 'lateSendApproval') || jsonb_strip_nulls(jsonb_build_object('rejectedAperakMessageId',
      CASE WHEN v_task.metadata ->> 'aperakOutcome' = 'negative' THEN v_task.metadata ->> 'aperakMessageId' END));
    IF NOT v_closed THEN
      v_task.metadata := v_task.metadata - ARRAY['z08hMessageId','z08hSentAt','onTime','aperakOutcome','aperakMessageId','aperakReceivedAt',
        'overdue','overdueCheckedAt','overdueEditionHash'];
    END IF;
    v_task.metadata := v_task.metadata || v_facts || jsonb_build_object(
      'channelStatus', CASE WHEN p_kind = 'rescission' THEN 'not_applicable'
        WHEN EXISTS (SELECT 1 FROM public.grid_owner_termination_notice_channels c WHERE c.grid_owner_id::text = v_task.metadata ->> 'gridOwnerId'
          AND c.revoked_at IS NULL) THEN 'approved' ELSE 'unverified' END,
      'externalCode', CASE WHEN p_kind = 'rescission' THEN 'Z08H' END);
    v_task.metadata := v_task.metadata || jsonb_build_object('escalationReasons',
      CASE WHEN v_task.metadata ->> 'channelStatus' = 'unverified' THEN '["channel_unverified"]'::jsonb ELSE '[]'::jsonb END
      || CASE WHEN v_task.metadata ->> 'gridOwnerEdielId' IS NULL THEN '["system_operator_unknown"]'::jsonb ELSE '[]'::jsonb END);
    v_text := public.gridex_termination_notice_text_v1(v_task, p_kind);
    UPDATE public.customer_operation_tasks t SET metadata = v_task.metadata, updated_at = p_at, updated_by = p_actor_user_id,
      title = CASE WHEN v_closed AND p_kind = 'other' THEN t.title ELSE v_text ->> 'title' END,
      description = CASE WHEN v_closed AND p_kind = 'other' THEN t.description ELSE v_text ->> 'description' END,
      status = CASE WHEN v_closed AND p_kind = 'rescission' THEN 'open' ELSE t.status END,
      resolved_at = CASE WHEN v_closed AND p_kind = 'rescission' THEN NULL ELSE t.resolved_at END
     WHERE t.company_id = p_company_id AND t.id = v_task.id;
  END IF;
  RETURN v_event;
END;
$$;

-- Som v2, med slaget och en prövning som räcker hela vägen till Z08H. Högst en uppsägning finns per avtal. En upprepad registrering ändrar inga uppgifter.
CREATE FUNCTION public.gridex_record_supplier_termination_withdrawal_v3(
  p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid, p_terminated_at timestamp with time zone, p_registered_at timestamp with time zone,
  p_due_at timestamp with time zone, p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text,
  p_supply_end_on date, p_note text, p_ground text, p_actor_user_id uuid,
  p_kind text, p_disconnection_requested boolean, p_disconnected_on date, p_disconnection_source text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_result jsonb;
  v_event public.customer_contract_events%ROWTYPE;
  v_existed boolean;
  v_point uuid;
  v_day date;
  v_action date;
  v_gaps text[];
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'supplier_termination_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('rescission','other') THEN
    RAISE EXCEPTION 'supplier_termination_kind_required' USING ERRCODE = '22023';
  END IF;
  IF p_ground IS NULL OR p_ground <> btrim(p_ground) OR length(p_ground) NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION 'supplier_termination_ground_required' USING ERRCODE = '22023';
  END IF;
  IF p_terminated_at IS NULL OR NOT isfinite(p_terminated_at) THEN
    RAISE EXCEPTION 'supplier_termination_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT c.metering_point_id INTO v_point FROM public.customer_contracts c
   WHERE c.company_id = p_company_id AND c.id = p_customer_contract_id AND c.customer_id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_termination_contract_not_in_company' USING ERRCODE = '42501';
  END IF;
  v_existed := EXISTS (SELECT 1 FROM public.customer_contract_events e WHERE e.company_id = p_company_id
    AND e.customer_contract_id = p_customer_contract_id AND e.event_type = 'supplier_termination_withdrawal');
  IF NOT v_existed THEN
    IF p_kind = 'rescission' AND p_supply_end_on IS NULL THEN
      RAISE EXCEPTION 'supplier_termination_end_required' USING ERRCODE = '22023';
    END IF;
    IF p_kind = 'rescission' AND p_supply_end_on < (greatest(p_registered_at, p_terminated_at) AT TIME ZONE 'Europe/Stockholm')::date THEN
      RAISE EXCEPTION 'supplier_termination_end_in_past' USING ERRCODE = '22023';
    END IF;
    v_day := (p_terminated_at AT TIME ZONE 'Europe/Stockholm')::date;
    v_action := CASE WHEN p_kind = 'rescission' THEN p_supply_end_on + 1 ELSE v_day END;
    IF v_point IS NOT NULL THEN
      v_gaps := public.gridex_complaint_block_gaps_v2(p_company_id, p_customer_id, p_customer_contract_id, v_point, v_day, v_action, p_ground);
      IF cardinality(v_gaps) > 0 THEN
        RAISE EXCEPTION 'supplier_termination_blocked:%', array_to_string(v_gaps, ',') USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  -- v1 prövar uttagsavtal, mätpunkt, tider och frist och skriver händelse och uppgift. Utan mätpunkt vägrar den.
  v_result := public.gridex_record_supplier_termination_withdrawal_v1(p_company_id, p_customer_contract_id, p_customer_id, p_terminated_at,
    p_registered_at, p_due_at, p_rule_id, p_edition_hash, p_period_from, p_period_mode, p_supply_end_on, p_note, p_actor_user_id);
  IF v_existed THEN
    IF v_result #>> '{event,metadata,termination_kind}' IS DISTINCT FROM p_kind THEN
      RAISE EXCEPTION 'supplier_termination_other_kind_recorded' USING ERRCODE = '23514';
    END IF;
    -- En ny registrering ändrar aldrig den gamla. Skiljer sig uppgifterna ska den som registrerar få veta det.
    IF (v_result #>> '{event,metadata,supplyEndOn}')::date IS DISTINCT FROM p_supply_end_on
       OR p_kind = 'rescission' AND ((v_result #>> '{event,metadata,disconnectionRequested}')::boolean IS DISTINCT FROM p_disconnection_requested
         OR (v_result #>> '{event,metadata,disconnectedOn}')::date IS DISTINCT FROM p_disconnected_on
         OR v_result #>> '{event,metadata,disconnectionSource}' IS DISTINCT FROM nullif(btrim(p_disconnection_source), '')) THEN
      RAISE EXCEPTION 'supplier_termination_other_facts_recorded' USING ERRCODE = '23514';
    END IF;
    IF v_result #>> '{event,metadata,ground}' IS DISTINCT FROM p_ground
       OR nullif(btrim(p_note), '') IS NOT NULL AND v_result #>> '{event,note}' IS DISTINCT FROM btrim(p_note) THEN
      RAISE EXCEPTION 'supplier_termination_ground_or_note_recorded' USING ERRCODE = '23514';
    END IF;
    RETURN v_result;
  END IF;
  UPDATE public.customer_contract_events e
     SET metadata = e.metadata || jsonb_build_object('ground', p_ground, 'complaintActionOn', v_action,
       'complaintRule', CASE WHEN greatest(v_day, v_action) < DATE '2027-01-01' THEN 'C01' ELSE 'C05' END,
       'complaintReviewId', (SELECT r.id FROM public.customer_disconnection_reviews r WHERE r.company_id = p_company_id AND r.customer_id = p_customer_id
         AND r.contract_id = p_customer_contract_id AND r.metering_point_id = v_point AND r.superseded_at IS NULL))
   WHERE e.company_id = p_company_id AND e.id = (v_result #>> '{event,id}')::uuid;
  v_event := public.gridex_apply_termination_kind_v1(p_company_id, (v_result #>> '{event,id}')::uuid, p_kind, p_supply_end_on,
    p_disconnection_requested, p_disconnected_on, p_disconnection_source, p_actor_user_id, p_registered_at);
  IF v_result ->> 'taskId' IS NOT NULL THEN
    PERFORM public.gridex_set_termination_notice_responsible_v1(p_company_id, (v_result ->> 'taskId')::uuid);
  END IF;
  RETURN jsonb_set(v_result, '{event}', to_jsonb(v_event));
END;
$$;

-- Rättar ett felvalt slag eller en fel hävningsdag, eller fyller i det som saknas på en uppsägning från tiden före
-- slaget. Går så länge ingen Z08H har börjat sändas och den skriftliga anmälan inte är registrerad. De gamla värdena
-- står kvar i loggen med orsaken.
-- En Z08H som nätföretaget har avvisat hindrar inte. En Z08H som ligger osänd i utkorgen stoppas av rättelsen,
-- eftersom dess mandat slutar gälla. Låset är samma som sändningen tar, så att de två inte kan korsa varandra.
CREATE FUNCTION public.gridex_correct_supplier_termination_kind_v1(p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid, p_kind text,
  p_supply_end_on date, p_disconnection_requested boolean, p_disconnected_on date, p_disconnection_source text, p_reason text, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_before public.customer_contract_events%ROWTYPE;
  v_after public.customer_contract_events%ROWTYPE;
  v_keys constant text[] := ARRAY['termination_kind','supplyEndOn','disconnectionRequested','disconnectedOn','disconnectionSource'];
  v_task uuid;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'supplier_termination_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_actor_user_id IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'supplier_termination_correction_reason_required' USING ERRCODE = '22023';
  END IF;
  IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'contracts.write') IS NOT TRUE THEN
    RAISE EXCEPTION 'supplier_termination_correction_forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM gridex_supply_rescission.lock_original_v1();
  PERFORM 1 FROM public.customer_contracts c WHERE c.company_id = p_company_id AND c.id = p_customer_contract_id AND c.customer_id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_termination_contract_not_in_company' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_before FROM public.customer_contract_events e WHERE e.company_id = p_company_id AND e.customer_contract_id = p_customer_contract_id
    AND e.event_type = 'supplier_termination_withdrawal' ORDER BY e.created_at, e.id LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_termination_not_recorded' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM gridex_supply_rescission.outbound_operations o JOIN gridex_supply_rescission.mandates m ON m.id = o.mandate_id AND m.company_id = o.company_id
      WHERE o.company_id = p_company_id AND m.scope ->> 'contractId' = p_customer_contract_id::text
        AND gridex_supply_rescission.original_may_be_sent_v1(o)) THEN
    RAISE EXCEPTION 'supplier_termination_z08h_sent' USING ERRCODE = '55000';
  END IF;
  IF v_before.metadata ->> 'termination_kind' IS NOT NULL AND EXISTS (SELECT 1 FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id
      AND t.task_type = 'grid_termination_notice' AND t.metadata ->> 'eventId' = v_before.id::text AND t.status IN ('done','completed','cancelled')) THEN
    RAISE EXCEPTION 'supplier_termination_task_closed' USING ERRCODE = '55000';
  END IF;
  -- Vid annan uppsägning är dagen valfri. Lämnas den tom står den registrerade dagen kvar.
  v_after := public.gridex_apply_termination_kind_v1(p_company_id, v_before.id, p_kind,
    CASE WHEN p_kind = 'other' THEN coalesce(p_supply_end_on, (v_before.metadata ->> 'supplyEndOn')::date) ELSE p_supply_end_on END, p_disconnection_requested,
    p_disconnected_on, p_disconnection_source, p_actor_user_id, now());
  -- Den som rättar kan inte själv godkänna Z08H och ska därför inte stå som ansvarig för den.
  SELECT t.id INTO v_task FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'grid_termination_notice'
    AND t.metadata ->> 'eventId' = v_before.id::text;
  PERFORM public.gridex_set_termination_notice_responsible_v1(p_company_id, v_task);
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  SELECT p_company_id, p_actor_user_id, 'customer_contract_event', v_before.id::text, 'supplier_termination_kind_corrected',
    (SELECT jsonb_object_agg(k, v_before.metadata -> k) FROM unnest(v_keys) k), (SELECT jsonb_object_agg(k, v_after.metadata -> k) FROM unnest(v_keys) k),
    jsonb_build_object('reason', btrim(p_reason), 'customerContractId', p_customer_contract_id);
  RETURN to_jsonb(v_after);
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. En ansvarig person
-- ---------------------------------------------------------------------------

-- Den som ska sköta ett ärende: aktiv person med aktivt medlemskap i just det bolaget och rätt behörighet.
-- Gäller ärendet en skyddad kund krävs också rätten till skyddade kunder.
CREATE FUNCTION public.gridex_company_handler_eligible_v1(p_user_id uuid, p_company_id uuid, p_permission text, p_customer_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_profiles p JOIN public.company_memberships m ON m.user_id = p.id
      WHERE p.id = p_user_id AND p.user_status = 'active' AND m.company_id = p_company_id AND m.status = 'active' AND m.is_active)
    AND public.gridex_actor_has_company_permission(p_user_id, p_company_id, p_permission)
    AND (NOT gridex_protected_customers.is_protected_v1(p_company_id, p_customer_id)
      OR public.gridex_actor_has_company_permission(p_user_id, p_company_id, 'customers.protected_identity.manage'))
$$;

-- Den som kan stå som ansvarig för en uppsägning. Annan uppsägning: den som får ändra uppgifterna.
-- Hävning: den som får godkänna underlaget till Z08H, med samma behörigheter som granskningen kräver. Den som
-- registrerade eller rättade uppsägningen, eller laddade upp det senaste underlaget, får inte godkänna den och räknas inte.
CREATE FUNCTION public.gridex_termination_handler_eligible_v1(p_user_id uuid, p_task public.customer_operation_tasks) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT CASE WHEN p_user_id IS NULL THEN false
    WHEN p_task.metadata ->> 'termination_kind' IS DISTINCT FROM 'rescission' THEN
      public.gridex_company_handler_eligible_v1(p_user_id, p_task.company_id, 'masterdata.write', p_task.customer_id)
    ELSE public.gridex_company_handler_eligible_v1(p_user_id, p_task.company_id, 'ediel.supply_rescission.review', p_task.customer_id)
      AND public.gridex_actor_has_company_permission(p_user_id, p_task.company_id, 'communication.write')
      AND public.gridex_actor_has_company_permission(p_user_id, p_task.company_id, 'contracts.read')
      AND public.gridex_actor_has_company_permission(p_user_id, p_task.company_id, 'metering.write')
      AND EXISTS (SELECT 1 FROM public.company_memberships m JOIN auth.users u ON u.id = m.user_id
        WHERE m.company_id = p_task.company_id AND m.user_id = p_user_id AND m.accepted_at IS NOT NULL
          AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now()))
      AND NOT EXISTS (SELECT 1 FROM public.customer_contract_events e WHERE e.company_id = p_task.company_id
        AND e.id::text = p_task.metadata ->> 'eventId'
        AND (e.actor_user_id = p_user_id OR e.metadata ->> 'terminationKindSetBy' = p_user_id::text))
      AND p_user_id IS DISTINCT FROM (SELECT a.submitted_by FROM gridex_supply_rescission.artifacts a WHERE a.company_id = p_task.company_id
        AND a.scope ->> 'contractId' = p_task.metadata ->> 'contractId' ORDER BY a.archived_at DESC, a.id LIMIT 1) END
$$;

-- Ansvarig ur en verklig uppgift: handläggaren i avtalets öppna ärende, sedan i kundens, sedan bolagets
-- driftkontakt. Finns ingen som får sköta uppgiften ges ingen rad.
CREATE FUNCTION public.gridex_termination_notice_responsible_v1(p_task public.customer_operation_tasks)
    RETURNS TABLE(user_id uuid, source text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT x.user_id, x.source FROM (
    SELECT c.assigned_to AS user_id, CASE WHEN c.customer_contract_id::text = p_task.metadata ->> 'contractId' THEN 'contract_case' ELSE 'customer_case' END AS source,
        CASE WHEN c.customer_contract_id::text = p_task.metadata ->> 'contractId' THEN 1 ELSE 2 END AS rank, c.updated_at, c.id
      FROM public.customer_cases c
     WHERE c.company_id = p_task.company_id AND c.customer_id = p_task.customer_id AND c.assigned_to IS NOT NULL
       AND c.status NOT IN ('resolved','cancelled','closed')
    UNION ALL
    SELECT public.gridex_company_operations_contact_user_v1(p_task.company_id, 'production'), 'operations_contact', 3, NULL, NULL
  ) x
   WHERE public.gridex_termination_handler_eligible_v1(x.user_id, p_task)
   ORDER BY x.rank, x.updated_at DESC, x.id LIMIT 1
$$;

-- Namn på ansvarig och de personer som kan väljas, för sidan Lagkrav. En uppgift om en skyddad kund ges bara
-- till den som har rätten till skyddade kunder, och valbara personer bara till den som själv får tilldela.
CREATE FUNCTION public.gridex_termination_notice_people_v1(p_company_id uuid, p_actor_user_id uuid, p_task_ids uuid[]) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_write boolean := public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'masterdata.write');
  v_protected boolean := public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.protected_identity.manage');
BEGIN
  IF NOT v_write AND NOT EXISTS (SELECT 1 FROM public.company_memberships m JOIN auth.users u ON u.id = m.user_id
      WHERE m.user_id = p_actor_user_id AND m.company_id = p_company_id AND m.status = 'active' AND m.is_active
        AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())) THEN
    RAISE EXCEPTION 'termination_notice_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('taskId', t.id,
      'responsible', CASE WHEN t.assigned_to IS NOT NULL THEN jsonb_build_object('id', t.assigned_to,
        'name', (SELECT coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.email), '')) FROM public.user_profiles p WHERE p.id = t.assigned_to),
        'eligible', public.gridex_termination_handler_eligible_v1(t.assigned_to, t)) END,
      'candidates', CASE WHEN v_write THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name, c.id), '[]'::jsonb)
        FROM (SELECT DISTINCT p.id, coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.email), ''), p.id::text) AS name
          FROM public.company_memberships m JOIN public.user_profiles p ON p.id = m.user_id
         WHERE m.company_id = p_company_id AND public.gridex_termination_handler_eligible_v1(p.id, t)) c)
        ELSE '[]'::jsonb END)), '[]'::jsonb)
    FROM public.customer_operation_tasks t
   WHERE t.company_id = p_company_id AND t.task_type = 'grid_termination_notice' AND t.id = ANY (p_task_ids)
     AND (v_protected OR NOT gridex_protected_customers.is_protected_v1(p_company_id, t.customer_id)));
END;
$$;

-- En behörig person tilldelar eller byter ansvarig. Larmet per uppgift skickas bara en gång och påverkas inte.
CREATE FUNCTION public.gridex_assign_termination_notice_v1(p_company_id uuid, p_actor_user_id uuid, p_task_id uuid, p_responsible_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_task public.customer_operation_tasks%ROWTYPE;
BEGIN
  IF NOT public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'masterdata.write') THEN
    RAISE EXCEPTION 'termination_notice_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_task FROM public.customer_operation_tasks t
   WHERE t.company_id = p_company_id AND t.id = p_task_id AND t.task_type = 'grid_termination_notice' FOR UPDATE;
  IF NOT FOUND OR (gridex_protected_customers.is_protected_v1(p_company_id, v_task.customer_id)
      AND NOT public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.protected_identity.manage')) THEN
    RAISE EXCEPTION 'termination_notice_task_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_task.status IN ('done','completed','cancelled') THEN
    RAISE EXCEPTION 'termination_notice_task_closed' USING ERRCODE = '55000';
  END IF;
  IF NOT public.gridex_termination_handler_eligible_v1(p_responsible_user_id, v_task) THEN
    RAISE EXCEPTION 'termination_notice_responsible_not_allowed' USING ERRCODE = '42501';
  END IF;
  IF v_task.assigned_to IS DISTINCT FROM p_responsible_user_id THEN
    UPDATE public.customer_operation_tasks t
       SET assigned_to = p_responsible_user_id, updated_by = p_actor_user_id, updated_at = now(),
           metadata = t.metadata || jsonb_build_object('responsibleSource', 'assigned')
     WHERE t.company_id = p_company_id AND t.id = p_task_id;
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values)
    VALUES (p_company_id, p_actor_user_id, 'customer_operation_task', p_task_id::text, 'grid_termination_notice_assigned',
      jsonb_build_object('assignedTo', v_task.assigned_to), jsonb_build_object('assignedTo', p_responsible_user_id));
  END IF;
  RETURN jsonb_build_object('taskId', p_task_id, 'responsibleUserId', p_responsible_user_id);
END;
$$;

-- Uppgiften får en ansvarig när det finns en verklig sådan. Vid hävning byts en ansvarig som inte längre får
-- godkänna, och finns ingen annan står uppgiften utan. Uppsägningen och arkiveringen faller aldrig för det:
-- vid fel larmas bolagets driftkontakt och larmadressen, och en behörig person tilldelar uppgiften.
CREATE FUNCTION public.gridex_set_termination_notice_responsible_v1(p_company_id uuid, p_task_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_task public.customer_operation_tasks%ROWTYPE;
  v_user uuid;
  v_source text;
BEGIN
  SELECT * INTO v_task FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.id = p_task_id
    AND t.task_type = 'grid_termination_notice' AND t.status IN ('open','in_progress','blocked','action_required') FOR UPDATE;
  IF NOT FOUND OR v_task.assigned_to IS NOT NULL AND (v_task.metadata ->> 'termination_kind' IS DISTINCT FROM 'rescission'
      OR public.gridex_termination_handler_eligible_v1(v_task.assigned_to, v_task)) THEN
    RETURN;
  END IF;
  SELECT s.user_id, s.source INTO v_user, v_source FROM public.gridex_termination_notice_responsible_v1(v_task) s;
  IF v_user IS DISTINCT FROM v_task.assigned_to THEN
    UPDATE public.customer_operation_tasks t
       SET assigned_to = v_user, metadata = (t.metadata - 'responsibleSource') || jsonb_strip_nulls(jsonb_build_object('responsibleSource', v_source,
         -- Den nya ansvariga har inte fått något larm. Larmets nyckel följer därför bytet.
         'responsibleReplacedBy', CASE WHEN v_task.assigned_to IS NOT NULL THEN v_user END))
     WHERE t.company_id = p_company_id AND t.id = p_task_id;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'termination_notice_responsible_not_set: %', SQLSTATE;
END;
$$;

-- Den som laddar upp underlaget får inte godkänna det. Var det den ansvariga utses en annan direkt.
CREATE FUNCTION gridex_supply_rescission.artifact_responsible_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  PERFORM public.gridex_set_termination_notice_responsible_v1(t.company_id, t.id) FROM public.customer_operation_tasks t
   WHERE t.company_id = NEW.company_id AND t.task_type = 'grid_termination_notice' AND t.metadata ->> 'contractId' = NEW.scope ->> 'contractId'
     AND t.metadata ->> 'termination_kind' = 'rescission';
  RETURN NULL;
END;
$$;
CREATE TRIGGER supply_rescission_artifact_responsible AFTER INSERT ON gridex_supply_rescission.artifacts
  FOR EACH ROW EXECUTE FUNCTION gridex_supply_rescission.artifact_responsible_v1();

-- ---------------------------------------------------------------------------
-- 3. Z08H: rätt slag av uppsägning, samma dag och aldrig efter hävningsdagen
-- ---------------------------------------------------------------------------

-- NY.13, T17: senast det datum hävningen avser. När leveransen upphör klockan 00.00 är sista
-- leveransdagen dygnet före, i Ediels marknadstid. Tidigare räknades dygnet efter, en dag för mycket.
-- Sändningsdagen är den svenska kalenderdagen, som i appens egen prövning (Z08H-SANDFONSTER).
CREATE OR REPLACE FUNCTION gridex_supply_rescission.calendar_cutoff_v1(effective timestamp with time zone, observed timestamp with time zone) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT effective IS NOT NULL AND observed IS NOT NULL AND isfinite(effective) AND isfinite(observed)
  AND (observed AT TIME ZONE 'Europe/Stockholm')::date<=((effective AT TIME ZONE 'UTC')+interval '1 hour'-interval '1 microsecond')::date
$$;

-- Hinder som inte beror på klockan, och som därför gäller både före och efter sändningen.
CREATE FUNCTION gridex_supply_rescission.termination_blocks_v1(a gridex_supply_rescission.artifacts) RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  e public.customer_contract_events%ROWTYPE;
  v_bars text[] := '{}';
  v_blocks text[] := '{}';
BEGIN
  SELECT * INTO e FROM public.customer_contract_events x WHERE x.company_id = a.company_id AND x.customer_contract_id = (a.scope ->> 'contractId')::uuid
    AND x.event_type = 'supplier_termination_withdrawal' ORDER BY x.created_at, x.id LIMIT 1;
  IF e.id IS NOT NULL THEN
    IF e.metadata ->> 'termination_kind' = 'other' THEN
      v_blocks := v_blocks || 'registered_rescission_other_termination'::text;
    ELSIF e.metadata ->> 'termination_kind' IS DISTINCT FROM 'rescission' OR (e.metadata ->> 'disconnectionRequested') IS NULL THEN
      v_blocks := v_blocks || 'registered_rescission_kind_missing'::text;
    ELSE
      v_bars := public.gridex_rescission_bars_v1(a.company_id, e.customer_id, (a.scope ->> 'pointId')::uuid, (e.happened_at AT TIME ZONE 'Europe/Stockholm')::date,
        (e.metadata ->> 'disconnectionRequested')::boolean, (e.metadata ->> 'disconnectedOn')::date);
    END IF;
  END IF;
  IF 'NY13_anvisat_avtal' = ANY (v_bars) OR EXISTS (SELECT 1 FROM public.customer_supply_periods p WHERE p.company_id = a.company_id
      AND p.id = (a.scope ->> 'periodId')::uuid AND p.source_process = 'assigned_supply') THEN
    v_blocks := v_blocks || 'registered_rescission_assigned_supply'::text;
  END IF;
  IF 'NY13_franskopplingsdag_saknas' = ANY (v_bars) THEN
    v_blocks := v_blocks || 'registered_rescission_disconnection_day_missing'::text;
  END IF;
  IF 'NY13_franskoppling_under_sex_manader' = ANY (v_bars) THEN
    v_blocks := v_blocks || 'registered_rescission_disconnection_under_six_months'::text;
  END IF;
  RETURN v_blocks;
END;
$$;

-- Om en Z08H har gått ut eller kan ha gått ut. Ett försök räknas inte när det är säkert att mottagaren inte tog emot
-- meddelandet: det nekades, anslutningen kom aldrig till stånd eller försöket släpptes innan det började. Är flera
-- försök gjorda avgör det mest osäkra. En tillfälligt nekad sändning som väntar på nästa försök räknas däremot.
-- Har försöken ett utfall gäller det före utkorgens läge. En Z08H som nätföretaget har avvisat räknas inte.
CREATE FUNCTION gridex_supply_rescission.original_may_be_sent_v1(o gridex_supply_rescission.outbound_operations) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  WITH tries AS (
    SELECT coalesce(t.classification, CASE WHEN t.entered_at IS NULL AND EXISTS (SELECT 1 FROM gridex_ediel_transport.reservations r
        WHERE r.message_id = t.message_id AND (r.attempt_id <> t.id OR r.state = 'released')) THEN 'released' ELSE 'unknown' END) AS outcome
      FROM gridex_ediel_transport.attempts t WHERE t.company_id = o.company_id AND t.message_id = o.message_id
    UNION ALL
    SELECT coalesce((SELECT CASE e.kind WHEN 'released' THEN 'released' ELSE e.facts ->> 'classification' END FROM gridex_outbound_dispatch.events e
        WHERE e.attempt_id = t.id AND e.kind IN ('released','provider_result') ORDER BY e.kind LIMIT 1), 'unknown')
      FROM gridex_outbound_dispatch.attempts t WHERE t.company_id = o.company_id AND t.message_id = o.message_id
  ), queue AS (
    SELECT q.status FROM public.ediel_outbox q WHERE q.company_id = o.company_id AND q.ediel_message_id = o.message_id
  )
  SELECT NOT EXISTS (SELECT 1 FROM gridex_ack_authority.source_correlations s WHERE s.company_id = o.company_id AND s.source_message_id = o.message_id
      AND s.environment = o.environment AND s.source_payload_hash = o.payload_hash AND s.ack_outcome = 'negative')
    AND (EXISTS (SELECT 1 FROM public.ediel_messages msg WHERE msg.company_id = o.company_id AND msg.id = o.message_id AND msg.message_sent_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM queue WHERE status = 'sent' OR status = 'delivery_uncertain' AND NOT EXISTS (SELECT 1 FROM tries))
      OR EXISTS (SELECT 1 FROM tries WHERE outcome NOT IN ('explicit_negative','all_rejected','pre_connect_negative','released'))
      OR EXISTS (SELECT 1 FROM tries WHERE outcome = 'explicit_negative')
        AND EXISTS (SELECT 1 FROM queue WHERE status NOT IN ('failed','blocked','superseded','delivery_uncertain')))
$$;

-- Om avtalet har en annan Z08H som stoppar den här. Z08H kan inte tas tillbaka, så ett avtal får bara en. Har den
-- andra gått ut, eller kan den ha gjort det, stoppar den alltid. Innan det här originalet är skapat stoppar även en
-- osänd som ännu går att sända. Finns ett senare original har det här räknats bort och går aldrig att sända.
-- Prövas vid granskning, köning och varje sändningsförsök.
CREATE FUNCTION gridex_supply_rescission.other_original_v1(a gridex_supply_rescission.artifacts) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  own gridex_supply_rescission.outbound_operations%ROWTYPE;
  other gridex_supply_rescission.outbound_operations%ROWTYPE;
  m record;
BEGIN
  SELECT x.* INTO own FROM gridex_supply_rescission.outbound_operations x JOIN gridex_supply_rescission.mandates y ON y.id = x.mandate_id AND y.company_id = x.company_id
   WHERE y.company_id = a.company_id AND y.artifact_id = a.id;
  FOR other IN SELECT o.* FROM gridex_supply_rescission.outbound_operations o JOIN gridex_supply_rescission.mandates y ON y.id = o.mandate_id AND y.company_id = o.company_id
     WHERE y.company_id = a.company_id AND y.artifact_id <> a.id AND o.environment = a.environment AND y.scope ->> 'contractId' = a.scope ->> 'contractId'
  LOOP
    IF (other.recorded_at, other.message_id) > (own.recorded_at, own.message_id) OR gridex_supply_rescission.original_may_be_sent_v1(other) THEN
      RETURN true;
    END IF;
    -- Osänd: den väntar i utkorgen, eller har skapats utan plats där och utan något försök.
    IF own.message_id IS NULL AND EXISTS (SELECT 1 FROM public.ediel_messages msg WHERE msg.company_id = other.company_id AND msg.id = other.message_id AND msg.message_sent_at IS NULL)
       AND (EXISTS (SELECT 1 FROM public.ediel_outbox q WHERE q.company_id = other.company_id AND q.ediel_message_id = other.message_id
           AND q.status NOT IN ('failed','blocked','superseded','delivery_uncertain'))
         OR NOT EXISTS (SELECT 1 FROM public.ediel_outbox q WHERE q.company_id = other.company_id AND q.ediel_message_id = other.message_id)
           AND NOT EXISTS (SELECT 1 FROM gridex_ediel_transport.attempts t WHERE t.company_id = other.company_id AND t.message_id = other.message_id)
           AND NOT EXISTS (SELECT 1 FROM gridex_outbound_dispatch.attempts t WHERE t.company_id = other.company_id AND t.message_id = other.message_id)) THEN
      SELECT y.scope, x.selector INTO m FROM gridex_supply_rescission.mandates y JOIN gridex_supply_rescission.artifacts x ON x.id = y.artifact_id AND x.company_id = y.company_id
       WHERE y.company_id = other.company_id AND y.id = other.mandate_id;
      IF gridex_supply_rescission.calendar_cutoff_v1((m.scope ->> 'effectiveAt')::timestamptz, clock_timestamp())
         AND gridex_supply_rescission.mandate_current_v1(other.company_id, other.mandate_id, false)
         AND gridex_supply_rescission.scope_v1(other.company_id, m.selector) IS NOT DISTINCT FROM m.scope THEN
        RETURN true;
      END IF;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;

-- Ett original som har ersatts av ett senare för samma avtal går inte att lägga i kön igen. Utskicket prövar samma sak.
CREATE FUNCTION gridex_supply_rescission.replaced_original_queue_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM gridex_supply_rescission.outbound_operations o JOIN gridex_supply_rescission.mandates m ON m.id = o.mandate_id AND m.company_id = o.company_id
      JOIN gridex_supply_rescission.mandates n ON n.company_id = m.company_id AND n.scope ->> 'contractId' = m.scope ->> 'contractId'
      JOIN gridex_supply_rescission.outbound_operations later ON later.mandate_id = n.id AND later.company_id = n.company_id AND later.environment = o.environment
     WHERE o.company_id = NEW.company_id AND o.message_id = NEW.ediel_message_id AND (later.recorded_at, later.message_id) > (o.recorded_at, o.message_id)) THEN
    RAISE EXCEPTION 'z08h_other_original_exists' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER supply_rescission_replaced_original_queue BEFORE INSERT OR UPDATE OF status ON public.ediel_outbox
  FOR EACH ROW WHEN (NEW.status IN ('draft','prepared','queued','blocked_tenant_state')) EXECUTE FUNCTION gridex_supply_rescission.replaced_original_queue_v1();

-- Hindret för att sända just nu, eller NULL. Prövas vid granskning, utkast och varje sändningsförsök,
-- så att en Z08H som ligger kvar i utkorgen över midnatt inte går ut av sig själv.
CREATE FUNCTION gridex_supply_rescission.send_day_block_v1(a gridex_supply_rescission.artifacts, observed timestamp with time zone) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  e public.customer_contract_events%ROWTYPE;
  o record;
  v_day date;
  v_today date := (observed AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  IF gridex_supply_rescission.calendar_cutoff_v1((a.scope ->> 'effectiveAt')::timestamptz, observed) IS NOT TRUE THEN
    RETURN 'national_z08h_effective_calendar_day_cutoff_passed';
  END IF;
  IF gridex_supply_rescission.other_original_v1(a) THEN
    RETURN 'z08h_other_original_exists';
  END IF;
  -- Ett annat godkänt underlag som ännu går att köa stoppar ett nytt godkännande.
  IF NOT EXISTS (SELECT 1 FROM gridex_supply_rescission.mandates m WHERE m.company_id = a.company_id AND m.artifact_id = a.id) THEN
    FOR o IN SELECT m.id, m.scope, x.selector FROM gridex_supply_rescission.mandates m JOIN gridex_supply_rescission.artifacts x ON x.id = m.artifact_id AND x.company_id = m.company_id
       WHERE m.company_id = a.company_id AND m.environment = a.environment AND m.scope ->> 'contractId' = a.scope ->> 'contractId'
         AND NOT EXISTS (SELECT 1 FROM gridex_supply_rescission.outbound_operations p WHERE p.company_id = m.company_id AND p.mandate_id = m.id)
         AND gridex_supply_rescission.calendar_cutoff_v1((m.scope ->> 'effectiveAt')::timestamptz, observed)
    LOOP
      IF gridex_supply_rescission.mandate_current_v1(a.company_id, o.id, false)
         AND gridex_supply_rescission.scope_v1(a.company_id, o.selector) IS NOT DISTINCT FROM o.scope THEN
        RETURN 'z08h_other_original_exists';
      END IF;
    END LOOP;
  END IF;
  SELECT * INTO e FROM public.customer_contract_events x WHERE x.company_id = a.company_id AND x.customer_contract_id = (a.scope ->> 'contractId')::uuid
    AND x.event_type = 'supplier_termination_withdrawal' ORDER BY x.created_at, x.id LIMIT 1;
  -- Samma dag går bara att pröva mot en registrerad uppsägning. Kravet gäller från 2027-01-01.
  IF e.id IS NULL THEN
    RETURN CASE WHEN v_today >= DATE '2027-01-01' THEN 'registered_rescission_termination_missing' END;
  END IF;
  v_day := (e.happened_at AT TIME ZONE 'Europe/Stockholm')::date;
  IF v_day >= DATE '2027-01-01' AND v_today > v_day AND NOT EXISTS (SELECT 1 FROM public.customer_operation_tasks t WHERE t.company_id = a.company_id
      AND t.task_type = 'grid_termination_notice' AND t.metadata ->> 'eventId' = e.id::text AND nullif(t.metadata #>> '{lateSendApproval,reason}', '') IS NOT NULL) THEN
    RETURN 'z08h_late_send_requires_reason';
  END IF;
  RETURN NULL;
END;
$$;

-- Som i 20261226700000, med hinder som följer av uppsägningens slag, och samma krav på en annan granskare för den som har rättat slaget.

CREATE OR REPLACE FUNCTION gridex_supply_rescission.registered_source_v1(a gridex_supply_rescission.artifacts, reviewer uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE
  e public.customer_contract_events%rowtype;
  contract public.customer_contracts%rowtype;
  mp public.metering_points%rowtype;
  own jsonb;
  effective timestamptz;
  missing text[] := ARRAY[]::text[];
BEGIN
  PERFORM gridex_supply_rescission.lock_v1();
  effective := (a.scope ->> 'effectiveAt')::timestamptz;
  IF a.source_bytes IS NULL OR encode(sha256(a.source_bytes), 'hex') IS DISTINCT FROM a.source_hash
     OR encode(sha256(convert_to(a.scope::text, 'UTF8')), 'hex') IS DISTINCT FROM a.scope_hash
     OR gridex_ediel_retention.protected_copy_current_v1(a.company_id, a.id) IS NOT TRUE THEN
    missing := array_append(missing, 'registered_rescission_original_unavailable');
  END IF;
  SELECT * INTO contract FROM public.customer_contracts WHERE id = (a.scope ->> 'contractId')::uuid AND company_id = a.company_id FOR SHARE;
  SELECT * INTO mp FROM public.metering_points WHERE id = (a.scope ->> 'pointId')::uuid AND company_id = a.company_id FOR SHARE;
  -- Registret har högst en uppsägning från bolaget per avtal. Den skrivs bara av bolagets egen registrering.
  SELECT * INTO e FROM public.customer_contract_events x WHERE x.company_id = a.company_id AND x.customer_contract_id = contract.id
    AND x.event_type = 'supplier_termination_withdrawal' ORDER BY x.created_at, x.id LIMIT 1 FOR SHARE;
  IF e.id IS NULL OR e.actor_user_id IS NULL OR nullif(btrim(e.metadata ->> 'ground'), '') IS NULL OR e.happened_at > clock_timestamp() THEN
    missing := array_append(missing, 'registered_rescission_termination_missing');
  ELSE
    -- NY.13, NY.47: Z08H är till för hävning. En annan uppsägning räcker inte, och inte heller en utan angivet slag.
    IF e.metadata ->> 'termination_kind' = 'other' THEN
      missing := array_append(missing, 'registered_rescission_other_termination');
    ELSIF e.metadata ->> 'termination_kind' IS DISTINCT FROM 'rescission' THEN
      missing := array_append(missing, 'registered_rescission_kind_missing');
    END IF;
    IF e.customer_id::text IS DISTINCT FROM a.scope ->> 'customerId' OR e.metadata ->> 'meteringPointId' IS DISTINCT FROM a.scope ->> 'pointId'
       OR e.metadata ->> 'energyDirection' IS DISTINCT FROM 'consumption' THEN
      missing := array_append(missing, 'registered_rescission_termination_other_supply');
    END IF;
    -- Leveransen upphör när den sista leveransdagen är slut, räknat i Ediels marknadstid (UTC+1).
    IF nullif(btrim(e.metadata ->> 'supplyEndOn'), '') IS NULL THEN
      missing := array_append(missing, 'registered_rescission_end_day_missing');
    ELSIF ((e.metadata ->> 'supplyEndOn')::date + 1)::timestamp AT TIME ZONE 'Etc/GMT-1' IS DISTINCT FROM effective THEN
      missing := array_append(missing, 'registered_rescission_termination_other_end');
    END IF;
    IF reviewer IS NOT NULL AND (reviewer = e.actor_user_id OR reviewer::text = e.metadata ->> 'terminationKindSetBy') THEN
      missing := array_append(missing, 'registered_rescission_separate_reviewer');
    END IF;
  END IF;
  missing := missing || ARRAY(SELECT b FROM unnest(gridex_supply_rescission.termination_blocks_v1(a)) b WHERE b <> ALL (missing));
  -- NY.13: hävning med Z08H gäller bara uttag.
  IF gridex_brp_changes.registered_point_direction_v1(mp, contract) IS DISTINCT FROM 'consumption' THEN
    missing := array_append(missing, 'registered_rescission_consumption_only');
  ELSE
    own := gridex_brp_changes.registered_brp_v1(a.company_id, a.environment, a.scope ->> 'legalReceiverId', a.scope ->> 'gridArea',
      'consumption', effective - interval '1 minute');
    IF own ->> 'status' IS DISTINCT FROM 'authorized' THEN
      missing := missing || ARRAY(SELECT jsonb_array_elements_text(own -> 'missing'));
    ELSIF own ->> 'brpEdielId' IS DISTINCT FROM a.scope ->> 'balanceResponsibleId' THEN
      missing := array_append(missing, 'registered_brp_differs_from_supply');
    END IF;
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN cardinality(missing) = 0 THEN 'authorized' ELSE 'held' END, 'missing', to_jsonb(missing),
    'sourceKind', 'registered_supplier_termination', 'registryGroundId', own ->> 'registryGroundId',
    'termination', CASE WHEN e.id IS NOT NULL THEN jsonb_build_object('eventId', e.id, 'kind', e.metadata ->> 'termination_kind', 'terminatedAt', e.happened_at,
      'supplyEndOn', e.metadata ->> 'supplyEndOn', 'ground', e.metadata ->> 'ground', 'registeredBy', e.actor_user_id) END);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
  RETURN jsonb_build_object('status', 'held', 'missing', jsonb_build_array('registered_rescission_original_unavailable'));
END
$$;

-- Samma hinder gäller ett original med utfärdarkvitto.

CREATE OR REPLACE FUNCTION gridex_supply_rescission.source_basis_v1(a gridex_supply_rescission.artifacts, reviewer uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN coalesce(jsonb_typeof(a.issuer_receipt), 'null') = 'null' THEN gridex_supply_rescission.registered_source_v1(a, reviewer)
    WHEN cardinality(gridex_supply_rescission.termination_blocks_v1(a)) > 0 THEN jsonb_build_object('status', 'held', 'missing', to_jsonb(gridex_supply_rescission.termination_blocks_v1(a)))
    WHEN gridex_supply_rescission.receipt_current_v1(a) IS TRUE THEN jsonb_build_object('status', 'authorized', 'missing', '[]'::jsonb, 'sourceKind', 'signed_issuer_receipt')
    ELSE jsonb_build_object('status', 'held', 'missing', jsonb_build_array('authentic_current_legal_rescission_issuer_and_prerequisites')) END
$$;

-- Som tidigare, med prövningen av sändningsdagen.

CREATE OR REPLACE FUNCTION gridex_supply_rescission.mandate_current_v1(c uuid, mandate uuid, fresh boolean DEFAULT true) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE m gridex_supply_rescission.mandates%rowtype;a gridex_supply_rescission.artifacts%rowtype;r gridex_supply_rescission.reviews%rowtype;current_scope jsonb;BEGIN
 PERFORM gridex_supply_rescission.lock_v1();SELECT * INTO m FROM gridex_supply_rescission.mandates WHERE id=mandate AND company_id=c;SELECT * INTO a FROM gridex_supply_rescission.artifacts WHERE id=m.artifact_id AND company_id=c;SELECT * INTO r FROM gridex_supply_rescission.reviews WHERE id=m.review_id AND artifact_id=a.id AND company_id=c;
 IF m.id IS NULL OR a.id IS NULL OR r.id IS NULL OR r.decision IS DISTINCT FROM 'approved' OR r.reviewer_user_id=a.submitted_by OR gridex_supply_rescission.actor_v1(c,a.submitted_by,'archive') IS NOT TRUE OR gridex_supply_rescission.actor_v1(c,r.reviewer_user_id,'review') IS NOT TRUE OR (SELECT basis->>'status' IS DISTINCT FROM 'authorized' OR basis->'termination' IS DISTINCT FROM m.registered_termination FROM gridex_supply_rescission.source_basis_v1(a,r.reviewer_user_id) basis) OR m.source_hash IS DISTINCT FROM a.source_hash OR m.scope IS DISTINCT FROM a.scope THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT FROM public.tenant_ediel_profiles WHERE company_id=c AND environment=m.environment AND market='electricity' AND is_enabled AND valid_from<=clock_timestamp() AND(valid_to IS NULL OR clock_timestamp()<valid_to)) OR NOT EXISTS(SELECT FROM public.tenant_actor_roles WHERE company_id=c AND environment=m.environment AND actor_id::text=m.scope->>'legalActorId' AND role_code='electricity_supplier' AND valid_from<=clock_timestamp() AND(valid_to IS NULL OR clock_timestamp()<valid_to)) OR (SELECT count(DISTINCT(company_id,actor_id)) FROM public.tenant_actor_identifiers WHERE environment=m.environment AND identifier_type='EdielId' AND identifier_value=m.scope->>'legalSenderId' AND valid_from<=clock_timestamp() AND(valid_to IS NULL OR clock_timestamp()<valid_to))<>1 OR NOT EXISTS(SELECT FROM public.tenant_actor_identifiers WHERE company_id=c AND environment=m.environment AND actor_id::text=m.scope->>'legalActorId' AND identifier_type='EdielId' AND identifier_value=m.scope->>'legalSenderId' AND valid_from<=clock_timestamp() AND(valid_to IS NULL OR clock_timestamp()<valid_to)) OR (SELECT count(DISTINCT actor_id) FROM public.platform_actor_identifiers WHERE identifier_value=m.scope->>'legalReceiverId' AND lower(identifier_type) IN('edielid','ediel_id') AND is_verified AND(valid_from IS NULL OR valid_from<=(clock_timestamp()::date)) AND(valid_to IS NULL OR (clock_timestamp()::date)<=valid_to))<>1 OR NOT EXISTS(SELECT FROM public.platform_actor_identifiers WHERE actor_id::text=m.scope->>'dsoActorId' AND identifier_value=m.scope->>'legalReceiverId' AND lower(identifier_type) IN('edielid','ediel_id') AND is_verified AND(valid_from IS NULL OR valid_from<=(clock_timestamp()::date)) AND(valid_to IS NULL OR (clock_timestamp()::date)<=valid_to)) OR NOT EXISTS(SELECT FROM public.customer_contracts contract WHERE contract.id::text=m.scope->>'contractId' AND contract.company_id=c AND contract.customer_id::text=m.scope->>'customerId' AND contract.metering_point_id::text=m.scope->>'pointId' AND gridex_received_sources.production_contract_hash_v1(contract)=m.scope->>'contractHash') THEN RETURN false;END IF;
 IF fresh THEN current_scope:=gridex_supply_rescission.scope_v1(c,a.selector);IF current_scope IS DISTINCT FROM m.scope OR gridex_supply_rescission.send_day_block_v1(a,clock_timestamp()) IS NOT NULL THEN RETURN false;END IF;END IF;
 RETURN true;
END$$;

CREATE OR REPLACE FUNCTION public.ediel_review_supply_rescission_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid, p_review jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE gridex_intake_session_result_v1 jsonb; a gridex_supply_rescission.artifacts%rowtype;m gridex_supply_rescission.mandates%rowtype;rid uuid;missing jsonb:='[]';scope jsonb;source jsonb;clause text;BEGIN PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'review');
 -- Samma lås som köningen och utskicket, så att två underlag för samma avtal prövas efter varandra.
 PERFORM gridex_supply_rescission.lock_original_v1();
 IF gridex_supply_rescission.actor_v1(p_company_id,p_actor_user_id,'review') IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_reviewer_forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM gridex_supply_rescission.artifacts WHERE id=p_artifact_id AND company_id=p_company_id;
 IF a.id IS NULL OR a.submitted_by=p_actor_user_id THEN RAISE EXCEPTION 'supply_rescission_independent_reviewer_required';END IF;
 IF jsonb_typeof(p_review) IS DISTINCT FROM 'object' OR p_review-ARRAY['sourceHash','scopeHash','decision','reason','sourceClauseLocator','sourceClauseQuote','sourceClauseAttestation']<>'{}'::jsonb OR p_review ? 'sourceClauseAttestation' AND gridex_supply_rescission.clause_attested_page_v1(p_review) IS NULL OR p_review->>'sourceHash' IS DISTINCT FROM a.source_hash OR p_review->>'scopeHash' IS DISTINCT FROM a.scope_hash OR p_review->>'decision' NOT IN('approve','hold','reject') OR nullif(btrim(p_review->>'reason'),'') IS NULL OR length(p_review->>'reason')>2000 THEN RAISE EXCEPTION 'supply_rescission_review_binding_required';END IF;
 SELECT * INTO m FROM gridex_supply_rescission.mandates WHERE artifact_id=a.id AND company_id=p_company_id;
 IF m.id IS NOT NULL THEN gridex_intake_session_result_v1 := jsonb_build_object('status',CASE WHEN gridex_supply_rescission.mandate_current_v1(p_company_id,m.id) THEN 'authorized' ELSE 'held' END,'companyId',p_company_id,'artifactId',a.id,'mandateId',m.id,'missing',CASE WHEN gridex_supply_rescission.mandate_current_v1(p_company_id,m.id) THEN '[]'::jsonb ELSE '["current_legal_source_or_scope_held"]'::jsonb END); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'review'); RETURN gridex_intake_session_result_v1;END IF;
 scope:=gridex_supply_rescission.scope_v1(p_company_id,a.selector);
 source:=gridex_supply_rescission.source_basis_v1(a,p_actor_user_id);
 IF p_review->>'decision' IN('hold','reject') THEN missing:=jsonb_build_array('explicit_independent_legal_source_review_'||(p_review->>'decision'));
 ELSIF scope IS DISTINCT FROM a.scope THEN missing:='["actual_current_own_supply_contract_and_national_source_grammar"]';
 ELSIF source->>'status' IS DISTINCT FROM 'authorized' THEN missing:=source->'missing';
 ELSIF gridex_supply_rescission.send_day_block_v1(a,clock_timestamp()) IS NOT NULL THEN missing:=jsonb_build_array(gridex_supply_rescission.send_day_block_v1(a,clock_timestamp()));
 ELSE clause:=gridex_supply_rescission.clause_basis_v1(a,p_review);IF (clause IN('found','attested')) IS NOT TRUE THEN missing:=jsonb_build_array(clause);END IF;END IF;
 INSERT INTO gridex_supply_rescission.reviews(company_id,artifact_id,reviewer_user_id,decision,reason,source_clause_locator,source_clause_quote,missing,clause_attested_page,clause_attested_source_hash) VALUES(p_company_id,a.id,p_actor_user_id,CASE WHEN missing='[]'::jsonb THEN 'approved' WHEN p_review->>'decision'='reject' THEN 'rejected' ELSE 'held' END,p_review->>'reason',p_review->>'sourceClauseLocator',p_review->>'sourceClauseQuote',missing,CASE WHEN clause='attested' THEN gridex_supply_rescission.clause_attested_page_v1(p_review) END,CASE WHEN clause='attested' THEN a.source_hash END) RETURNING id INTO rid;
 IF clause='attested' THEN INSERT INTO public.audit_logs(company_id,actor_user_id,action,entity_type,entity_id,metadata) VALUES(p_company_id,p_actor_user_id,'ediel.supply_rescission.clause_attested','supply_rescission',rid,jsonb_build_object('artifactId',a.id,'reviewId',rid,'sourceHash',a.source_hash,'page',gridex_supply_rescission.clause_attested_page_v1(p_review)));END IF;
 IF missing<>'[]'::jsonb THEN gridex_intake_session_result_v1 := jsonb_build_object('status',CASE WHEN p_review->>'decision'='reject' THEN 'rejected' ELSE 'held' END,'companyId',p_company_id,'artifactId',a.id,'missing',missing); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'review'); RETURN gridex_intake_session_result_v1;END IF;
 INSERT INTO gridex_supply_rescission.mandates(company_id,environment,artifact_id,review_id,scope,source_hash,registered_termination) VALUES(p_company_id,a.environment,a.id,rid,a.scope,a.source_hash,source->'termination') RETURNING * INTO m;
 IF gridex_supply_rescission.mandate_current_v1(p_company_id,m.id) IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_postcommit_current_mandate_required';END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,action,entity_type,entity_id,metadata) VALUES(p_company_id,p_actor_user_id,'ediel.supply_rescission.mandate_created','supply_rescission',m.id,jsonb_build_object('artifactId',a.id,'sourceHash',a.source_hash,'scopeHash',a.scope_hash,'reviewId',rid,'sourceBasis',source));
 IF gridex_supply_rescission.actor_v1(p_company_id,p_actor_user_id,'review') IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_post_write_reviewer_forbidden' USING ERRCODE='42501';END IF;
 IF gridex_supply_rescission.mandate_current_v1(p_company_id,m.id) IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_post_write_current_mandate_required';END IF;
 gridex_intake_session_result_v1 := jsonb_build_object('status','authorized','companyId',p_company_id,'artifactId',a.id,'mandateId',m.id,'missing','[]'::jsonb); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'review'); RETURN gridex_intake_session_result_v1;
END$$;

-- Som tidigare. Den visar också om dagen för Z08H har passerat.

CREATE OR REPLACE FUNCTION public.ediel_read_supply_rescission_artifact_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid, p_include_bytes boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE gridex_intake_session_result_v1 jsonb; a gridex_supply_rescission.artifacts%rowtype;m gridex_supply_rescission.mandates%rowtype;r gridex_supply_rescission.reviews%rowtype;current boolean;registered jsonb;out jsonb;BEGIN PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, (SELECT s.customer_id FROM public.customer_supply_periods s WHERE s.company_id = p_company_id AND s.id = (SELECT (a0.selector->>'supplyPeriodId')::uuid FROM gridex_supply_rescission.artifacts a0 WHERE a0.company_id = p_company_id AND a0.id = p_artifact_id))); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'read');
 IF gridex_supply_rescission.actor_v1(p_company_id,p_actor_user_id,'read') IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_actor_forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM gridex_supply_rescission.artifacts WHERE id=p_artifact_id AND company_id=p_company_id;IF a.id IS NULL THEN RAISE EXCEPTION 'supply_rescission_artifact_unavailable';END IF;
 SELECT * INTO m FROM gridex_supply_rescission.mandates WHERE artifact_id=a.id AND company_id=p_company_id;
 SELECT * INTO r FROM gridex_supply_rescission.reviews WHERE artifact_id=a.id AND company_id=p_company_id ORDER BY reviewed_at DESC,id DESC LIMIT 1;
 IF coalesce(jsonb_typeof(a.issuer_receipt),'null')='null' THEN registered:=gridex_supply_rescission.registered_source_v1(a,NULL);END IF;
 current:=m.id IS NOT NULL AND gridex_supply_rescission.mandate_current_v1(p_company_id,m.id);
 out:=jsonb_build_object('status',CASE WHEN current THEN 'authorized' WHEN m.id IS NOT NULL THEN 'held' WHEN r.decision='rejected' THEN 'rejected' WHEN r.id IS NOT NULL THEN 'held' ELSE 'archived' END,'companyId',p_company_id,'artifactId',a.id,'mandateId',m.id,'sourceHash',a.source_hash,'scopeHash',a.scope_hash,'scope',a.scope,'sourceReference',a.source_reference,'sourceVersion',a.source_version,'mimeType',a.mime_type,'byteLength',octet_length(a.source_bytes),'missing',CASE WHEN current THEN '[]'::jsonb WHEN m.id IS NOT NULL THEN jsonb_build_array(coalesce(gridex_supply_rescission.send_day_block_v1(a,clock_timestamp()),'current_legal_source_or_scope_held')) WHEN registered IS NOT NULL AND (r.id IS NULL OR r.missing ? 'z08h_late_send_requires_reason' AND gridex_supply_rescission.send_day_block_v1(a,clock_timestamp()) IS NULL) THEN registered->'missing'||'["registered_rescission_separate_review"]'::jsonb ELSE coalesce(r.missing,'["authentic_legal_rescission_issuer_and_separate_qualified_review"]'::jsonb) END,'registeredBasis',registered,'submittedBy',a.submitted_by,'sendBlock',gridex_supply_rescission.send_day_block_v1(a,clock_timestamp()));
 IF p_include_bytes THEN IF a.source_bytes IS NULL OR encode(sha256(a.source_bytes),'hex') IS DISTINCT FROM a.source_hash THEN RAISE EXCEPTION 'supply_rescission_original_bytes_unavailable';END IF;out:=out||jsonb_build_object('bytesBase64',encode(a.source_bytes,'base64'));END IF;gridex_intake_session_result_v1 := out; PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'read'); RETURN gridex_intake_session_result_v1;
END$$;

-- En behörig person väljer att sända en försenad Z08H och skriver varför. Går bara mellan dagen efter
-- uppsägningen och hävningsdagen. Granskningen av underlaget krävs ändå. Beslutet sparas på uppgiften, som
-- klienter inte kan ändra, och inte på händelsen, som det godkända mandatet är bundet till.
CREATE FUNCTION public.ediel_approve_late_supply_rescission_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  a gridex_supply_rescission.artifacts%ROWTYPE;
  v_task uuid;
  v_block text;
  v_approval jsonb;
BEGIN
  IF gridex_supply_rescission.sender_v1(p_company_id, p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'late_supply_rescission_forbidden' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'late_supply_rescission_reason_required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM gridex_supply_rescission.artifacts x WHERE x.id = p_artifact_id AND x.company_id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supply_rescission_artifact_unavailable' USING ERRCODE = 'P0002';
  END IF;
  SELECT t.id INTO v_task FROM public.customer_operation_tasks t WHERE t.company_id = p_company_id AND t.task_type = 'grid_termination_notice'
    AND t.metadata ->> 'contractId' = a.scope ->> 'contractId' FOR UPDATE;
  v_block := gridex_supply_rescission.send_day_block_v1(a, clock_timestamp());
  IF v_block IS DISTINCT FROM 'z08h_late_send_requires_reason' THEN
    RAISE EXCEPTION 'late_supply_rescission_not_applicable:%', coalesce(v_block, 'not_late') USING ERRCODE = '55000';
  END IF;
  v_approval := jsonb_build_object('approvedBy', p_actor_user_id, 'approvedAt', clock_timestamp(), 'reason', btrim(p_reason), 'artifactId', a.id);
  UPDATE public.customer_operation_tasks t SET metadata = t.metadata || jsonb_build_object('lateSendApproval', v_approval), updated_at = now(), updated_by = p_actor_user_id
   WHERE t.company_id = p_company_id AND t.id = v_task;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'late_supply_rescission_task_missing' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'supply_rescission', a.id::text, 'ediel.supply_rescission.late_send_approved', v_approval,
    jsonb_build_object('taskId', v_task, 'customerContractId', a.scope ->> 'contractId'));
  RETURN jsonb_build_object('status', 'approved', 'artifactId', a.id);
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Uppgiften stängs av bevis och larmar tills beviset finns
-- ---------------------------------------------------------------------------

-- Den senast sända Z08H för avtalet, eller den som har ett positivt svar, med nätföretagets svar och Z05L. Har bolaget skarp Ediel räknas bara skarpa meddelanden.
CREATE FUNCTION gridex_supply_rescission.sent_rescission_v1(c uuid, contract text)
    RETURNS TABLE(message_id uuid, sent_at timestamp with time zone, aperak_outcome text, aperak_message_id uuid, aperak_received_at timestamp with time zone,
      end_message_id uuid, end_received_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT msg.id, msg.message_sent_at, ack.ack_outcome, ack.id, ack.received_at, z05.id, z05.received_at
    FROM gridex_supply_rescission.mandates m
    JOIN gridex_supply_rescission.outbound_operations o ON o.mandate_id = m.id AND o.company_id = m.company_id
    JOIN public.ediel_messages msg ON msg.id = o.message_id AND msg.company_id = o.company_id AND msg.message_sent_at IS NOT NULL
    LEFT JOIN LATERAL (SELECT s.ack_outcome, r.id, coalesce(r.message_received_at, s.correlated_at) AS received_at
        FROM gridex_ack_authority.source_correlations s JOIN public.ediel_messages r ON r.id = s.ack_message_id AND r.company_id = s.company_id
       WHERE s.company_id = o.company_id AND s.source_message_id = o.message_id AND s.environment = o.environment AND s.source_payload_hash = o.payload_hash
         AND (s.ack_outcome = 'negative' OR s.ack_family = 'APERAK')
       ORDER BY s.ack_outcome, 3, r.id LIMIT 1) ack ON true
    LEFT JOIN LATERAL (SELECT r.id, coalesce(r.message_received_at, e.recorded_at) AS received_at
        FROM gridex_supply_rescission.end_receipts e JOIN public.ediel_messages r ON r.id = e.source_message_id AND r.company_id = e.company_id
       WHERE e.company_id = o.company_id AND e.mandate_id = o.mandate_id AND e.original_message_id = o.message_id ORDER BY e.recorded_at LIMIT 1) z05 ON true
   WHERE m.company_id = c AND m.scope ->> 'contractId' = contract
     AND (o.environment = 'production' OR NOT EXISTS (SELECT 1 FROM public.tenant_ediel_profiles p WHERE p.company_id = c AND p.environment = 'production'
       AND p.market = 'electricity' AND p.is_enabled AND p.valid_from <= now() AND (p.valid_to IS NULL OR now() < p.valid_to)))
   ORDER BY ack.ack_outcome IS NOT DISTINCT FROM 'positive' DESC, msg.message_sent_at DESC, msg.id LIMIT 1
$$;

-- Z08H sänd och positivt APERAK: uppgiften stängs, med meddelandena som bevis. Z05L läggs till när den kommer.
-- Ett avvisat Z08H håller uppgiften öppen.
CREATE FUNCTION public.gridex_settle_rescission_notices_v1(p_checked_at timestamp with time zone, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  r record;
  v_facts jsonb;
  v_completed integer := 0;
  v_failed integer := 0;
BEGIN
  IF p_checked_at IS NULL THEN
    RAISE EXCEPTION 'termination_notice_invalid_input' USING ERRCODE = '22023';
  END IF;
  -- Behörigheter kan ha ändrats sedan den ansvariga utsågs.
  PERFORM public.gridex_set_termination_notice_responsible_v1(t.company_id, t.id) FROM public.customer_operation_tasks t
   WHERE t.task_type = 'grid_termination_notice' AND t.metadata ->> 'termination_kind' = 'rescission'
     AND t.status IN ('open','in_progress','blocked','action_required') AND NOT public.gridex_termination_handler_eligible_v1(t.assigned_to, t);
  FOR r IN SELECT t.id, t.company_id, t.status, t.metadata, z.*
      FROM public.customer_operation_tasks t
      CROSS JOIN LATERAL gridex_supply_rescission.sent_rescission_v1(t.company_id, t.metadata ->> 'contractId') z
     WHERE t.task_type = 'grid_termination_notice' AND t.metadata ->> 'termination_kind' = 'rescission'
       -- Ett avvisat Z08H från före en rättelse gäller den gamla uppgiften.
       AND (z.aperak_outcome IS DISTINCT FROM 'negative' OR z.aperak_message_id::text IS DISTINCT FROM t.metadata ->> 'rejectedAperakMessageId' AND z.sent_at >= coalesce((t.metadata ->> 'terminationKindSetAt')::timestamptz, '-infinity'))
       AND (t.status IN ('open','in_progress','blocked','action_required')
         OR (t.status = 'completed' AND NOT t.metadata ? 'z05lMessageId' AND t.resolved_at > p_checked_at - interval '1 year'))
     ORDER BY t.status = 'completed', t.due_at, t.id LIMIT least(greatest(coalesce(p_limit, 500), 1), 500)
  LOOP
    BEGIN
      v_facts := jsonb_strip_nulls(jsonb_build_object('z08hMessageId', r.message_id, 'z08hSentAt', r.sent_at,
        'onTime', (r.sent_at AT TIME ZONE 'Europe/Stockholm')::date <= ((r.metadata ->> 'terminatedAt')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,
        'aperakOutcome', r.aperak_outcome, 'aperakMessageId', r.aperak_message_id, 'aperakReceivedAt', r.aperak_received_at,
        'z05lMessageId', r.end_message_id, 'z05lReceivedAt', r.end_received_at));
      CONTINUE WHEN r.metadata @> v_facts AND (r.status = 'completed' OR r.aperak_outcome IS DISTINCT FROM 'positive');
      UPDATE public.customer_operation_tasks t
         -- Svaret på en tidigare avvisad Z08H får inte stå kvar som svar på en ny.
         SET metadata = (t.metadata - ARRAY['aperakOutcome','aperakMessageId','aperakReceivedAt']) || v_facts, updated_at = p_checked_at,
             title = CASE r.aperak_outcome WHEN 'positive' THEN 'Hävningen är anmäld med Z08H' WHEN 'negative' THEN 'Nätföretaget har avvisat Z08H' ELSE 'Z08H är sänd – invänta positivt APERAK i dag' END,
             status = CASE WHEN r.aperak_outcome = 'positive' THEN 'completed' ELSE t.status END,
             resolved_at = CASE WHEN r.aperak_outcome = 'positive' THEN coalesce(t.resolved_at, r.aperak_received_at) ELSE t.resolved_at END
       WHERE t.company_id = r.company_id AND t.id = r.id;
      IF r.aperak_outcome = 'positive' AND r.status <> 'completed' THEN v_completed := v_completed + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      RAISE WARNING 'termination_notice_not_settled: %', SQLSTATE;
    END;
  END LOOP;
  RETURN jsonb_build_object('completed', v_completed, 'failed', v_failed);
END;
$$;

-- Som tidigare, med en rubrik som stämmer för hävning.
CREATE OR REPLACE FUNCTION public.gridex_mark_termination_grid_notice_overdue_v1(p_company_id uuid, p_task_id uuid, p_checked_at timestamp with time zone, p_edition_hash text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'termination_notice_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_task_id IS NULL OR p_checked_at IS NULL OR p_edition_hash IS NULL OR p_edition_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'termination_notice_invalid_input' USING ERRCODE = '22023';
  END IF;
  UPDATE public.customer_operation_tasks t
    SET priority = 'urgent',
        title = CASE WHEN t.metadata ->> 'termination_kind' IS DISTINCT FROM 'rescission' THEN 'Uppsägningen är inte anmäld till nätföretaget – fristen har passerat'
          WHEN t.metadata ->> 'aperakOutcome' = 'negative' THEN t.title
          WHEN t.metadata ->> 'z08hSentAt' IS NOT NULL THEN 'Z08H är sänd men positivt APERAK saknas'
          ELSE 'Z08H är inte sänd – dagen för hävningen av avtalet har passerat' END,
        updated_at = p_checked_at,
        metadata = t.metadata || jsonb_build_object('overdue',true,'overdueCheckedAt',p_checked_at,'overdueEditionHash',p_edition_hash)
    WHERE t.company_id = p_company_id AND t.id = p_task_id AND t.task_type = 'grid_termination_notice'
      AND t.status NOT IN ('completed','cancelled') AND t.due_at < date_trunc('milliseconds', p_checked_at)
      AND coalesce((t.metadata->>'overdue')::boolean, false) = false;
  RETURN FOUND;
END;
$_$;

-- Uppgiften är bolagets bevis för att anmälan har gjorts. Den stängs därför bara av funktionerna här,
-- aldrig genom en allmän statusändring, och uppgifterna i den ändras inte av en klient.
CREATE FUNCTION public.gridex_guard_termination_notice_task_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF current_user IN ('anon','authenticated','service_role') AND (TG_OP = 'DELETE'
      OR (OLD.status IN ('done','completed','cancelled') OR NEW.status IN ('done','completed','cancelled')) AND NEW.status IS DISTINCT FROM OLD.status
      OR NEW.metadata IS DISTINCT FROM OLD.metadata OR NEW.due_at IS DISTINCT FROM OLD.due_at OR NEW.task_type IS DISTINCT FROM OLD.task_type
      OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id) THEN
    RAISE EXCEPTION 'termination_notice_requires_evidence' USING ERRCODE = '55000';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
CREATE TRIGGER customer_operation_tasks_termination_notice_guard BEFORE UPDATE OR DELETE ON public.customer_operation_tasks
  FOR EACH ROW WHEN (OLD.task_type = 'grid_termination_notice') EXECUTE FUNCTION public.gridex_guard_termination_notice_task_v1();

CREATE INDEX customer_operation_tasks_open_termination_notice_idx ON public.customer_operation_tasks (created_at)
  WHERE task_type = 'grid_termination_notice' AND status IN ('open','in_progress','blocked','action_required');

-- Ett larm per uppgift och läge: direkt, när dagen har passerat, när svaret saknas och när Z08H har avvisats.
-- Svaret väntas till slutet av den dag Z08H sändes, även när den sändes sent. Efter en avvisning och rättelse larmar
-- uppgiften på nytt. Vid hävning är den ansvariga alltid någon som får godkänna. Annars säger larmet att ansvarig saknas, eller att
-- ingen i bolaget får godkänna.
CREATE FUNCTION public.gridex_termination_notice_alarms_v1() RETURNS TABLE(event_key text, kind text, company_id uuid, environment text,
  occurred_at timestamp with time zone, due_at timestamp with time zone, link_path text, responsible uuid, critical boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT 'task:' || t.id || ':' || s.state || CASE WHEN s.state = 'rescission_rejected' THEN ':' || (t.metadata ->> 'aperakMessageId') WHEN s.state = 'rescission_unanswered' THEN ':' || (t.metadata ->> 'z08hMessageId')
          WHEN s.state LIKE 'rescission%' THEN coalesce(':' || (t.metadata ->> 'rejectedAperakMessageId'), '') ELSE '' END
        || CASE WHEN s.state LIKE 'rescission%' THEN coalesce(':' || (t.metadata ->> 'responsibleReplacedBy'), '') ELSE '' END,
      'termination_' || s.state, t.company_id, NULL::text, t.created_at, t.due_at, '/admin/operations/lagkrav#uppsagning'::text, p.responsible, true
    FROM public.customer_operation_tasks t
    CROSS JOIN LATERAL (SELECT CASE WHEN t.metadata ->> 'termination_kind' IS DISTINCT FROM 'rescission'
      OR public.gridex_termination_handler_eligible_v1(t.assigned_to, t) THEN t.assigned_to END AS responsible) p
    CROSS JOIN LATERAL (SELECT CASE
      WHEN t.metadata ->> 'termination_kind' IS DISTINCT FROM 'rescission' THEN CASE WHEN t.due_at < now() THEN 'notice_late' ELSE 'notice_today' END
      WHEN t.metadata ->> 'aperakOutcome' = 'negative' THEN 'rescission_rejected'
      WHEN t.metadata ->> 'z08hSentAt' IS NOT NULL THEN CASE WHEN t.due_at < now()
        AND ((t.metadata ->> 'z08hSentAt')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date < (now() AT TIME ZONE 'Europe/Stockholm')::date THEN 'rescission_unanswered' END
      WHEN t.due_at < now() THEN 'rescission_late'
      WHEN p.responsible IS NOT NULL THEN 'rescission_today'
      WHEN EXISTS (SELECT 1 FROM public.company_memberships m WHERE m.company_id = t.company_id
        AND public.gridex_termination_handler_eligible_v1(m.user_id, t)) THEN 'rescission_unassigned'
      ELSE 'rescission_no_approver' END AS state) s
   WHERE t.task_type = 'grid_termination_notice' AND t.status IN ('open','in_progress','blocked','action_required') AND t.company_id IS NOT NULL AND s.state IS NOT NULL
$$;

-- LARMKÖN: källorna som redan finns lämnas orörda under eget namn. Kön är de och uppsägningarna.
-- 20261226800000 ersätter hela kön. Kom den efter den här skulle uppsägningarna sluta larma utan att
-- något syntes. Därför avbryts migreringen om bytets larm (T24) inte redan finns i kön.
-- En senare migrering som ändrar de äldre källorna ska ersätta gridex_ops_alarm_mail_queue_sources_v1.
DO $$
DECLARE
  v_queue regprocedure := to_regprocedure('public.gridex_ops_alarm_mail_queue_v1()');
  v_sources regprocedure := to_regprocedure('public.gridex_ops_alarm_mail_queue_sources_v1()');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = coalesce(v_sources, v_queue) AND strpos(p.prosrc, '''switch24h:''') > 0) THEN
    RAISE EXCEPTION 'supplier_termination_alarm_queue_requires_20261226800000' USING ERRCODE = '55000',
      HINT = 'Kör 20261226800000_switch_t24_from_messages.sql först. Annars skriver den över larmen för uppsägningar.';
  END IF;
  -- Vid en omkörning är källorna redan namnbytta.
  IF v_sources IS NULL THEN
    ALTER FUNCTION public.gridex_ops_alarm_mail_queue_v1() RENAME TO gridex_ops_alarm_mail_queue_sources_v1;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_mail_queue_v1() RETURNS TABLE(event_key text, kind text, company_id uuid, company_name text,
  environment text, occurred_at timestamptz, due_at timestamptz, link_path text, outbox_company_id uuid, recipient_email text, urgent boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT * FROM public.gridex_ops_alarm_mail_queue_sources_v1()
  UNION ALL
  -- Bolagets egen uppsägning av ett uttagsavtal: Z08H eller skriftlig anmälan samma dag.
  -- Mottagaren väljs som för övriga larm: den ansvariga, bolagets driftkontakt, driftens adress. En hävning utan
  -- någon som får godkänna larmar både bolagets driftkontakt och driftens adress.
  SELECT a.event_key || r.suffix, a.kind, a.company_id, c.name, a.environment, a.occurred_at, a.due_at, a.link_path, a.company_id, r.email,
    coalesce(a.critical, false) OR coalesce(a.due_at <= now() + 2 * public.gridex_ops_alarm_gather_window_v1(), false)
    FROM public.gridex_termination_notice_alarms_v1() a
    JOIN public.companies c ON c.id = a.company_id
    LEFT JOIN public.ops_alarm_mail_settings s ON s.id
    CROSS JOIN LATERAL (SELECT public.gridex_ops_alarm_staff_email_v1(a.responsible, a.company_id) AS responsible,
      public.gridex_ops_alarm_staff_email_v1(public.gridex_company_operations_contact_user_v1(a.company_id, coalesce(a.environment, 'production')), a.company_id) AS contact) e
    CROSS JOIN LATERAL (SELECT '' AS suffix, coalesce(e.responsible, e.contact, s.recipient_email) AS email
      UNION ALL
      SELECT ':larmadress', s.recipient_email WHERE a.kind LIKE 'termination\_rescission\_%' AND e.responsible IS NULL
        AND e.contact IS NOT NULL AND lower(s.recipient_email) <> lower(e.contact)) r
   WHERE NOT EXISTS (SELECT 1 FROM public.ops_alarm_mails m WHERE m.event_key = a.event_key || r.suffix)
$$;


-- ---------------------------------------------------------------------------
-- 5. Annan uppsägning: skriftlig anmälan på en godkänd kontaktväg
-- ---------------------------------------------------------------------------

-- Som v2, men Ediel är ingen kontaktväg för annan uppsägning, och innehållet i anmälan sparas.
CREATE FUNCTION public.gridex_complete_termination_grid_notice_v3(p_company_id uuid, p_task_id uuid, p_notified_at timestamp with time zone, p_channel_id uuid,
  p_receipt_reference text, p_recipient_ediel_id text, p_content text, p_actor_user_id uuid, p_recorded_at timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  -- Samma uttryck som för kvittot: ett internt köbesked är ingen anmälan.
  internal_queue constant text :=
    '(^|[^[:alnum:]])(intern[[:alpha:]]*[[:space:]_-]*(kö|queue)[[:alpha:]]*|internal[[:space:]_-]*queue[[:alpha:]]*|köbesked|köad|köat|queued|outbox|utkorg[[:alpha:]]*)([^[:alnum:]]|$)';
  v_kind text;
  v_content text := btrim(coalesce(p_content, ''));
  v_result jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'termination_notice_company_required' USING ERRCODE = '22023';
  END IF;
  SELECT t.metadata ->> 'termination_kind' INTO v_kind FROM public.customer_operation_tasks t
   WHERE t.company_id = p_company_id AND t.id = p_task_id AND t.task_type = 'grid_termination_notice' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'termination_notice_task_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF v_kind = 'rescission' THEN
    RAISE EXCEPTION 'termination_notice_rescission_requires_z08h' USING ERRCODE = '55000';
  END IF;
  IF v_kind IS DISTINCT FROM 'other' THEN
    RAISE EXCEPTION 'termination_notice_kind_missing' USING ERRCODE = '55000';
  END IF;
  IF length(v_content) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'termination_notice_content_required' USING ERRCODE = '22023';
  END IF;
  IF lower(v_content) ~ internal_queue THEN
    RAISE EXCEPTION 'termination_notice_internal_queue' USING ERRCODE = '22023';
  END IF;
  IF p_channel_id IS NULL THEN
    RAISE EXCEPTION 'termination_notice_channel_not_approved' USING ERRCODE = '22023';
  END IF;
  v_result := public.gridex_complete_termination_grid_notice_v2(p_company_id, p_task_id, p_notified_at, p_channel_id::text, p_receipt_reference,
    p_recipient_ediel_id, p_actor_user_id, p_recorded_at);
  UPDATE public.customer_operation_tasks t SET metadata = t.metadata || jsonb_build_object('noticeContent', v_content)
   WHERE t.company_id = p_company_id AND t.id = p_task_id;
  RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Underlagen som väntar, så att granskaren hittar dem utan referens
-- ---------------------------------------------------------------------------

-- Underlag i bolaget som inte är avslagna, inte är sända och vars hävningsdag inte har passerat. Samma läsrätt som
-- för ett enskilt underlag. En skyddad kunds underlag visas bara för den som har rätten till skyddade kunder.
CREATE FUNCTION public.ediel_list_waiting_supply_rescissions_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_protected boolean;
BEGIN
  IF gridex_supply_rescission.actor_v1(p_company_id, p_actor_user_id, 'read') IS NOT TRUE THEN
    RAISE EXCEPTION 'supply_rescission_actor_forbidden' USING ERRCODE = '42501';
  END IF;
  v_protected := public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.protected_identity.manage');
  RETURN (SELECT coalesce(jsonb_agg(x.item ORDER BY x.archived_at DESC, x.id), '[]'::jsonb) FROM (
    SELECT a.id, a.archived_at, jsonb_build_object('artifactId', a.id, 'reference', a.source_reference, 'point', a.scope ->> 'externalPoint',
        'effectiveAt', a.scope ->> 'effectiveAt', 'archivedAt', a.archived_at, 'own', a.submitted_by = p_actor_user_id,
        'status', CASE WHEN m.id IS NOT NULL THEN 'approved' WHEN r.id IS NOT NULL THEN 'held' ELSE 'archived' END) AS item
      FROM gridex_supply_rescission.artifacts a
      LEFT JOIN gridex_supply_rescission.mandates m ON m.artifact_id = a.id AND m.company_id = a.company_id
      LEFT JOIN LATERAL (SELECT v.id, v.decision FROM gridex_supply_rescission.reviews v WHERE v.artifact_id = a.id AND v.company_id = a.company_id
        ORDER BY v.reviewed_at DESC, v.id DESC LIMIT 1) r ON true
     WHERE a.company_id = p_company_id AND r.decision IS DISTINCT FROM 'rejected'
       AND gridex_supply_rescission.calendar_cutoff_v1((a.scope ->> 'effectiveAt')::timestamptz, clock_timestamp())
       AND NOT EXISTS (SELECT 1 FROM gridex_supply_rescission.outbound_operations o WHERE o.company_id = a.company_id AND o.mandate_id = m.id)
       AND NOT gridex_supply_rescission.other_original_v1(a)
       AND (v_protected OR NOT gridex_protected_customers.is_protected_v1(p_company_id, (a.scope ->> 'customerId')::uuid))
     ORDER BY a.archived_at DESC, a.id LIMIT 100) x);
END;
$$;

-- ---------------------------------------------------------------------------
-- Behörigheter: bara servern kör kommandona, de interna funktionerna når ingen klient.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  v_function regprocedure;
BEGIN
  FOREACH v_function IN ARRAY ARRAY[
    'public.gridex_complaint_block_gaps_v2(uuid,uuid,uuid,uuid,date,date,text)',
    'public.gridex_rescission_bars_v1(uuid,uuid,uuid,date,boolean,date)',
    'public.gridex_termination_notice_text_v1(public.customer_operation_tasks,text)',
    'public.gridex_apply_termination_kind_v1(uuid,uuid,text,date,boolean,date,text,uuid,timestamptz)',
    'public.gridex_company_handler_eligible_v1(uuid,uuid,text,uuid)',
    'public.gridex_termination_handler_eligible_v1(uuid,public.customer_operation_tasks)',
    'public.gridex_termination_notice_responsible_v1(public.customer_operation_tasks)',
    'gridex_supply_rescission.artifact_responsible_v1()',
    'gridex_supply_rescission.other_original_v1(gridex_supply_rescission.artifacts)',
    'gridex_supply_rescission.original_may_be_sent_v1(gridex_supply_rescission.outbound_operations)',
    'gridex_supply_rescission.replaced_original_queue_v1()',
    'public.gridex_set_termination_notice_responsible_v1(uuid,uuid)',
    'public.gridex_ops_alarm_mail_queue_sources_v1()',
    'public.gridex_termination_notice_alarms_v1()',
    'public.gridex_guard_termination_notice_task_v1()',
    'gridex_supply_rescission.termination_blocks_v1(gridex_supply_rescission.artifacts)',
    'gridex_supply_rescission.send_day_block_v1(gridex_supply_rescission.artifacts,timestamptz)',
    'gridex_supply_rescission.sent_rescission_v1(uuid,text)']::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', v_function);
  END LOOP;
  FOREACH v_function IN ARRAY ARRAY[
    'public.gridex_record_supplier_termination_withdrawal_v3(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid,text,boolean,date,text)',
    'public.gridex_correct_supplier_termination_kind_v1(uuid,uuid,uuid,text,date,boolean,date,text,text,uuid)',
    'public.gridex_termination_notice_people_v1(uuid,uuid,uuid[])',
    'public.ediel_list_waiting_supply_rescissions_v1(uuid,uuid)',
    'public.gridex_assign_termination_notice_v1(uuid,uuid,uuid,uuid)',
    'public.ediel_approve_late_supply_rescission_v1(uuid,uuid,uuid,text)',
    'public.gridex_settle_rescission_notices_v1(timestamptz,integer)',
    'public.gridex_mark_termination_grid_notice_overdue_v1(uuid,uuid,timestamptz,text)',
    'public.gridex_ops_alarm_mail_queue_v1()',
    'public.gridex_complete_termination_grid_notice_v3(uuid,uuid,timestamptz,uuid,text,text,text,uuid,timestamptz)']::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_function);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_function);
  END LOOP;
END
$$;

-- De gamla vägarna frågade inte efter slaget, prövade klagomål bara för uppsägningsdagen och godtog Ediel som kontaktväg.
REVOKE EXECUTE ON FUNCTION public.gridex_record_supplier_termination_withdrawal_v2(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.gridex_complete_termination_grid_notice_v2(uuid,uuid,timestamptz,text,text,text,uuid,timestamptz) FROM service_role;

RESET statement_timeout;
RESET lock_timeout;
