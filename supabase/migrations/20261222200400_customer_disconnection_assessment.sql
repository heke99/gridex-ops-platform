-- C02/C06 (R44.3 rad 98 och 102) och betalningsuppmaningens egna bevis (C03/C04,
-- C07/C08), ägarbeslut 2026-12-21. Källor (r443/fristprovning.jsonl:113–118):
--   C02 EL 11 kap. 2 §, C06 L 16 kap. 2 §: uppmaning med individuellt skälig tid för
--   rättelse; tiden ska ha löpt ut utan rättelse; utom vid utebliven betalning ska
--   uppmaningen innehålla information om möjligt avbrott; skadevillkoret prövas separat;
--   kräver dokumenterad bedömning.
--   C03/C07: delgivning av betalningsuppmaning med information om möjligt avbrott och
--   i god tid om alternativ; särskilj delgivning. C04/C08: socialnämnden meddelas
--   samtidigt med uppmaningen; spåra båda händelserna.
--
-- 1. customer_disconnection_reviews får den dokumenterade bedömningen (orsak,
--    väsentlighet, uppmaningens dag och rättelsetid, rättelse, varning, skaderisk,
--    aktuella betalningsfakta) och ett uttryckligt manuellt beslut. En bedömning utan
--    registrerande användare räknas inte.
-- 2. customer_payment_demands är betalningsuppmaningen och dess avsändning som eget
--    bevis, registrerat av en användare och bundet till samma bolag, kund, avtal,
--    mätpunkt, uppmaningsreferens och den underrättelse som skickades i samma utskick.
--    Delgivningen registreras separat en gång. Raderna ändras i övrigt aldrig.
-- 3. Gallring i samma funktion och klass som underrättelsen
--    (gridex_purge_customer_legal_records_v1, ägarbeslut 2026-12-10, övriga slag:
--    3 år från stängning eller händelse, inte vid legal hold). Uppmaningen följer sin
--    underrättelse (ON DELETE CASCADE, som energy_sharing_case_points följer sitt
--    ärende). Bedömningen gallras 3 år efter att den ersattes, eller efter att den
--    registrerades om den är den gällande; inte om någon bedömning eller
--    underrättelse för samma kund, avtal och mätpunkt har legal hold. Tabellernas egna
--    revisionsrader (kund-id, datum, utfall) raderas med raderna; gallringen skriver
--    en sammanfattande revisionsrad utan persondata.
-- Framåtmigrering: 20261222200000 och 20261222200100 ändras inte.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.customer_disconnection_reviews
  ADD COLUMN cause text CHECK (cause IN ('payment', 'other')),
  ADD COLUMN material boolean,
  ADD COLUMN requested_on date,
  ADD COLUMN remedy_by date,
  ADD COLUMN individual_period_verified boolean,
  ADD COLUMN remedied boolean,
  ADD COLUMN serious_harm_risk boolean,
  ADD COLUMN harm_exception_established boolean NOT NULL DEFAULT false,
  ADD COLUMN first_warning boolean,
  ADD COLUMN unpaid boolean,
  ADD COLUMN disputed boolean,
  ADD COLUMN last_day_rule text CHECK (last_day_rule IN ('shift', 'unchanged', 'unknown')),
  ADD COLUMN municipal_response text CHECK (municipal_response IN ('no_undertaking', 'written_undertaking', 'unknown')),
  ADD COLUMN decision text CHECK (decision IN ('proceed', 'hold')),
  ADD COLUMN legal_hold boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT customer_disconnection_reviews_harm_exception CHECK (serious_harm_risk IS TRUE OR NOT harm_exception_established),
  -- Betalningsfakta hör bara till orsaken utebliven betalning.
  ADD CONSTRAINT customer_disconnection_reviews_payment_facts CHECK (
    cause = 'payment' OR (unpaid IS NULL AND disputed IS NULL AND last_day_rule IS NULL AND municipal_response IS NULL));

CREATE TABLE public.customer_payment_demands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  metering_point_id uuid NOT NULL,
  demand_reference text NOT NULL CHECK (length(demand_reference) BETWEEN 1 AND 64 AND demand_reference = btrim(demand_reference)),
  -- Underrättelsen till socialnämnden som skickades i samma utskick.
  -- Gallras med underrättelsen (gridex_purge_customer_legal_records_v1).
  notice_record_id uuid NOT NULL REFERENCES public.customer_legal_records (id) ON DELETE CASCADE,
  dispatched_on date NOT NULL CHECK (dispatched_on >= DATE '2026-01-01'),
  dispatch_reference text NOT NULL CHECK (length(dispatch_reference) BETWEEN 3 AND 200 AND dispatch_reference = btrim(dispatch_reference)),
  includes_disconnection_information boolean NOT NULL,
  includes_alternatives_information boolean NOT NULL,
  served_on date,
  service_reference text CHECK (service_reference IS NULL OR (length(service_reference) BETWEEN 3 AND 200 AND service_reference = btrim(service_reference))),
  served_recorded_by uuid,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_payment_demands_service CHECK ((served_on IS NULL) = (service_reference IS NULL) AND (served_on IS NULL) = (served_recorded_by IS NULL)),
  CONSTRAINT customer_payment_demands_service_after_dispatch CHECK (served_on IS NULL OR served_on >= dispatched_on),
  CONSTRAINT customer_payment_demands_once UNIQUE (company_id, customer_id, contract_id, metering_point_id, demand_reference)
);
CREATE INDEX customer_payment_demands_notice_idx ON public.customer_payment_demands (notice_record_id);
CREATE INDEX customer_disconnection_reviews_superseded_by_idx ON public.customer_disconnection_reviews (superseded_by)
  WHERE superseded_by IS NOT NULL;

ALTER TABLE public.customer_payment_demands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_payment_demands FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_payment_demands FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.customer_payment_demands TO authenticated;
GRANT SELECT ON TABLE public.customer_payment_demands TO service_role;
CREATE POLICY customer_payment_demands_company_read ON public.customer_payment_demands
  AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY customer_payment_demands_company_guard ON public.customer_payment_demands
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.gridex_can_read_company(company_id))) WITH CHECK ((SELECT public.gridex_can_read_company(company_id)));
CREATE POLICY customer_payment_demands_service ON public.customer_payment_demands
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('customer_payment_demands', 'tenant',
  'C03/C04, C07/C08: betalningsuppmaning, gemensamt utskick med socialnämndsunderrättelsen och separat delgivning som eget bevis per bolag, kund, avtal, mätpunkt och uppmaningsreferens; company_id NOT NULL, RLS per bolag, skrivs bara genom registreringsfunktionerna, gallras med underrättelsen.',
  NULL, 'migration:20261222200400')
ON CONFLICT (table_name) DO NOTHING;

-- Betalningsuppmaningen och dess avsändning. Underrättelsen måste vara den öppna
-- underrättelsen för samma kund, avtal, mätpunkt och uppmaningsreferens.
CREATE OR REPLACE FUNCTION public.gridex_record_customer_payment_demand_v1(
  p_company_id uuid, p_demand jsonb, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_allowed constant text[] := ARRAY['customerId','contractId','meteringPointId','demandReference','noticeRecordId','dispatchedOn',
    'dispatchReference','includesDisconnectionInformation','includesAlternativesInformation'];
  v_customer uuid; v_contract uuid; v_point uuid; v_notice uuid; v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR p_demand IS NULL OR jsonb_typeof(p_demand) <> 'object' THEN
    RAISE EXCEPTION 'payment_demand_invalid_input' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_demand) k WHERE NOT (k = ANY (v_allowed))) THEN
    RAISE EXCEPTION 'payment_demand_not_minimal' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_demand->'includesDisconnectionInformation') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_demand->'includesAlternativesInformation') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'payment_demand_invalid_input' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_customer := (p_demand->>'customerId')::uuid;
    v_contract := (p_demand->>'contractId')::uuid;
    v_point := (p_demand->>'meteringPointId')::uuid;
    v_notice := (p_demand->>'noticeRecordId')::uuid;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'payment_demand_invalid_input' USING ERRCODE = '22023';
  END;
  PERFORM 1 FROM public.customers c WHERE c.id = v_customer AND c.company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'payment_demand_customer_not_in_company' USING ERRCODE = '23503'; END IF;
  PERFORM 1 FROM public.customer_legal_records r
    WHERE r.id = v_notice AND r.company_id = p_company_id AND r.customer_id = v_customer AND r.kind = 'social_services_notice'
      AND r.contract_id = v_contract AND r.metering_point_id = v_point AND r.closed_at IS NULL
      AND r.details->>'paymentDemandReference' = p_demand->>'demandReference'
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'payment_demand_notice_mismatch' USING ERRCODE = '23503'; END IF;
  INSERT INTO public.customer_payment_demands (company_id, customer_id, contract_id, metering_point_id, demand_reference,
    notice_record_id, dispatched_on, dispatch_reference, includes_disconnection_information, includes_alternatives_information, recorded_by)
  VALUES (p_company_id, v_customer, v_contract, v_point, p_demand->>'demandReference', v_notice, (p_demand->>'dispatchedOn')::date,
    p_demand->>'dispatchReference', (p_demand->>'includesDisconnectionInformation')::boolean,
    (p_demand->>'includesAlternativesInformation')::boolean, p_actor_user_id)
  RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_payment_demand', v_id::text, 'customer_payment_demand.recorded',
    jsonb_build_object('customerId', v_customer, 'noticeRecordId', v_notice, 'dispatchedOn', p_demand->>'dispatchedOn'),
    jsonb_build_object('rules', 'C03/C04/C07/C08', 'decision_basis', 'agarbeslut-2026-12-21'));
  RETURN v_id;
END;
$body$;

-- Delgivningen registreras separat, en gång, av en användare.
CREATE OR REPLACE FUNCTION public.gridex_record_customer_payment_demand_service_v1(
  p_company_id uuid, p_demand_id uuid, p_served_on date, p_service_reference text, p_actor_user_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_demand_id IS NULL OR p_served_on IS NULL OR p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'payment_demand_service_invalid_input' USING ERRCODE = '22023';
  END IF;
  UPDATE public.customer_payment_demands d
    SET served_on = p_served_on, service_reference = btrim(p_service_reference), served_recorded_by = p_actor_user_id
    WHERE d.company_id = p_company_id AND d.id = p_demand_id AND d.served_on IS NULL
    RETURNING d.id INTO v_id;
  IF v_id IS NULL THEN RETURN false; END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_payment_demand', v_id::text, 'customer_payment_demand.served',
    jsonb_build_object('servedOn', p_served_on), jsonb_build_object('rules', 'C03/C07', 'decision_basis', 'agarbeslut-2026-12-21'));
  RETURN true;
END;
$body$;

-- Bedömningen: samma funktion som 20261222200100 med de nya fälten och krav på
-- registrerande användare.
CREATE OR REPLACE FUNCTION public.gridex_record_customer_disconnection_review_v1(
  p_company_id uuid, p_review jsonb, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_allowed constant text[] := ARRAY['customerId','contractId','meteringPointId','matter','municipalityCode','actionOn','assessedOn',
    'source','applicableLawReviewed','complaint','resolution','complaintAbuseEstablished','resolutionAbuseEstablished',
    'cause','material','requestedOn','remedyBy','individualPeriodVerified','remedied','seriousHarmRisk','harmExceptionEstablished',
    'firstWarning','unpaid','disputed','lastDayRule','municipalResponse','decision'];
  v_booleans constant text[] := ARRAY['complaintAbuseEstablished','resolutionAbuseEstablished','material','individualPeriodVerified',
    'remedied','seriousHarmRisk','harmExceptionEstablished','firstWarning','unpaid','disputed'];
  v_customer uuid; v_contract uuid; v_point uuid; v_previous uuid; v_id uuid; v_rule text;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR p_review IS NULL OR jsonb_typeof(p_review) <> 'object' THEN
    RAISE EXCEPTION 'disconnection_review_invalid_input' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_review) k WHERE NOT (k = ANY (v_allowed))) THEN
    RAISE EXCEPTION 'disconnection_review_not_minimal' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_review->'applicableLawReviewed') IS DISTINCT FROM 'boolean'
     OR EXISTS (SELECT 1 FROM unnest(v_booleans) k WHERE coalesce(jsonb_typeof(p_review->k), 'boolean') NOT IN ('boolean', 'null')) THEN
    RAISE EXCEPTION 'disconnection_review_invalid_input' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_customer := (p_review->>'customerId')::uuid;
    v_contract := (p_review->>'contractId')::uuid;
    v_point := (p_review->>'meteringPointId')::uuid;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'disconnection_review_invalid_input' USING ERRCODE = '22023';
  END;
  PERFORM 1 FROM public.customers c WHERE c.id = v_customer AND c.company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'disconnection_review_customer_not_in_company' USING ERRCODE = '23503'; END IF;

  SELECT r.id INTO v_previous FROM public.customer_disconnection_reviews r
    WHERE r.company_id = p_company_id AND r.customer_id = v_customer AND r.contract_id = v_contract
      AND r.metering_point_id = v_point AND r.superseded_at IS NULL
    FOR UPDATE;
  v_id := gen_random_uuid();
  IF v_previous IS NOT NULL THEN
    UPDATE public.customer_disconnection_reviews SET superseded_at = now(), superseded_by = v_id
      WHERE company_id = p_company_id AND id = v_previous;
  END IF;
  INSERT INTO public.customer_disconnection_reviews (id, company_id, customer_id, contract_id, metering_point_id, matter,
    municipality_code, action_on, assessed_on, source, applicable_law_reviewed, complaint, resolution,
    complaint_abuse_established, resolution_abuse_established, cause, material, requested_on, remedy_by,
    individual_period_verified, remedied, serious_harm_risk, harm_exception_established, first_warning, unpaid, disputed,
    last_day_rule, municipal_response, decision, created_by)
  VALUES (v_id, p_company_id, v_customer, v_contract, v_point, p_review->>'matter', p_review->>'municipalityCode',
    (p_review->>'actionOn')::date, (p_review->>'assessedOn')::date, p_review->>'source',
    (p_review->>'applicableLawReviewed')::boolean, p_review->>'complaint', p_review->>'resolution',
    coalesce((p_review->>'complaintAbuseEstablished')::boolean, false),
    coalesce((p_review->>'resolutionAbuseEstablished')::boolean, false),
    p_review->>'cause', (p_review->>'material')::boolean, (p_review->>'requestedOn')::date, (p_review->>'remedyBy')::date,
    (p_review->>'individualPeriodVerified')::boolean, (p_review->>'remedied')::boolean, (p_review->>'seriousHarmRisk')::boolean,
    coalesce((p_review->>'harmExceptionEstablished')::boolean, false), (p_review->>'firstWarning')::boolean,
    (p_review->>'unpaid')::boolean, (p_review->>'disputed')::boolean, p_review->>'lastDayRule', p_review->>'municipalResponse',
    p_review->>'decision', p_actor_user_id)
  RETURNING action_rule INTO v_rule;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_disconnection_review', v_id::text, 'customer_disconnection_review.recorded',
    jsonb_build_object('customerId', v_customer, 'actionOn', p_review->>'actionOn', 'assessedOn', p_review->>'assessedOn',
      'complaint', p_review->>'complaint', 'resolution', p_review->>'resolution', 'cause', p_review->>'cause',
      'decision', p_review->>'decision', 'supersedes', v_previous),
    jsonb_build_object('rule', v_rule, 'decision_basis', 'agarbeslut-2026-12-21'));
  RETURN v_id;
END;
$body$;

-- Gallringen från 20261212510000 med oförändrade klasser för registret och
-- onboardingraderna, utökad med bedömningarna och betalningsuppmaningarna (punkt 3).
-- En ersatt bedömnings superseded_at är samma tidpunkt som efterträdarens created_at,
-- så en efterträdare blir aldrig gallringsbar före de bedömningar som pekar på den;
-- villkoret på kvarvarande rader skyddar ändå referensen.
CREATE OR REPLACE FUNCTION public.gridex_purge_customer_legal_records_v1(
  p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean, p_now timestamptz DEFAULT statement_timestamp()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_records integer;
  v_audit integer;
  v_demands uuid[];
  v_reviews uuid[];
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL OR (NOT p_dry_run AND p_actor_user_id IS NULL) THEN
    RAISE EXCEPTION 'customer_legal_retention_invalid_command' USING ERRCODE = '22023';
  END IF;
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.customer_legal_due (id uuid) ON COMMIT DROP;
  TRUNCATE pg_temp.customer_legal_due;
  INSERT INTO pg_temp.customer_legal_due
  SELECT r.id FROM public.customer_legal_records r
   WHERE r.company_id = p_company_id AND NOT r.legal_hold
     AND CASE
       WHEN r.kind IN ('final_invoice_watch','preliminary_billing_watch') THEN coalesce(r.closed_at, r.occurred_on::timestamptz) < p_now - interval '7 years'
       WHEN r.kind = 'estate_case' THEN r.closed_at < p_now - interval '10 years'
       WHEN r.kind = 'dynamic_price_consent' THEN r.closed_at < p_now - interval '3 years'
       ELSE coalesce(r.closed_at, r.occurred_on::timestamptz) < p_now - interval '3 years'
     END;
  SELECT count(*) INTO v_records FROM pg_temp.customer_legal_due;
  SELECT coalesce(array_agg(d.id ORDER BY d.id), '{}') INTO v_demands
    FROM public.customer_payment_demands d JOIN pg_temp.customer_legal_due n ON n.id = d.notice_record_id
   WHERE d.company_id = p_company_id;
  SELECT coalesce(array_agg(r.id ORDER BY r.id), '{}') INTO v_reviews
    FROM public.customer_disconnection_reviews r
   WHERE r.company_id = p_company_id
     AND coalesce(r.superseded_at, r.created_at) < p_now - interval '3 years'
     AND NOT EXISTS (SELECT 1 FROM public.customer_disconnection_reviews h
       WHERE h.company_id = r.company_id AND h.customer_id = r.customer_id AND h.contract_id = r.contract_id
         AND h.metering_point_id = r.metering_point_id AND h.legal_hold)
     AND NOT EXISTS (SELECT 1 FROM public.customer_legal_records h
       WHERE h.company_id = r.company_id AND h.customer_id = r.customer_id AND h.contract_id = r.contract_id
         AND h.metering_point_id = r.metering_point_id AND h.kind = 'social_services_notice' AND h.legal_hold)
     AND NOT EXISTS (SELECT 1 FROM public.customer_disconnection_reviews o
       WHERE o.company_id = r.company_id AND o.superseded_by = r.id AND o.superseded_at >= p_now - interval '3 years');
  SELECT count(*) INTO v_audit FROM public.audit_logs a JOIN public.companies c ON c.id = a.company_id
   WHERE a.company_id = p_company_id AND a.action = 'ediel_supplier_onboarded'
     AND c.archived_at IS NOT NULL AND c.archived_at < p_now - interval '7 years';
  IF p_dry_run THEN
    RETURN jsonb_build_object('companyId', p_company_id, 'mode', 'dry_run', 'dueRecords', v_records, 'dueOnboardingAudit', v_audit,
      'duePaymentDemands', cardinality(v_demands), 'dueDisconnectionReviews', cardinality(v_reviews),
      'deletedRecords', 0, 'deletedOnboardingAudit', 0, 'deletedPaymentDemands', 0, 'deletedDisconnectionReviews', 0);
  END IF;
  DELETE FROM public.customer_disconnection_reviews r WHERE r.company_id = p_company_id AND r.id = ANY (v_reviews);
  -- Uppmaningarna raderas genom ON DELETE CASCADE från underrättelsen.
  DELETE FROM public.customer_legal_records r USING pg_temp.customer_legal_due d WHERE r.id = d.id;
  IF cardinality(v_demands) > 0 THEN
    DELETE FROM public.audit_logs a WHERE a.company_id = p_company_id AND a.entity_type = 'customer_payment_demand'
      AND a.entity_id = ANY (v_demands::text[]);
  END IF;
  IF cardinality(v_reviews) > 0 THEN
    DELETE FROM public.audit_logs a WHERE a.company_id = p_company_id AND a.entity_type = 'customer_disconnection_review'
      AND a.entity_id = ANY (v_reviews::text[]);
  END IF;
  DELETE FROM public.audit_logs a USING public.companies c
   WHERE c.id = a.company_id AND a.company_id = p_company_id AND a.action = 'ediel_supplier_onboarded'
     AND c.archived_at IS NOT NULL AND c.archived_at < p_now - interval '7 years';
  IF v_records + v_audit + cardinality(v_reviews) > 0 THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'customer_legal_records', p_company_id::text, 'customer_legal_records.purged',
      jsonb_build_object('deletedRecords', v_records, 'deletedOnboardingAudit', v_audit,
        'deletedPaymentDemands', cardinality(v_demands), 'deletedDisconnectionReviews', cardinality(v_reviews)),
      jsonb_build_object('decision', 'agarbeslut-2026-12-10', 'step', 'rattningsplan-2026-12-07-steg-13'));
  END IF;
  RETURN jsonb_build_object('companyId', p_company_id, 'mode', 'execute', 'dueRecords', v_records, 'dueOnboardingAudit', v_audit,
    'duePaymentDemands', cardinality(v_demands), 'dueDisconnectionReviews', cardinality(v_reviews),
    'deletedRecords', v_records, 'deletedOnboardingAudit', v_audit,
    'deletedPaymentDemands', cardinality(v_demands), 'deletedDisconnectionReviews', cardinality(v_reviews));
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_purge_customer_legal_records_v1(uuid, uuid, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_customer_legal_records_v1(uuid, uuid, boolean, timestamptz) TO service_role;

REVOKE ALL ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid, jsonb, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_record_customer_payment_demand_v1(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_payment_demand_v1(uuid, jsonb, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_record_customer_payment_demand_service_v1(uuid, uuid, date, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_payment_demand_service_v1(uuid, uuid, date, text, uuid) TO service_role;
