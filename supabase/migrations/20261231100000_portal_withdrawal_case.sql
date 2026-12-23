-- Avtalsgranskning 2026-12-17: ångerfunktionen i kundportalen (lag 2005:59
-- 2 kap. 10 a §). Framåtmigrering; inga tidigare migreringar ändras.
--
-- AVT-046: en ånger sparar den exakta mottagningstidpunkten (receivedAt, ISO i
--   UTC) och den svenska dagen (receivedOn), fristens sista dag och dess grund,
--   om leverans faktiskt har startat (skilt från kundens uttryckliga begäran om
--   tidig start, AVT-045) och det driftärende som ångern hör till. De nya
--   nycklarna läggs till i listan över tillåtna detaljnycklar (minsta data).
-- AVT-051: högst en öppen ånger per bolag och avtal. Det tidigare unika indexet
--   innehöll händelsedagen, så två tryck kl. 23.59.59 och 00.00.00 svensk tid
--   kunde ge två öppna ångrar. Ett partiellt unikt index ersätter dygnsnyckeln
--   för avtalsbundna ångrar; övriga slag behåller sin nyckel oförändrad.
--   Finns redan dubbletter stoppas migreringen med ett tydligt fel, så att ingen
--   rättslig post stängs automatiskt.
-- AVT-047: public.gridex_register_portal_withdrawal_v1 sparar ångern och
--   skapar, eller kopplar till, ett öppet ångerärende för avtalet (case_type
--   'withdrawal') i samma transaktion. Ett öppet uppföljningsärende
--   (customer_withdrawal_followup) på avtalets mätpunkt eller anläggning spärrar
--   nya byten och starter genom de befintliga livscykelspärrarna
--   (lib/operations/switchLifecycleBlocks.ts) tills personalen har prövat ångern.
--   Funktionen tar samma rådgivande lås per bolag och avtal som personalens
--   ångerregistrering. Inga marknadsmeddelanden skapas eller ändras här.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_customer_legal_allowed_keys_v1(p_kind text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $body$
  SELECT CASE p_kind
    WHEN 'withdrawal_request' THEN ARRAY['receiptReference','channel','earlyStartRequested','compensationOre','withinDeadline',
      'receivedAt','receivedOn','lastWithdrawalDay','deadlineBasis','actualSupplyStarted','customerCaseId']
    WHEN 'contract_end_notice' THEN ARRAY['contractEndsOn','channel','noticeReference']
    WHEN 'dynamic_price_consent' THEN ARRAY['riskInformationVersion','channel']
    WHEN 'terms_change_notice' THEN ARRAY['effectiveOn','consumer','noticeReference','channel']
    WHEN 'final_invoice_watch' THEN ARRAY['supplyEndedOn','invoiceReference']
    WHEN 'preliminary_billing_watch' THEN ARRAY['firstPreliminaryPeriodStart','reductionPercent','watchStart','watchEnd','supplyPeriodId']
    WHEN 'grid_agreement_evidence' THEN ARRAY['source']
    WHEN 'social_services_notice' THEN ARRAY['municipalityCode','paymentDemandReference','paymentDemandSentOn','protectedCustomer','chosenMeasure']
    WHEN 'estate_case' THEN ARRAY['estateKind','representativeRole','representativeVerified','contractDecision','documentReference']
  END
$body$;
REVOKE ALL ON FUNCTION public.gridex_customer_legal_allowed_keys_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_legal_allowed_keys_v1(text) TO service_role;

DO $duplicates$
DECLARE
  v_contracts integer;
BEGIN
  SELECT count(*) INTO v_contracts FROM (
    SELECT 1 FROM public.customer_legal_records r
     WHERE r.kind = 'withdrawal_request' AND r.closed_at IS NULL AND r.contract_id IS NOT NULL
     GROUP BY r.company_id, r.contract_id HAVING count(*) > 1
  ) duplicates;
  IF v_contracts > 0 THEN
    RAISE EXCEPTION 'customer_legal_open_withdrawal_duplicates' USING ERRCODE = '23505',
      DETAIL = format('%s avtal har mer än en öppen ånger.', v_contracts),
      HINT = 'Den första begäran gäller. Stäng de senare med gridex_close_customer_legal_record_v1 och kör migreringen igen.';
  END IF;
END
$duplicates$;

CREATE UNIQUE INDEX IF NOT EXISTS customer_legal_records_open_withdrawal_uidx
  ON public.customer_legal_records (company_id, contract_id)
  WHERE kind = 'withdrawal_request' AND closed_at IS NULL AND contract_id IS NOT NULL;

-- The day key stays for every other kind and for a withdrawal without a contract.
CREATE UNIQUE INDEX IF NOT EXISTS customer_legal_records_identity_v2_uidx
  ON public.customer_legal_records (company_id, kind, customer_id, coalesce(contract_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(metering_point_id, '00000000-0000-0000-0000-000000000000'::uuid), occurred_on,
    -- Same segment identity as 20261220000300: two watches of one day differ by supply period and watch window.
    (CASE WHEN kind = 'preliminary_billing_watch' THEN coalesce(details->>'supplyPeriodId', '') ELSE '' END),
    (CASE WHEN kind = 'preliminary_billing_watch' THEN coalesce(details->>'watchStart', '') ELSE '' END),
    (CASE WHEN kind = 'preliminary_billing_watch' THEN coalesce(details->>'watchEnd', '') ELSE '' END))
  WHERE kind <> 'withdrawal_request' OR contract_id IS NULL;
DROP INDEX IF EXISTS public.customer_legal_records_identity_uidx;

CREATE OR REPLACE FUNCTION public.gridex_register_portal_withdrawal_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_contract_id uuid,
  p_actor_user_id uuid,
  p_received_at timestamptz,
  p_details jsonb,
  p_legal_basis text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_reference text := p_details->>'receiptReference';
  v_received_on date;
  v_last_day date;
  v_contract record;
  v_open record;
  v_site uuid;
  v_meter uuid;
  v_scenario text;
  v_case_id uuid;
  v_case_attached boolean := false;
  v_task_id uuid;
  v_details jsonb;
  v_record_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_customer_id IS NULL OR p_contract_id IS NULL OR p_actor_user_id IS NULL
     OR p_received_at IS NULL OR jsonb_typeof(p_details) IS DISTINCT FROM 'object'
     OR coalesce(v_reference, '') !~ '^ANGER-[0-9A-F]{8}$' OR p_details->>'channel' IS DISTINCT FROM 'portal' THEN
    RAISE EXCEPTION 'portal_withdrawal_invalid_input' USING ERRCODE = '22023';
  END IF;
  v_received_on := (p_received_at AT TIME ZONE 'Europe/Stockholm')::date;
  -- The receipt the customer sees and the stored record must name the same day.
  IF p_details->>'receivedOn' IS DISTINCT FROM v_received_on::text THEN
    RAISE EXCEPTION 'portal_withdrawal_receipt_day_mismatch' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_last_day := nullif(p_details->>'lastWithdrawalDay', '')::date;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'portal_withdrawal_invalid_input' USING ERRCODE = '22023';
  END;

  -- The same lock as the staff withdrawal registration of this contract, so
  -- two presses (also across midnight) and a staff registration are serial.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':' || p_contract_id::text, 0));

  SELECT c.id, c.site_id, c.customer_site_id, c.metering_point_id, c.agreement_channel, c.is_distance_agreement,
         c.signed_at, c.actual_start_at, c.actual_start_date
    INTO v_contract
    FROM public.customer_contracts c
   WHERE c.id = p_contract_id AND c.company_id = p_company_id AND c.customer_id = p_customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal_withdrawal_contract_not_found' USING ERRCODE = 'P0002'; END IF;

  -- First press wins: an open withdrawal of the contract answers.
  SELECT r.id, r.occurred_on, r.details INTO v_open
    FROM public.customer_legal_records r
   WHERE r.company_id = p_company_id AND r.kind = 'withdrawal_request' AND r.contract_id = p_contract_id AND r.closed_at IS NULL
   ORDER BY r.created_at, r.id
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('existing', true, 'recordId', v_open.id, 'occurredOn', v_open.occurred_on, 'details', v_open.details);
  END IF;

  v_site := coalesce(v_contract.site_id, v_contract.customer_site_id);
  v_meter := v_contract.metering_point_id;

  -- Attach to the contract's open withdrawal case (for example one staff
  -- registered), so the contract never gets a second open case from here.
  SELECT w.id INTO v_case_id
    FROM public.customer_cases w
   WHERE w.company_id = p_company_id AND w.customer_id = p_customer_id AND w.customer_contract_id = p_contract_id
     AND w.case_type = 'withdrawal' AND w.status NOT IN ('resolved', 'cancelled', 'closed')
   ORDER BY w.created_at, w.id
   LIMIT 1;
  IF FOUND THEN
    v_case_attached := true;
  ELSE
    v_scenario := CASE
      WHEN v_contract.actual_start_at IS NOT NULL OR v_contract.actual_start_date IS NOT NULL THEN 'cannot_stop_switch'
      WHEN EXISTS (
        SELECT 1 FROM public.supplier_switch_requests s
         WHERE s.company_id = p_company_id AND s.customer_id = p_customer_id
           AND (s.contract_id = p_contract_id OR s.customer_contract_id = p_contract_id) AND s.submitted_at IS NOT NULL
      ) THEN 'after_prodat_before_start'
      ELSE 'before_prodat_sent'
    END;
    INSERT INTO public.customer_cases (
      company_id, customer_id, site_id, metering_point_id, customer_contract_id,
      case_type, status, priority, title, description, reason_category,
      agreement_channel, is_distance_agreement, agreement_created_at, withdrawal_deadline_at, withdrawal_requested_at,
      withdrawal_possible, switch_can_be_stopped, delivery_start_at, withdrawal_scenario,
      cancellation_required, cancellation_status, billing_blocked, billing_manual_review,
      next_action, source, metadata, created_by, updated_by
    ) VALUES (
      p_company_id, p_customer_id, v_site, v_meter, p_contract_id,
      'withdrawal', 'action_required', 'high', 'Ånger mottagen',
      'Ånger via kundportalen. Kvittonummer ' || v_reference || '.', 'withdrawal',
      v_contract.agreement_channel, coalesce(v_contract.is_distance_agreement, false), v_contract.signed_at,
      CASE WHEN v_last_day IS NOT NULL THEN ((v_last_day + 1)::timestamp AT TIME ZONE 'Europe/Stockholm') - interval '1 microsecond' END,
      p_received_at,
      -- Unknown (null) stays possible: staff assess it; only a late request is not.
      p_details->>'withinDeadline' IS DISTINCT FROM 'false', v_scenario <> 'cannot_stop_switch', v_contract.actual_start_at, v_scenario,
      false, CASE WHEN v_scenario = 'before_prodat_sent' THEN 'not_required' ELSE 'manual_review' END, false, true,
      'Pröva ångern: kontrollera fristen, stoppa byte, utskick och fakturering vid behov och besvara kunden.',
      'customer_portal_withdrawal_v1',
      jsonb_build_object('scopeType', 'contract', 'scopeId', p_contract_id, 'decisionType', 'withdrawal',
        'receivedChannel', 'web_form', 'receiptReference', v_reference, 'pendingStaffDecision', true),
      p_actor_user_id, p_actor_user_id
    ) RETURNING id INTO v_case_id;
  END IF;

  -- The open follow-up is the hold the switch and start paths already honour.
  SELECT t.id INTO v_task_id
    FROM public.customer_operation_tasks t
   WHERE t.company_id = p_company_id AND t.customer_id = p_customer_id AND t.task_type = 'customer_withdrawal_followup'
     AND t.status IN ('open', 'in_progress', 'blocked') AND t.metadata->>'contractId' = p_contract_id::text
   ORDER BY t.created_at, t.id
   LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.customer_operation_tasks (
      company_id, customer_id, site_id, metering_point_id, task_type, status, priority, title, description, metadata, created_by, updated_by
    ) VALUES (
      p_company_id, p_customer_id, CASE WHEN v_meter IS NULL THEN v_site END, v_meter, 'customer_withdrawal_followup', 'open', 'high',
      'Pröva ånger från kundportalen',
      'Kunden har ångrat avtalet i kundportalen. Nya byten och starter är spärrade tills ångern är prövad.',
      jsonb_build_object('scopeType', 'contract', 'scopeId', p_contract_id, 'contractId', p_contract_id, 'customerCaseId', v_case_id,
        'receiptReference', v_reference, 'decisionType', 'withdrawal', 'source', 'customer_portal_withdrawal_v1',
        'reasonCategory', 'Ånger mottagen i kundportalen'),
      p_actor_user_id, p_actor_user_id
    ) RETURNING id INTO v_task_id;
  END IF;

  v_details := p_details || jsonb_build_object('customerCaseId', v_case_id::text);
  v_record_id := public.gridex_record_customer_legal_event_v1(p_company_id, 'withdrawal_request',
    jsonb_build_object('customerId', p_customer_id, 'contractId', p_contract_id, 'occurredOn', v_received_on,
      'details', v_details, 'legalBasis', p_legal_basis),
    p_actor_user_id);

  INSERT INTO public.customer_case_events (company_id, customer_case_id, customer_id, event_type, event_status, message, payload, created_by)
  VALUES (p_company_id, v_case_id, p_customer_id, 'portal_withdrawal_received', 'warning',
    'Kunden ångrade avtalet i kundportalen. Kvittonummer ' || v_reference || '.',
    jsonb_build_object('receiptReference', v_reference, 'legalRecordId', v_record_id, 'receivedAt', p_details->'receivedAt',
      'withinDeadline', p_details->'withinDeadline', 'followUpTaskId', v_task_id, 'attachedToExistingCase', v_case_attached),
    p_actor_user_id);

  RETURN jsonb_build_object('existing', false, 'recordId', v_record_id, 'caseId', v_case_id, 'caseAttached', v_case_attached,
    'taskId', v_task_id, 'occurredOn', v_received_on, 'details', v_details);
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_register_portal_withdrawal_v1(uuid, uuid, uuid, uuid, timestamptz, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_register_portal_withdrawal_v1(uuid, uuid, uuid, uuid, timestamptz, jsonb, text) TO service_role;
