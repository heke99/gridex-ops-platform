-- r4456: C04, C08
-- Äldre besked saknar belagd dag. Behåll dem utan att tillskriva dem prövningsdagen.
ALTER TABLE public.customer_disconnection_reviews ADD COLUMN municipal_response_on date,
  ADD CONSTRAINT customer_disconnection_reviews_response_day CHECK (
    municipal_response_on IS NULL OR (
      cause IS NOT DISTINCT FROM 'payment' AND municipal_response IS NOT NULL
      AND municipal_response IN ('no_undertaking', 'written_undertaking')
      AND municipal_response_on <= assessed_on));

-- Samma kontroller av bolag, kund, avtal och mätpunkt som i 20261223560000.
CREATE OR REPLACE FUNCTION public.gridex_record_customer_disconnection_review_v1(
  p_company_id uuid, p_review jsonb, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_allowed constant text[] := ARRAY['customerId','contractId','meteringPointId','matter','municipalityCode','actionOn','assessedOn',
    'source','applicableLawReviewed','complaint','resolution','complaintAbuseEstablished','resolutionAbuseEstablished',
    'cause','material','requestedOn','remedyBy','individualPeriodVerified','remedied','seriousHarmRisk','harmExceptionEstablished',
    'firstWarning','unpaid','disputed','lastDayRule','municipalResponse','municipalResponseOn','decision'];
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
  IF p_review->>'municipalResponse' IN ('no_undertaking', 'written_undertaking') THEN
    IF p_review->>'cause' IS DISTINCT FROM 'payment'
       OR jsonb_typeof(p_review->'municipalResponseOn') IS DISTINCT FROM 'string'
       OR p_review->>'municipalResponseOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       OR (p_review->>'municipalResponseOn')::date > (p_review->>'assessedOn')::date THEN
      RAISE EXCEPTION 'disconnection_review_invalid_response_day' USING ERRCODE = '22023';
    END IF;
  ELSIF p_review->>'municipalResponseOn' IS NOT NULL THEN
    RAISE EXCEPTION 'disconnection_review_unexpected_response_day' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_customer := (p_review->>'customerId')::uuid;
    v_contract := (p_review->>'contractId')::uuid;
    v_point := (p_review->>'meteringPointId')::uuid;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'disconnection_review_invalid_input' USING ERRCODE = '22023';
  END;
  PERFORM 1 FROM public.customers c WHERE c.id = v_customer AND c.company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'disconnection_review_customer_not_in_company' USING ERRCODE = '23503'; END IF;
  -- Avtalet och mätpunkten ska höra till samma bolag och kund, inte bara kunden.
  PERFORM 1 FROM public.customer_contracts k WHERE k.id = v_contract AND k.company_id = p_company_id AND k.customer_id = v_customer;
  IF NOT FOUND THEN RAISE EXCEPTION 'disconnection_review_contract_not_in_scope' USING ERRCODE = '23503'; END IF;
  PERFORM 1 FROM public.metering_points m WHERE m.id = v_point AND m.company_id = p_company_id
    AND (m.customer_id = v_customer OR EXISTS (SELECT 1 FROM public.customer_supply_periods s
      WHERE s.company_id = p_company_id AND s.customer_id = v_customer AND s.metering_point_id = m.id));
  IF NOT FOUND THEN RAISE EXCEPTION 'disconnection_review_point_not_in_scope' USING ERRCODE = '23503'; END IF;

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
    last_day_rule, municipal_response, municipal_response_on, decision, created_by)
  VALUES (v_id, p_company_id, v_customer, v_contract, v_point, p_review->>'matter', p_review->>'municipalityCode',
    (p_review->>'actionOn')::date, (p_review->>'assessedOn')::date, p_review->>'source',
    (p_review->>'applicableLawReviewed')::boolean, p_review->>'complaint', p_review->>'resolution',
    coalesce((p_review->>'complaintAbuseEstablished')::boolean, false),
    coalesce((p_review->>'resolutionAbuseEstablished')::boolean, false),
    p_review->>'cause', (p_review->>'material')::boolean, (p_review->>'requestedOn')::date, (p_review->>'remedyBy')::date,
    (p_review->>'individualPeriodVerified')::boolean, (p_review->>'remedied')::boolean, (p_review->>'seriousHarmRisk')::boolean,
    coalesce((p_review->>'harmExceptionEstablished')::boolean, false), (p_review->>'firstWarning')::boolean,
    (p_review->>'unpaid')::boolean, (p_review->>'disputed')::boolean, p_review->>'lastDayRule', p_review->>'municipalResponse',
    (p_review->>'municipalResponseOn')::date, p_review->>'decision', p_actor_user_id)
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
REVOKE ALL ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid,jsonb,uuid) TO service_role;
