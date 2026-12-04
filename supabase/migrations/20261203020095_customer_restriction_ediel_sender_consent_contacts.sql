-- GDPR art. 18 and held Ediel messages: owner decisions 3-5 (2026-12-03).
-- Builds on the per-message exception of 20261203020090.
--
-- 3. Sender role. The market gate now validates the actual sender of the held
--    message (ediel_messages.sender_ediel_id / unb_sender_id must be exactly
--    one actor in actor_readiness_status):
--      * PRODAT Z13 (request for access to metering values): the sender must
--        hold the ESCO role (energy_service_company/esco), an active outbound
--        ediel_message_semantics row with sender_role esco/energy_service_company
--        and a grid-owner receiver must exist, the recipient must be exactly one
--        ready grid owner usable for PRODAT, and the message must carry a valid
--        metering permission (metering_permissions, the POA-backed grant the
--        Z13 flow binds as operation_id, lib/ediel/flows/prodatServicePermission.ts)
--        for the same company, customer, metering point and grid owner, with an
--        authorization document, in a sendable state and not ended.
--      * Every other message keeps the electricity-supplier requirement: the
--        sender must hold the supplier role. An ESCO cannot send Z03 etc.
--    Art. 18 is still assessed separately (the exception itself).
-- 4. Consent. Ground 'consent' needs a recorded consent
--    (customer_restriction_consents): what the customer approved, what
--    information they received, when, and that it was free, specific, informed
--    and unambiguous, covering exactly the message types, recipients and
--    personal-data segments. A customer's request for the action is not
--    consent and is refused. At send the consent must still be in force (not
--    withdrawn) and cover the current message type, recipient and segments.
-- 5. Contact segments (CTA/COM). The finished rendered message
--    (ediel_messages.raw_payload, the immutable wire bound by the payload hash)
--    is inspected. Each CTA/COM is attributed to the party group it follows
--    (NAD qualifier). It passes only when the message profile
--    (ediel_contact_segment_profile, mirrors the PRODAT 26A matrix: no CTA/COM
--    row exists there, so none is supported) allows it AND it is either a
--    registered functional contact (ediel_functional_contacts: functional
--    mailbox / switchboard), a market-party contact, or personal data covered
--    by the recorded consent. Otherwise: a mandatory segment stops approval and
--    routes the case (routed_reason) to the authorized handler; an optional or
--    unsupported one must be omitted from the rendered message (refused until
--    re-rendered without it). The send-time re-check applies the same rules.
-- Everything is bound to p_company_id, audited with ids/codes only, fail closed.

-- 1. Consent records ----------------------------------------------------------

CREATE TABLE public.customer_restriction_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  restriction_id uuid NOT NULL,
  approved_processing text NOT NULL CHECK (length(approved_processing) BETWEEN 10 AND 2000),
  information_provided text NOT NULL CHECK (length(information_provided) BETWEEN 10 AND 4000),
  consented_at timestamptz NOT NULL,
  evidence_kind text NOT NULL CHECK (evidence_kind IN ('recorded_call', 'signed_document', 'written_message', 'in_person_record')),
  evidence_reference text NOT NULL CHECK (length(evidence_reference) BETWEEN 1 AND 200),
  freely_given boolean NOT NULL CHECK (freely_given),
  specific boolean NOT NULL CHECK (specific),
  informed boolean NOT NULL CHECK (informed),
  unambiguous boolean NOT NULL CHECK (unambiguous),
  covered_message_types text[] NOT NULL CHECK (cardinality(covered_message_types) > 0),
  covered_recipients text[] NOT NULL CHECK (cardinality(covered_recipients) > 0),
  covered_segments text[] NOT NULL DEFAULT ARRAY[]::text[],
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  withdrawal_reference text,
  CONSTRAINT customer_restriction_consents_customer_fk FOREIGN KEY (customer_id, company_id)
    REFERENCES public.customers (id, company_id),
  CONSTRAINT customer_restriction_consents_restriction_fk FOREIGN KEY (restriction_id, company_id)
    REFERENCES public.customer_processing_restrictions (id, company_id),
  CONSTRAINT customer_restriction_consents_withdrawn CHECK (
    (withdrawn_at IS NULL) = (withdrawn_by IS NULL) AND (withdrawn_at IS NULL) = (withdrawal_reference IS NULL)),
  CONSTRAINT customer_restriction_consents_not_future CHECK (consented_at <= recorded_at + interval '5 minutes')
);
CREATE INDEX customer_restriction_consents_customer_idx
  ON public.customer_restriction_consents (company_id, customer_id) WHERE withdrawn_at IS NULL;
ALTER TABLE public.customer_restriction_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_restriction_consents FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.customer_restriction_consents TO service_role;

-- 2. Functional contacts and contact segment profile -------------------------

CREATE TABLE public.ediel_functional_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  contact_value text NOT NULL CHECK (length(contact_value) BETWEEN 2 AND 200 AND contact_value = lower(btrim(contact_value))),
  kind text NOT NULL CHECK (kind IN ('functional_mailbox', 'switchboard', 'functional_unit')),
  registered_by uuid NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ediel_functional_contacts_uk UNIQUE (company_id, contact_value)
);
ALTER TABLE public.ediel_functional_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_functional_contacts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_functional_contacts TO service_role;

-- Requirement of CTA/COM per message profile. No row = not supported ('-').
-- PRODAT 26A (lib/ediel/prodat/prodat26AFieldMatrix.ts) has no CTA/COM field.
CREATE TABLE public.ediel_contact_segment_profile (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_family text NOT NULL,
  message_code text NOT NULL,
  subtype text,
  party_qualifier text NOT NULL,
  segment text NOT NULL CHECK (segment IN ('CTA', 'COM')),
  requirement text NOT NULL CHECK (requirement IN ('R', 'O')),
  source text NOT NULL CHECK (length(source) BETWEEN 3 AND 300),
  CONSTRAINT ediel_contact_segment_profile_uk UNIQUE NULLS NOT DISTINCT (message_family, message_code, subtype, party_qualifier, segment)
);
ALTER TABLE public.ediel_contact_segment_profile ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_contact_segment_profile FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_contact_segment_profile TO service_role;

-- 3. Exception and case columns -------------------------------------------------

ALTER TABLE public.customer_processing_restriction_exceptions
  ADD COLUMN consent_id uuid REFERENCES public.customer_restriction_consents (id);
ALTER TABLE public.customer_processing_restriction_exceptions
  DROP CONSTRAINT customer_processing_restriction_exceptions_ediel_message;
ALTER TABLE public.customer_processing_restriction_exceptions
  ADD CONSTRAINT customer_processing_restriction_exceptions_ediel_message CHECK (
    (operation <> 'ediel_outbound' AND ediel_outbox_id IS NULL AND ediel_message_id IS NULL AND message_type IS NULL
      AND recipient_actor IS NULL AND market_rule IS NULL AND exception_reason IS NULL AND consent_id IS NULL)
    OR (operation = 'ediel_outbound' AND ediel_outbox_id IS NOT NULL AND ediel_message_id IS NOT NULL
      AND length(message_type) BETWEEN 3 AND 40 AND length(recipient_actor) BETWEEN 1 AND 100
      AND length(market_rule) BETWEEN 3 AND 300 AND length(exception_reason) BETWEEN 10 AND 2000
      AND process_check IN ('contract_verified', 'obligation_verified', 'grant_verified')
      AND (ground <> 'consent' OR consent_id IS NOT NULL))
  ) NOT VALID;

ALTER TABLE public.customer_restriction_ediel_cases
  ADD COLUMN routed_reason text CHECK (routed_reason IS NULL OR routed_reason IN ('mandatory_contact_restricted')),
  ADD COLUMN routed_at timestamptz;

-- 4. Contact segment assessment of the finished message -------------------------

-- Returns {"code": null | refusal code, "findings": [{segment, party, requirement, class}]}.
-- Values are never returned or audited.
CREATE FUNCTION public.gridex_ediel_restriction_contact_assessment_v1(
  p_company_id uuid, p_outbox_id uuid, p_covered_segments text[] DEFAULT ARRAY[]::text[]
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  o public.ediel_outbox%rowtype;
  m public.ediel_messages%rowtype;
  seg text;
  v_tag text;
  v_party text := '';
  v_value text;
  v_req text;
  v_class text;
  v_code text;
  v_mandatory boolean := false;
  v_not_minimised boolean := false;
  v_findings jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'restriction_ediel_case_not_found'; END IF;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'restriction_ediel_case_not_found'; END IF;
  IF m.raw_payload IS NULL THEN
    -- Nothing rendered: the finished message cannot be validated.
    RETURN jsonb_build_object('code', 'restriction_ediel_rendered_message_missing', 'findings', v_findings);
  END IF;
  FOR seg IN SELECT btrim(s, E' \r\n\t') FROM regexp_split_to_table(m.raw_payload, '(?<!\?)''') AS s LOOP
    v_tag := split_part(seg, '+', 1);
    IF v_tag = 'NAD' THEN
      v_party := upper(split_part(seg, '+', 2));
    ELSIF v_tag IN ('LIN', 'UNT', 'UNH', 'UNZ') THEN
      v_party := '';
    ELSIF v_tag IN ('CTA', 'COM') THEN
      v_value := CASE v_tag
        WHEN 'CTA' THEN coalesce(nullif(split_part(split_part(seg, '+', 3), ':', 2), ''), split_part(split_part(seg, '+', 3), ':', 1))
        ELSE split_part(split_part(seg, '+', 2), ':', 1) END;
      v_value := lower(btrim(replace(v_value, '?', '')));
      SELECT p.requirement INTO v_req FROM public.ediel_contact_segment_profile p
      WHERE upper(p.message_family) = upper(m.message_family) AND upper(p.message_code) = upper(coalesce(m.message_code, ''))
        AND (p.subtype IS NULL OR upper(p.subtype) = upper(coalesce(m.message_subtype, '')))
        AND p.party_qualifier = v_party AND p.segment = v_tag
      ORDER BY p.subtype NULLS LAST LIMIT 1;
      IF NOT FOUND THEN v_req := NULL; END IF;
      v_class := CASE
        WHEN EXISTS (SELECT 1 FROM public.ediel_functional_contacts c
                     WHERE c.company_id = p_company_id AND c.contact_value IN (v_value, regexp_replace(v_value, '[^0-9+]', '', 'g')))
          THEN 'functional'
        WHEN v_party IN ('FR', 'DO', 'Z02', 'MR', 'MS') THEN 'market_party'
        WHEN v_tag = ANY (coalesce(p_covered_segments, ARRAY[]::text[])) THEN 'personal_consented'
        ELSE 'personal' END;
      IF v_class = 'personal' AND v_req = 'R' THEN
        v_mandatory := true;
      ELSIF v_class = 'personal' OR v_req IS NULL THEN
        -- Optional personal data, or any contact the profile does not support: omit.
        v_not_minimised := true;
      END IF;
      v_findings := v_findings || jsonb_build_object('segment', v_tag, 'party', nullif(v_party, ''),
        'requirement', coalesce(v_req, '-'), 'class', v_class);
    END IF;
  END LOOP;
  v_code := CASE WHEN v_mandatory THEN 'restriction_ediel_mandatory_contact_restricted'
                 WHEN v_not_minimised THEN 'restriction_ediel_contact_not_minimised' END;
  RETURN jsonb_build_object('code', v_code, 'findings', v_findings);
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_restriction_contact_assessment_v1(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;

-- 5. Consent validity ------------------------------------------------------------

-- Personal-data segments of the message (market-party NAD groups excluded).
CREATE FUNCTION public.gridex_ediel_restriction_personal_segments_v1(p_segments text[])
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(s ORDER BY s), ARRAY[]::text[]) FROM unnest(coalesce(p_segments, ARRAY[]::text[])) AS s
  WHERE s NOT IN ('NAD+FR', 'NAD+DO', 'NAD+Z02', 'NAD+MR', 'NAD+MS')
$$;
REVOKE ALL ON FUNCTION public.gridex_ediel_restriction_personal_segments_v1(text[]) FROM PUBLIC, anon, authenticated, service_role;

-- NULL when the consent is in force for this restriction and message, else the refusal code.
CREATE FUNCTION public.gridex_ediel_restriction_consent_gap_v1(
  p_company_id uuid, p_consent_id uuid, p_restriction_id uuid, p_outbox_id uuid
) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  f jsonb := public.gridex_ediel_restriction_case_facts_v1(p_company_id, p_outbox_id);
  k public.customer_restriction_consents%rowtype;
BEGIN
  IF p_consent_id IS NULL THEN RETURN 'restriction_ediel_consent_evidence_required'; END IF;
  SELECT * INTO k FROM public.customer_restriction_consents
  WHERE id = p_consent_id AND company_id = p_company_id AND customer_id = (f ->> 'customerId')::uuid;
  IF NOT FOUND OR k.withdrawn_at IS NOT NULL OR k.consented_at > statement_timestamp() THEN
    RETURN 'restriction_ediel_consent_invalid';
  END IF;
  IF k.restriction_id <> p_restriction_id
     OR NOT ((f ->> 'messageType') = ANY (k.covered_message_types))
     OR f ->> 'recipientActor' IS NULL OR NOT ((f ->> 'recipientActor') = ANY (k.covered_recipients))
     OR NOT (public.gridex_ediel_restriction_personal_segments_v1(ARRAY(SELECT jsonb_array_elements_text(f -> 'disclosedSegments')))
             <@ (k.covered_segments || ARRAY['CTA', 'COM'])) THEN
    RETURN 'restriction_ediel_consent_not_covering';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_restriction_consent_gap_v1(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 6. Market gate: sender role, ESCO Z13 grant ------------------------------------

CREATE OR REPLACE FUNCTION public.gridex_ediel_restriction_process_gate_v1(p_company_id uuid, p_outbox_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  f jsonb := public.gridex_ediel_restriction_case_facts_v1(p_company_id, p_outbox_id);
  o public.ediel_outbox%rowtype;
  m public.ediel_messages%rowtype;
  sr public.supplier_switch_requests%rowtype;
  v_contract uuid;
  v_recipient text := f ->> 'recipientActor';
  v_sender text;
  v_sender_roles text[];
  v_sender_supplier boolean;
BEGIN
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id;
  v_sender := coalesce(nullif(btrim(m.sender_ediel_id), ''), nullif(btrim(m.unb_sender_id), ''));
  IF v_sender IS NULL OR (SELECT count(*) FROM public.actor_readiness_status a WHERE a.ediel_id = v_sender) <> 1 THEN
    RETURN 'restriction_ediel_exception_sender_unverified';
  END IF;
  SELECT coalesce(a.roles, ARRAY[]::text[]), a.has_supplier_role IS TRUE INTO v_sender_roles, v_sender_supplier
  FROM public.actor_readiness_status a WHERE a.ediel_id = v_sender;

  IF f ->> 'family' = 'PRODAT' AND f ->> 'code' = 'Z13' THEN
    IF NOT (v_sender_roles && ARRAY['energy_service_company', 'esco']) THEN
      RETURN 'restriction_ediel_exception_sender_role_invalid';
    END IF;
    IF v_recipient IS NULL
       OR (SELECT count(*) FROM public.actor_readiness_status a WHERE a.ediel_id = v_recipient) <> 1
       OR NOT EXISTS (
         SELECT 1 FROM public.ediel_message_semantics s
         JOIN public.actor_readiness_status a ON a.ediel_id = v_recipient
         WHERE s.is_active AND upper(s.message_family) = 'PRODAT' AND upper(s.message_code) = 'Z13'
           AND (s.subtype IS NULL OR upper(s.subtype) = coalesce(f ->> 'subtype', ''))
           AND s.direction IN ('outbound', 'both') AND s.environment IN ('both', f ->> 'environment')
           AND lower(s.sender_role) IN ('esco', 'energy_service_company')
           AND lower(s.receiver_role) IN ('grid_owner', 'netowner', 'network_owner')
           AND a.has_grid_owner_role IS TRUE AND a.can_use_for_prodat IS TRUE) THEN
      RETURN 'restriction_ediel_exception_recipient_invalid';
    END IF;
    -- The grant (POA-backed metering permission) for exactly this facility and grid owner.
    IF m.operation_id IS NULL OR m.metering_point_id IS NULL OR NOT EXISTS (
         SELECT 1 FROM public.metering_permissions p
         WHERE p.id = m.operation_id AND p.company_id = p_company_id AND p.customer_id = m.customer_id
           AND p.metering_point_id = m.metering_point_id
           AND p.grid_owner_ediel_id = v_recipient
           AND p.authorization_document_id IS NOT NULL
           AND p.status IN ('z13_ready', 'z13_sent')
           AND (p.requested_end_date IS NULL OR p.requested_end_date >= current_date)) THEN
      RETURN 'restriction_ediel_exception_grant_missing';
    END IF;
    RETURN NULL;
  END IF;

  -- Every other message: the sender is an electricity supplier.
  IF NOT v_sender_supplier THEN
    RETURN 'restriction_ediel_exception_sender_role_invalid';
  END IF;
  IF f ->> 'processKind' IN ('supplier_switch', 'move_in') THEN
    SELECT * INTO sr FROM public.supplier_switch_requests
    WHERE id = (f ->> 'switchRequestId')::uuid AND company_id = p_company_id AND customer_id = (f ->> 'customerId')::uuid;
    v_contract := coalesce(sr.customer_contract_id, sr.contract_id);
    IF sr.id IS NULL OR v_contract IS NULL
       OR (sr.customer_contract_id IS NOT NULL AND sr.contract_id IS NOT NULL AND sr.customer_contract_id <> sr.contract_id)
       OR NOT EXISTS (
         SELECT 1 FROM public.customer_contract_lifecycle_readiness_v r
         WHERE r.company_id = p_company_id AND r.customer_id = sr.customer_id AND r.customer_contract_id = v_contract
           AND r.customer_site_id IS NOT DISTINCT FROM coalesce(sr.customer_site_id, sr.site_id)
           AND r.switch_ready IS TRUE) THEN
      RETURN 'restriction_ediel_exception_contract_unverified';
    END IF;
    RETURN NULL;
  END IF;
  IF v_recipient IS NULL
     OR (SELECT count(*) FROM public.actor_readiness_status a WHERE a.ediel_id = v_recipient) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM public.ediel_message_semantics s
       JOIN public.actor_readiness_status a ON a.ediel_id = v_recipient
       WHERE s.is_active
         AND upper(s.message_family) = f ->> 'family' AND upper(s.message_code) = f ->> 'code'
         AND coalesce(upper(s.subtype), '') = coalesce(f ->> 'subtype', '')
         AND s.direction IN ('outbound', 'both') AND s.environment IN ('both', f ->> 'environment')
         AND lower(s.sender_role) IN ('supplier', 'power_supplier', 'electricity_supplier')
         AND ((lower(s.receiver_role) IN ('grid_owner', 'netowner', 'network_owner') AND a.has_grid_owner_role IS TRUE)
           OR (lower(s.receiver_role) IN ('supplier', 'power_supplier', 'electricity_supplier') AND a.has_supplier_role IS TRUE))
         AND (CASE WHEN f ->> 'family' = 'PRODAT' THEN a.can_use_for_prodat ELSE a.can_use_for_utilts END) IS TRUE) THEN
    RETURN 'restriction_ediel_exception_obligation_not_applicable';
  END IF;
  RETURN NULL;
END $$;

-- 7. Send-time validity: exception, consent, contacts, gate ----------------------

CREATE OR REPLACE FUNCTION public.gridex_ediel_restriction_exception_valid_v1(p_company_id uuid, p_outbox_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  f jsonb := public.gridex_ediel_restriction_case_facts_v1(p_company_id, p_outbox_id);
  v_covered text[] := NULL;
  r record;
  e public.customer_processing_restriction_exceptions%rowtype;
BEGIN
  FOR r IN
    SELECT id FROM public.customer_processing_restrictions
    WHERE company_id = p_company_id AND customer_id = (f ->> 'customerId')::uuid
      AND status IN ('active', 'lift_decided') AND effective_from <= statement_timestamp()
      AND 'ediel_outbound' = ANY (operations)
  LOOP
    SELECT * INTO e FROM public.customer_processing_restriction_exceptions x
    WHERE x.company_id = p_company_id AND x.restriction_id = r.id AND x.operation = 'ediel_outbound'
      AND x.revoked_at IS NULL AND x.ediel_outbox_id = p_outbox_id
      AND x.ediel_message_id = (f ->> 'messageId')::uuid
      AND x.approved_payload_hash IS NOT DISTINCT FROM f ->> 'payloadHash'
      AND x.message_type = f ->> 'messageType'
      AND x.recipient_actor IS NOT DISTINCT FROM f ->> 'recipientActor'
    ORDER BY x.recorded_at DESC LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    IF e.ground = 'consent' THEN
      IF public.gridex_ediel_restriction_consent_gap_v1(p_company_id, e.consent_id, r.id, p_outbox_id) IS NOT NULL THEN
        RETURN false;
      END IF;
      v_covered := coalesce(v_covered, (SELECT covered_segments FROM public.customer_restriction_consents WHERE id = e.consent_id));
    ELSE
      v_covered := ARRAY[]::text[];
    END IF;
  END LOOP;
  IF public.gridex_ediel_restriction_contact_assessment_v1(p_company_id, p_outbox_id, coalesce(v_covered, ARRAY[]::text[])) ->> 'code' IS NOT NULL THEN
    RETURN false;
  END IF;
  RETURN public.gridex_ediel_restriction_process_gate_v1(p_company_id, p_outbox_id) IS NULL;
END $$;

-- 8. Consent commands -------------------------------------------------------------

CREATE FUNCTION public.gridex_record_customer_restriction_consent_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid, p_consent jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.customer_processing_restrictions%rowtype;
  v_processing text := btrim(coalesce(p_consent ->> 'approvedProcessing', ''));
  v_information text := btrim(coalesce(p_consent ->> 'informationProvided', ''));
  v_kind text := btrim(coalesce(p_consent ->> 'evidenceKind', ''));
  v_evidence text := btrim(coalesce(p_consent ->> 'evidenceReference', ''));
  v_at timestamptz;
  v_types text[];
  v_recipients text[];
  v_segments text[];
  v_id uuid;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  r := public.gridex_customer_restriction_lock_v1(p_company_id, p_restriction_id);
  IF r.status = 'lifted' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_restriction_state_invalid', DETAIL = r.status;
  END IF;
  IF jsonb_typeof(p_consent) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_consent_fields_required';
  END IF;
  -- The customer's request for the action (switch, move, ...) is not consent.
  IF v_kind = '' OR v_kind = 'customer_request' OR p_consent ->> 'basis' = 'customer_request' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_consent_request_is_not_consent';
  END IF;
  IF (p_consent -> 'freelyGiven') IS DISTINCT FROM 'true'::jsonb OR (p_consent -> 'specific') IS DISTINCT FROM 'true'::jsonb
     OR (p_consent -> 'informed') IS DISTINCT FROM 'true'::jsonb OR (p_consent -> 'unambiguous') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_consent_not_valid';
  END IF;
  BEGIN
    v_at := (p_consent ->> 'consentedAt')::timestamptz;
  EXCEPTION WHEN others THEN v_at := NULL;
  END;
  IF jsonb_typeof(p_consent -> 'messageTypes') = 'array' THEN
    v_types := ARRAY(SELECT DISTINCT upper(btrim(x)) FROM jsonb_array_elements_text(p_consent -> 'messageTypes') x WHERE btrim(x) <> '');
  END IF;
  IF jsonb_typeof(p_consent -> 'recipients') = 'array' THEN
    v_recipients := ARRAY(SELECT DISTINCT btrim(x) FROM jsonb_array_elements_text(p_consent -> 'recipients') x WHERE btrim(x) <> '');
  END IF;
  IF jsonb_typeof(p_consent -> 'segments') = 'array' THEN
    v_segments := ARRAY(SELECT DISTINCT upper(btrim(x)) FROM jsonb_array_elements_text(p_consent -> 'segments') x WHERE btrim(x) <> '');
  END IF;
  IF length(v_processing) NOT BETWEEN 10 AND 2000 OR length(v_information) NOT BETWEEN 10 AND 4000
     OR v_kind NOT IN ('recorded_call', 'signed_document', 'written_message', 'in_person_record')
     OR length(v_evidence) NOT BETWEEN 1 AND 200 OR v_at IS NULL OR v_at > statement_timestamp()
     OR coalesce(cardinality(v_types), 0) = 0 OR coalesce(cardinality(v_recipients), 0) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_consent_fields_required';
  END IF;
  INSERT INTO public.customer_restriction_consents (company_id, customer_id, restriction_id, approved_processing,
    information_provided, consented_at, evidence_kind, evidence_reference, freely_given, specific, informed, unambiguous,
    covered_message_types, covered_recipients, covered_segments, recorded_by)
  VALUES (p_company_id, r.customer_id, r.id, v_processing, v_information, v_at, v_kind, v_evidence, true, true, true, true,
    v_types, v_recipients, coalesce(v_segments, ARRAY[]::text[]), p_actor_user_id)
  RETURNING id INTO v_id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
    'customer_restriction.consent_recorded', jsonb_build_object('reference', r.reference, 'consent_id', v_id,
      'evidence_kind', v_kind, 'message_types', to_jsonb(v_types)));
  RETURN jsonb_build_object('consentId', v_id, 'restrictionId', r.id);
END $$;
REVOKE ALL ON FUNCTION public.gridex_record_customer_restriction_consent_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_restriction_consent_v1(uuid, uuid, uuid, jsonb) TO service_role;

CREATE FUNCTION public.gridex_withdraw_customer_restriction_consent_v1(
  p_company_id uuid, p_consent_id uuid, p_actor_user_id uuid, p_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  k public.customer_restriction_consents%rowtype;
  v_reference text := btrim(coalesce(p_reference, ''));
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  SELECT * INTO k FROM public.customer_restriction_consents WHERE id = p_consent_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'restriction_consent_not_found'; END IF;
  IF k.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'restriction_consent_already_withdrawn';
  END IF;
  IF length(v_reference) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_consent_fields_required';
  END IF;
  UPDATE public.customer_restriction_consents SET withdrawn_at = now(), withdrawn_by = p_actor_user_id, withdrawal_reference = v_reference
  WHERE id = k.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', k.restriction_id,
    'customer_restriction.consent_withdrawn', jsonb_build_object('consent_id', k.id));
  RETURN jsonb_build_object('consentId', k.id, 'withdrawn', true);
END $$;
REVOKE ALL ON FUNCTION public.gridex_withdraw_customer_restriction_consent_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_withdraw_customer_restriction_consent_v1(uuid, uuid, uuid, text) TO service_role;

CREATE FUNCTION public.gridex_register_ediel_functional_contact_v1(
  p_company_id uuid, p_actor_user_id uuid, p_value text, p_kind text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_value text := lower(btrim(coalesce(p_value, '')));
  v_id uuid;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  IF p_kind = 'switchboard' THEN v_value := regexp_replace(v_value, '[^0-9+]', '', 'g'); END IF;
  IF length(v_value) NOT BETWEEN 2 AND 200 OR p_kind IS NULL OR p_kind NOT IN ('functional_mailbox', 'switchboard', 'functional_unit') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'ediel_functional_contact_invalid';
  END IF;
  INSERT INTO public.ediel_functional_contacts (company_id, contact_value, kind, registered_by)
  VALUES (p_company_id, v_value, p_kind, p_actor_user_id)
  ON CONFLICT (company_id, contact_value) DO UPDATE SET kind = EXCLUDED.kind
  RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (actor_user_id, company_id, entity_type, entity_id, action, metadata)
  VALUES (p_actor_user_id, p_company_id, 'ediel_functional_contact', v_id::text, 'ediel_functional_contact.registered',
    jsonb_build_object('kind', p_kind));
  RETURN jsonb_build_object('contactId', v_id);
END $$;
REVOKE ALL ON FUNCTION public.gridex_register_ediel_functional_contact_v1(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_register_ediel_functional_contact_v1(uuid, uuid, text, text) TO service_role;

-- 9. Approval ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.gridex_approve_ediel_restriction_exception_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_exception jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c public.customer_restriction_ediel_cases%rowtype;
  o public.ediel_outbox%rowtype;
  f jsonb;
  r record;
  v_gate text;
  v_gap text;
  v_contacts jsonb;
  v_ground text := p_exception ->> 'ground';
  v_type text := upper(btrim(coalesce(p_exception ->> 'messageType', '')));
  v_recipient text := btrim(coalesce(p_exception ->> 'recipientActor', ''));
  v_rule text := btrim(coalesce(p_exception ->> 'marketRule', ''));
  v_reason text := btrim(coalesce(p_exception ->> 'reason', ''));
  v_evidence text := btrim(coalesce(p_exception ->> 'evidenceReference', ''));
  v_consent_text text := btrim(coalesce(p_exception ->> 'consentId', ''));
  v_consent uuid;
  v_covered text[] := ARRAY[]::text[];
  v_check text;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_id uuid;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  SELECT * INTO c FROM public.customer_restriction_ediel_cases WHERE id = p_case_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'restriction_ediel_case_not_found';
  END IF;
  IF c.status <> 'pending' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'restriction_ediel_case_state_invalid', DETAIL = c.status;
  END IF;
  IF jsonb_typeof(p_exception) IS DISTINCT FROM 'object'
     OR v_ground IS NULL OR v_ground NOT IN ('consent', 'legal_claims', 'protection_of_rights', 'important_public_interest')
     OR length(v_type) NOT BETWEEN 3 AND 40 OR length(v_recipient) NOT BETWEEN 1 AND 100
     OR length(v_rule) NOT BETWEEN 3 AND 300 OR length(v_reason) NOT BETWEEN 10 AND 2000
     OR length(v_evidence) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_ediel_exception_fields_required';
  END IF;
  IF v_ground = 'consent' THEN
    -- Consent needs a recorded consent; the customer's own request is never enough.
    IF v_consent_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_ediel_consent_evidence_required';
    END IF;
    v_consent := v_consent_text::uuid;
  ELSIF v_consent_text <> '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_ediel_consent_ground_mismatch';
  END IF;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = c.ediel_outbox_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND OR o.status IS DISTINCT FROM 'blocked_tenant_state' OR o.blocked_reason IS DISTINCT FROM 'customer_processing_restricted' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'restriction_ediel_case_item_not_held';
  END IF;
  f := public.gridex_ediel_restriction_case_facts_v1(p_company_id, o.id);
  IF v_type <> f ->> 'messageType' OR v_recipient IS DISTINCT FROM f ->> 'recipientActor'
     OR (f ->> 'messageId')::uuid <> c.ediel_message_id THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_ediel_exception_message_mismatch';
  END IF;
  v_gate := public.gridex_ediel_restriction_process_gate_v1(p_company_id, o.id);
  IF v_gate IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = v_gate;
  END IF;
  IF v_consent IS NOT NULL THEN
    SELECT covered_segments INTO v_covered FROM public.customer_restriction_consents
    WHERE id = v_consent AND company_id = p_company_id;
    v_covered := coalesce(v_covered, ARRAY[]::text[]);
  END IF;
  -- The finished rendered message: contact segments.
  v_contacts := public.gridex_ediel_restriction_contact_assessment_v1(p_company_id, o.id, v_covered);
  IF v_contacts ->> 'code' = 'restriction_ediel_mandatory_contact_restricted' THEN
    -- Mandatory field covered by the restriction: stop and route the case to the authorized handler.
    UPDATE public.customer_restriction_ediel_cases SET routed_reason = 'mandatory_contact_restricted', routed_at = now(), updated_at = now()
    WHERE id = c.id;
    INSERT INTO public.audit_logs (actor_user_id, company_id, entity_type, entity_id, action, metadata)
    VALUES (p_actor_user_id, p_company_id, 'customer_restriction_ediel_case', c.id::text, 'ediel_outbound.restriction_case_routed',
      jsonb_build_object('ediel_outbox_id', o.id, 'reason', 'mandatory_contact_restricted', 'findings', v_contacts -> 'findings'));
    RETURN jsonb_build_object('caseId', c.id, 'exceptionIds', '[]'::jsonb, 'released', false,
      'routed', true, 'blockedReason', 'restriction_ediel_mandatory_contact_restricted');
  ELSIF v_contacts ->> 'code' IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = v_contacts ->> 'code';
  END IF;
  v_check := CASE WHEN f ->> 'family' = 'PRODAT' AND f ->> 'code' = 'Z13' THEN 'grant_verified'
                  WHEN f ->> 'processKind' IN ('supplier_switch', 'move_in') THEN 'contract_verified'
                  ELSE 'obligation_verified' END;
  UPDATE public.customer_restriction_ediel_cases SET status = 'approved', approved_by = p_actor_user_id, approved_at = now(),
    approved_exception_ids = ARRAY[]::uuid[], updated_at = now()
  WHERE id = c.id;
  FOR r IN
    SELECT id, reference FROM public.customer_processing_restrictions
    WHERE company_id = p_company_id AND customer_id = c.customer_id AND status IN ('active', 'lift_decided')
      AND effective_from <= statement_timestamp() AND 'ediel_outbound' = ANY (operations)
    ORDER BY id FOR UPDATE
  LOOP
    IF v_ground = 'consent' THEN
      v_gap := public.gridex_ediel_restriction_consent_gap_v1(p_company_id, v_consent, r.id, o.id);
      IF v_gap IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = v_gap;
      END IF;
    END IF;
    UPDATE public.customer_processing_restriction_exceptions
    SET revoked_at = now(), revoked_by = p_actor_user_id, revoke_reason = 'Ersatt av ny prövning av meddelandet'
    WHERE company_id = p_company_id AND restriction_id = r.id AND ediel_outbox_id = o.id AND revoked_at IS NULL;
    INSERT INTO public.customer_processing_restriction_exceptions (company_id, restriction_id, operation, ground, documentation,
      evidence_reference, recorded_by, ediel_outbox_id, ediel_message_id, message_type, recipient_actor, market_rule,
      exception_reason, approved_payload_hash, disclosed_segments, process_check, consent_id)
    VALUES (p_company_id, r.id, 'ediel_outbound', v_ground, v_reason, v_evidence, p_actor_user_id, o.id, (f ->> 'messageId')::uuid,
      f ->> 'messageType', f ->> 'recipientActor', v_rule, v_reason, f ->> 'payloadHash',
      ARRAY(SELECT jsonb_array_elements_text(f -> 'disclosedSegments')), v_check, v_consent)
    RETURNING id INTO v_id;
    v_ids := v_ids || v_id;
    PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
      'customer_restriction.ediel_exception_approved', jsonb_build_object('reference', r.reference, 'exception_id', v_id,
        'case_id', c.id, 'ediel_outbox_id', o.id, 'message_type', f ->> 'messageType', 'ground', v_ground,
        'process_kind', f ->> 'processKind', 'process_check', v_check, 'consent_id', v_consent));
  END LOOP;
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'restriction_ediel_case_not_restricted';
  END IF;
  UPDATE public.customer_restriction_ediel_cases SET approved_exception_ids = v_ids, routed_reason = NULL, routed_at = NULL,
    updated_at = now() WHERE id = c.id;
  RETURN jsonb_build_object('caseId', c.id, 'exceptionIds', to_jsonb(v_ids), 'routed', false,
    'released', (SELECT status = 'queued' FROM public.ediel_outbox WHERE id = o.id AND company_id = p_company_id));
END $$;
