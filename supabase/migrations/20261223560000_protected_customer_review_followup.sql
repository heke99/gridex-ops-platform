-- R19 / G2-SKYDDAD-ID och säkerhetsgranskningen av 928f18d3c1, punkterna 3–6.
--
-- 1. En tilldelad mejlbilaga vars kund ännu inte är känd kan gälla en skyddad kund. Filnamn och
--    innehåll visas bara för den med customers.protected_identity.manage och för granskaren som
--    tilldelade den, tills en av dem har kopplat kunden. Därefter gäller den vanliga regeln.
-- 2. Avbrottsprövningar och betalningsuppmaningar (obetald skuld, skaderisk) läses med egen
--    session bara av den som har behörigheterna som avbrottssidan kräver: contracts.write och
--    customers.read. En skyddad kunds rader kräver dessutom behörigheten för skyddade kunder.
-- 3. Prövningen och uppmaningen kontrollerar att även avtalet och mätpunkten hör till samma
--    bolag och kund.
-- 4. Ett producentmandat hindrar inte att kundens fullmaktsdokument raderas. Mandatet behåller
--    sin dokumentreferens när filraden försvinner.
-- Framåtmigrering som kan köras om. Tidigare migreringar ändras inte.
SET LOCAL lock_timeout = '5s';

-- 1 ------------------------------------------------------------------------------------------
ALTER TABLE public.manual_inbound_attachment_decisions
  ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES public.customers (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS customer_linked_by uuid,
  ADD COLUMN IF NOT EXISTS customer_linked_at timestamptz;
CREATE INDEX IF NOT EXISTS manual_inbound_attachment_decisions_customer_idx
  ON public.manual_inbound_attachment_decisions (customer_id) WHERE customer_id IS NOT NULL;
COMMENT ON COLUMN public.manual_inbound_attachment_decisions.customer_id IS 'Kunden handlingen gäller. NULL: okänd, och handlingen är begränsad. Lämnas inte till bolagets sessioner.';
DROP POLICY IF EXISTS protected_customer_select_guard ON public.manual_inbound_attachment_decisions;
CREATE POLICY protected_customer_select_guard ON public.manual_inbound_attachment_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));

CREATE OR REPLACE FUNCTION gridex_protected_customers.may_read_mail_part_v1(p_actor uuid, p_company_id uuid, p_customer_id uuid, p_reviewer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $body$
  SELECT CASE WHEN p_customer_id IS NOT NULL AND NOT gridex_protected_customers.is_protected_v1(p_company_id, p_customer_id) THEN true
    ELSE coalesce((p_customer_id IS NULL AND p_actor = p_reviewer)
      OR public.gridex_actor_has_company_permission(p_actor, p_company_id, 'customers.protected_identity.manage'), false) END
$body$;
REVOKE ALL ON FUNCTION gridex_protected_customers.may_read_mail_part_v1(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Kopplar handlingen till en av bolagets kunder. Kunden anges med kundnumret.
CREATE OR REPLACE FUNCTION public.gridex_link_mail_attachment_customer_v1(p_actor_user_id uuid, p_decision_id uuid, p_customer_number text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE v_decision public.manual_inbound_attachment_decisions%ROWTYPE; v_customers uuid[];
BEGIN
  SELECT * INTO v_decision FROM public.manual_inbound_attachment_decisions d
    WHERE d.id = p_decision_id AND d.superseded_at IS NULL AND d.decision = 'assigned' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'mail_attachment_not_assigned' USING ERRCODE = 'P0002'; END IF;
  IF NOT coalesce((v_decision.decided_by = p_actor_user_id AND public.canonical_actor_is_platform_admin(p_actor_user_id))
      OR public.gridex_actor_has_company_permission(p_actor_user_id, v_decision.company_id, 'customers.protected_identity.manage'), false) THEN
    RAISE EXCEPTION 'mail_attachment_link_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(c.id) INTO v_customers FROM public.customers c
    WHERE c.company_id = v_decision.company_id AND c.customer_number = btrim(p_customer_number) AND btrim(p_customer_number) <> '';
  IF coalesce(cardinality(v_customers), 0) <> 1 THEN RAISE EXCEPTION 'mail_attachment_customer_not_found' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.manual_inbound_attachment_decisions SET customer_id = v_customers[1], customer_linked_by = p_actor_user_id, customer_linked_at = now()
    WHERE id = v_decision.id;
  -- Loggen anger beslutet, inte kunden.
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, metadata)
  VALUES (v_decision.company_id, p_actor_user_id, 'user', 'manual_inbound_attachment_decision', v_decision.id::text, 'mail_attachment_decision.customer_linked',
    jsonb_build_object('changed', v_decision.customer_id IS NOT NULL));
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_link_mail_attachment_customer_v1(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_link_mail_attachment_customer_v1(uuid,uuid,text) TO service_role;

-- Som i 20261223400100, med läsprövningen ovan.
CREATE OR REPLACE FUNCTION public.gridex_list_company_mail_attachments_v1(p_actor_user_id uuid, p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
AS $body$
BEGIN
  IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'documents.read') IS NOT TRUE THEN
    RAISE EXCEPTION 'mail_attachment_company_access_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('decisionId', d.id, 'assignedAt', d.decided_at,
      'filename', CASE WHEN d.readable THEN d.filename END, 'contentType', CASE WHEN d.readable THEN d.content_type END,
      'sizeBytes', CASE WHEN d.readable THEN d.size_bytes END, 'readable', d.readable, 'customerLinked', d.linked) ORDER BY d.decided_at DESC, d.id), '[]'::jsonb)
    FROM (
      SELECT x.id, x.decided_at, x.customer_id IS NOT NULL AS linked,
        gridex_protected_customers.may_read_mail_part_v1(p_actor_user_id, p_company_id, x.customer_id, x.decided_by) AS readable, a->>'filename' AS filename, a->>'contentType' AS content_type, a->'sizeBytes' AS size_bytes
      FROM public.manual_inbound_attachment_decisions x
      JOIN public.manual_inbound_messages m ON m.id = x.manual_inbound_message_id
      CROSS JOIN LATERAL jsonb_array_elements(m.attachments) a
      WHERE x.company_id = p_company_id AND x.superseded_at IS NULL
        AND a->'mimePart' = to_jsonb(x.mime_part) AND a->>'sha256' = x.sha256
      ORDER BY x.decided_at DESC, x.id LIMIT 200) d);
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_list_company_mail_attachments_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_list_company_mail_attachments_v1(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_read_company_mail_attachment_v1(p_actor_user_id uuid, p_company_id uuid, p_decision_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
AS $body$
DECLARE
  v_decision public.manual_inbound_attachment_decisions%ROWTYPE;
  v_part jsonb;
BEGIN
  IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'documents.read') IS NOT TRUE THEN
    RAISE EXCEPTION 'mail_attachment_company_access_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_decision FROM public.manual_inbound_attachment_decisions d
    WHERE d.id = p_decision_id AND d.company_id = p_company_id AND d.superseded_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'mail_attachment_not_assigned' USING ERRCODE = '42501';
  END IF;
  -- En skyddad kunds handling: samma prövning och logg som för kundens övriga handlingar.
  IF v_decision.customer_id IS NOT NULL
     AND public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, v_decision.customer_id, 'document') = 'denied' THEN
    RETURN jsonb_build_object('refused', 'handler_required');
  END IF;
  IF NOT gridex_protected_customers.may_read_mail_part_v1(p_actor_user_id, p_company_id, v_decision.customer_id, v_decision.decided_by) THEN
    RETURN jsonb_build_object('refused', 'handler_required');
  END IF;
  SELECT public.gridex_manual_mail_attachment_part_v1(m.attachments, v_decision.mime_part) INTO v_part
    FROM public.manual_inbound_messages m WHERE m.id = v_decision.manual_inbound_message_id;
  IF v_part->>'sha256' IS DISTINCT FROM v_decision.sha256 THEN
    RAISE EXCEPTION 'mail_attachment_content_changed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'user', 'manual_inbound_attachment_decision', v_decision.id::text, 'mail_attachment_company_access_authorized',
    jsonb_build_object('sha256', v_decision.sha256));
  RETURN jsonb_build_object('filename', v_part->>'filename', 'contentType', v_part->>'contentType', 'sizeBytes', v_part->'sizeBytes',
    'sha256', v_decision.sha256, 'contentBase64', v_part->>'contentBase64');
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_read_company_mail_attachment_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_company_mail_attachment_v1(uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_list_manual_mail_attachment_decisions_v1(p_actor_user_id uuid, p_message_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
AS $body$
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'mail_attachment_decision_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'mimePart', d.mime_part, 'sha256', d.sha256, 'decision', d.decision,
      'companyId', d.company_id, 'reason', d.reason, 'customerLinked', d.customer_id IS NOT NULL, 'decidedAt', d.decided_at, 'supersededAt', d.superseded_at)
      ORDER BY d.decided_at DESC, d.superseded_at DESC NULLS FIRST, d.id), '[]'::jsonb)
    FROM public.manual_inbound_attachment_decisions d WHERE d.manual_inbound_message_id = p_message_id);
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_list_manual_mail_attachment_decisions_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_list_manual_mail_attachment_decisions_v1(uuid,uuid) TO service_role;

-- 2 ------------------------------------------------------------------------------------------
-- Bolagen där den inloggade har båda behörigheterna. Läses en gång per sats.
CREATE OR REPLACE FUNCTION gridex_protected_customers.disconnection_companies_v1() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $body$
  SELECT c.id FROM public.gridex_user_company_ids() AS c(id)
  WHERE public.gridex_actor_has_company_permission(auth.uid(), c.id, 'contracts.write')
    AND public.gridex_actor_has_company_permission(auth.uid(), c.id, 'customers.read')
$body$;
REVOKE ALL ON FUNCTION gridex_protected_customers.disconnection_companies_v1() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION gridex_protected_customers.disconnection_companies_v1() TO authenticated;
DROP POLICY IF EXISTS customer_disconnection_reviews_permission_guard ON public.customer_disconnection_reviews;
CREATE POLICY customer_disconnection_reviews_permission_guard ON public.customer_disconnection_reviews AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT gridex_protected_customers.disconnection_companies_v1()));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_disconnection_reviews;
CREATE POLICY protected_customer_select_guard ON public.customer_disconnection_reviews AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS customer_payment_demands_permission_guard ON public.customer_payment_demands;
CREATE POLICY customer_payment_demands_permission_guard ON public.customer_payment_demands AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT gridex_protected_customers.disconnection_companies_v1()));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_payment_demands;
CREATE POLICY protected_customer_select_guard ON public.customer_payment_demands AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));

-- 3 ------------------------------------------------------------------------------------------
-- Som i 20261222200400, med kontrollen av avtal och mätpunkt.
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
REVOKE ALL ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_disconnection_review_v1(uuid,jsonb,uuid) TO service_role;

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
  -- Avtalet och mätpunkten ska höra till samma bolag och kund, inte bara kunden.
  PERFORM 1 FROM public.customer_contracts k WHERE k.id = v_contract AND k.company_id = p_company_id AND k.customer_id = v_customer;
  IF NOT FOUND THEN RAISE EXCEPTION 'payment_demand_contract_not_in_scope' USING ERRCODE = '23503'; END IF;
  PERFORM 1 FROM public.metering_points m WHERE m.id = v_point AND m.company_id = p_company_id
    AND (m.customer_id = v_customer OR EXISTS (SELECT 1 FROM public.customer_supply_periods s
      WHERE s.company_id = p_company_id AND s.customer_id = v_customer AND s.metering_point_id = m.id));
  IF NOT FOUND THEN RAISE EXCEPTION 'payment_demand_point_not_in_scope' USING ERRCODE = '23503'; END IF;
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
REVOKE ALL ON FUNCTION public.gridex_record_customer_payment_demand_v1(uuid,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_payment_demand_v1(uuid,jsonb,uuid) TO service_role;

-- 4 ------------------------------------------------------------------------------------------
ALTER TABLE public.ediel_producer_mandates DROP CONSTRAINT IF EXISTS ediel_producer_mandates_document_id_fkey;
ALTER TABLE public.ediel_producer_mandates ADD CONSTRAINT ediel_producer_mandates_document_id_fkey
  FOREIGN KEY (document_id) REFERENCES public.customer_authorization_documents (id) ON DELETE SET NULL;
