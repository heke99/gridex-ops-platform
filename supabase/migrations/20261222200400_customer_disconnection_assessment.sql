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
  notice_record_id uuid NOT NULL REFERENCES public.customer_legal_records (id),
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
  'C03/C04, C07/C08: betalningsuppmaning, gemensamt utskick med socialnämndsunderrättelsen och separat delgivning som eget bevis per bolag, kund, avtal, mätpunkt och uppmaningsreferens; company_id NOT NULL, RLS per bolag, skrivs bara genom registreringsfunktionerna.',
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

REVOKE ALL ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid, jsonb, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_record_customer_payment_demand_v1(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_payment_demand_v1(uuid, jsonb, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_record_customer_payment_demand_service_v1(uuid, uuid, date, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_payment_demand_service_v1(uuid, uuid, date, text, uuid) TO service_role;
