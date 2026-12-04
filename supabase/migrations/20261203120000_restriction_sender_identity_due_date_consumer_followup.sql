-- Reviewer follow-up (PR #1285) to the GDPR art. 18 Ediel and due-day forwards. Every replaced body is anchored
-- to its reviewed pre-image (or this post-image, so a rerun is a no-op) and verified against its post-image.
-- - B1: gridex_ediel_restriction_process_gate_v1 binds the art. 18.2 sender to the message company's own active
--   Ediel identity (ediel_actor_settings, same environment, valid today) and requires a verified Ediel identifier
--   of that single market actor (platform_actor_identifiers.is_verified); a conflicting UNB sender fails closed.
-- - B2: gridex_freeze_invoice_due_date_v1 derives the consumer rule in the database
--   (gridex_invoice_groups.customer_is_consumer_v1, unknown -> consumer) and refuses a disagreeing caller value
--   with invoice_due_date_consumer_mismatch.
-- - N1: an Ediel message without customer_id is checked against the customer it is linked to (switch request,
--   metering point, site within the company) by the send check, the insert hold and the case facts; an ambiguous
--   linkage raises restriction_ediel_customer_linkage_ambiguous (fail closed).
-- - N3: invoice_due_day_deviations.customer_id references the company's own customer (composite FK).
-- No grants are widened; new helper is closed to every API role.
BEGIN;

-- ==== section: N1 ====
CREATE OR REPLACE FUNCTION public.gridex_ediel_message_restriction_customer_v1(p_company_id uuid, p_message_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  m public.ediel_messages%rowtype;
  v_ids uuid[];
BEGIN
  SELECT * INTO m FROM public.ediel_messages WHERE id = p_message_id AND company_id = p_company_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF m.customer_id IS NOT NULL THEN RETURN m.customer_id; END IF;
  SELECT array_agg(DISTINCT x.customer_id) INTO v_ids FROM (
    SELECT s.customer_id FROM public.supplier_switch_requests s
    WHERE m.switch_request_id IS NOT NULL AND s.id = m.switch_request_id AND s.company_id = p_company_id
    UNION ALL
    SELECT mp.customer_id FROM public.metering_points mp
    WHERE m.metering_point_id IS NOT NULL AND mp.id = m.metering_point_id AND mp.company_id = p_company_id
    UNION ALL
    SELECT cs.customer_id FROM public.customer_sites cs
    WHERE m.site_id IS NOT NULL AND cs.id = m.site_id AND cs.company_id = p_company_id) x
  WHERE x.customer_id IS NOT NULL;
  IF coalesce(cardinality(v_ids), 0) > 1 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'restriction_ediel_customer_linkage_ambiguous', DETAIL = p_message_id::text;
  END IF;
  RETURN v_ids[1];
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_message_restriction_customer_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $pre$
DECLARE v_hash text := (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
  WHERE p.oid = to_regprocedure('public.gridex_outbound_item_restriction_target_v1(uuid,text,uuid)'));
BEGIN
  IF v_hash IS NULL OR v_hash NOT IN ('5009b75ae2a7ec517fa915388771da60a415c301627f7de8a1850fbbe73b395c', '9e8d7307e2c4d091d84b81e7eeba8ec8a75ad8afeb172d39a1fec9d9b84e4e7e') THEN
    RAISE EXCEPTION 'restriction_outbound_target_preimage_mismatch' USING ERRCODE = '55000', DETAIL = coalesce(v_hash, 'missing');
  END IF;
END $pre$;

CREATE OR REPLACE FUNCTION public.gridex_outbound_item_restriction_target_v1(p_company_id uuid, p_channel text, p_item_id uuid,
  OUT customer_id uuid, OUT operation text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_event_type text; v_type_known boolean;
BEGIN
  IF p_company_id IS NULL OR p_item_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'outbound_restriction_item_invalid';
  END IF;
  IF p_channel = 'ediel_outbox' THEN
    -- A message without customer_id is still checked against the customer it is linked to (switch request,
    -- metering point, site); an ambiguous linkage raises (fail closed).
    SELECT public.gridex_ediel_message_restriction_customer_v1(p_company_id, o.ediel_message_id), 'ediel_outbound'
    INTO customer_id, operation
    FROM public.ediel_outbox o
    WHERE o.id = p_item_id AND o.company_id = p_company_id;
  ELSIF p_channel = 'manual_email_outbox' THEN
    SELECT r.customer_id, 'communications' INTO customer_id, operation
    FROM public.manual_email_outbox o
    LEFT JOIN public.grid_owner_information_requests r ON r.id = o.request_id AND r.company_id = p_company_id
    WHERE o.id = p_item_id AND o.company_id = p_company_id;
  ELSIF p_channel = 'webhook_deliveries' THEN
    SELECT e.subject_customer_id, d.event_type, c.operation
    INTO customer_id, v_event_type, operation
    FROM public.webhook_deliveries d
    LEFT JOIN public.domain_events e ON e.id = d.domain_event_id AND e.company_id = p_company_id
    LEFT JOIN public.webhook_subscriptions s ON s.id = d.webhook_subscription_id AND s.company_id = p_company_id
    LEFT JOIN public.webhook_event_processing_classifications c ON c.event_type = d.event_type
      AND c.recipient_kind = CASE WHEN lower(coalesce(s.metadata ->> 'source', '')) = 'partner_api' THEN 'partner' ELSE 'website' END
    WHERE d.id = p_item_id AND d.company_id = p_company_id;
    IF FOUND AND operation IS NULL THEN
      SELECT EXISTS (SELECT 1 FROM public.webhook_event_processing_classifications k WHERE k.event_type = v_event_type)
      INTO v_type_known;
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = CASE WHEN v_type_known
        THEN 'webhook_event_recipient_unclassified' ELSE 'webhook_event_type_unclassified' END;
    END IF;
  ELSE
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'outbound_restriction_channel_unknown';
  END IF;
  IF operation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'outbound_restriction_item_not_found';
  END IF;
END $$;
DO $post$
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.gridex_outbound_item_restriction_target_v1(uuid,text,uuid)')) IS DISTINCT FROM '9e8d7307e2c4d091d84b81e7eeba8ec8a75ad8afeb172d39a1fec9d9b84e4e7e' THEN
    RAISE EXCEPTION 'restriction_outbound_target_postimage_mismatch' USING ERRCODE = '55000';
  END IF;
END $post$;

DO $pre$
DECLARE v_hash text := (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
  WHERE p.oid = to_regprocedure('public.gridex_ediel_restriction_hold_tg_v1()'));
BEGIN
  IF v_hash IS NULL OR v_hash NOT IN ('7ef79ead76b01e353eb375b9aa4af67da412c9ec4390c5136710e19f572587c9', 'c0a2b912be561ef66c803669e4f4f2396cfa69688d3d4c861b5e77319b4de50d') THEN
    RAISE EXCEPTION 'restriction_hold_trigger_preimage_mismatch' USING ERRCODE = '55000', DETAIL = coalesce(v_hash, 'missing');
  END IF;
END $pre$;

CREATE OR REPLACE FUNCTION public.gridex_ediel_restriction_hold_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_customer uuid;
BEGIN
  IF NEW.company_id IS NULL OR NEW.status IN ('sent', 'superseded', 'failed', 'blocked_tenant_state') THEN RETURN NEW; END IF;
  v_customer := public.gridex_ediel_message_restriction_customer_v1(NEW.company_id, NEW.ediel_message_id);
  IF v_customer IS NOT NULL AND public.gridex_customer_processing_restricted_v1(NEW.company_id, v_customer, 'ediel_outbound') THEN
    NEW.status := 'blocked_tenant_state';
    NEW.blocked_reason := 'customer_processing_restricted';
    NEW.blocked_at := now();
  END IF;
  RETURN NEW;
END $$;
DO $post$
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.gridex_ediel_restriction_hold_tg_v1()')) IS DISTINCT FROM 'c0a2b912be561ef66c803669e4f4f2396cfa69688d3d4c861b5e77319b4de50d' THEN
    RAISE EXCEPTION 'restriction_hold_trigger_postimage_mismatch' USING ERRCODE = '55000';
  END IF;
END $post$;

DO $pre$
DECLARE v_hash text := (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
  WHERE p.oid = to_regprocedure('public.gridex_ediel_restriction_case_facts_v1(uuid,uuid)'));
BEGIN
  IF v_hash IS NULL OR v_hash NOT IN ('92396dede5289c017b122178fea511320345b8bde655716f117c22f50e8772b6', 'a196f73f434989dec58a14b9f7acab2922810285a4cbd5f01bb6dfcaa21d0157') THEN
    RAISE EXCEPTION 'restriction_case_facts_preimage_mismatch' USING ERRCODE = '55000', DETAIL = coalesce(v_hash, 'missing');
  END IF;
END $pre$;

-- Anchored patch: only the customer check changes; the complete definition (owner, ACL, settings) is reused.
DO $patch$
DECLARE
  target_oid oid := to_regprocedure('public.gridex_ediel_restriction_case_facts_v1(uuid,uuid)');
  source_body text;
  definition text;
  metadata_before jsonb;
  anchor constant text := E'  IF NOT FOUND OR m.customer_id IS NULL THEN\n';
  replacement constant text := $r$  m.customer_id := CASE WHEN m.id IS NULL THEN NULL
    ELSE public.gridex_ediel_message_restriction_customer_v1(p_company_id, m.id) END;
  IF m.id IS NULL OR m.customer_id IS NULL THEN
$r$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid), to_jsonb(p) - 'prosrc' INTO source_body, definition, metadata_before
  FROM pg_proc p WHERE p.oid = target_oid;
  IF encode(sha256(convert_to(source_body, 'UTF8')), 'hex') = 'a196f73f434989dec58a14b9f7acab2922810285a4cbd5f01bb6dfcaa21d0157' THEN RETURN; END IF;
  IF (length(source_body) - length(replace(source_body, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION 'restriction_case_facts_anchor_mismatch' USING ERRCODE = '55000';
  END IF;
  IF encode(sha256(convert_to(replace(source_body, anchor, replacement), 'UTF8')), 'hex') <> 'a196f73f434989dec58a14b9f7acab2922810285a4cbd5f01bb6dfcaa21d0157'
     OR strpos(definition, source_body) = 0 THEN
    RAISE EXCEPTION 'restriction_case_facts_postimage_mismatch' USING ERRCODE = '55000';
  END IF;
  EXECUTE overlay(definition PLACING replace(source_body, anchor, replacement)
    FROM strpos(definition, source_body) FOR length(source_body));
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = target_oid) IS DISTINCT FROM metadata_before THEN
    RAISE EXCEPTION 'restriction_case_facts_metadata_changed' USING ERRCODE = '55000';
  END IF;
END $patch$;
DO $post$
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.gridex_ediel_restriction_case_facts_v1(uuid,uuid)')) IS DISTINCT FROM 'a196f73f434989dec58a14b9f7acab2922810285a4cbd5f01bb6dfcaa21d0157' THEN
    RAISE EXCEPTION 'restriction_case_facts_postimage_mismatch' USING ERRCODE = '55000';
  END IF;
END $post$;

-- ==== section: B1 ====
DO $pre$
DECLARE v_hash text := (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
  WHERE p.oid = to_regprocedure('public.gridex_ediel_restriction_process_gate_v1(uuid,uuid)'));
BEGIN
  IF v_hash IS NULL OR v_hash NOT IN ('50e0e95c376fe38455bac091d66a14f876be1bbabd077b8aab78e7fe5cf65e05', 'badbeef3ebf5879504e582707fb3ab0f0f993534dde4b67b6118ab4822945ecc') THEN
    RAISE EXCEPTION 'restriction_process_gate_preimage_mismatch' USING ERRCODE = '55000', DETAIL = coalesce(v_hash, 'missing');
  END IF;
END $pre$;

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
  -- The restriction customer as resolved by the case facts (message link or its unique customer linkage).
  m.customer_id := (f ->> 'customerId')::uuid;
  v_sender := coalesce(nullif(btrim(m.sender_ediel_id), ''), nullif(btrim(m.unb_sender_id), ''));
  -- Art. 18.2: the sender is this company's own active Ediel identity for the message environment, and that
  -- identity is a single, verified market actor. A conflicting UNB sender or an unverified identity fails closed.
  IF v_sender IS NULL
     OR (nullif(btrim(m.sender_ediel_id), '') IS NOT NULL AND nullif(btrim(m.unb_sender_id), '') IS NOT NULL
         AND btrim(m.sender_ediel_id) <> btrim(m.unb_sender_id))
     OR NOT EXISTS (
       SELECT 1 FROM public.ediel_actor_settings s
       WHERE s.company_id = p_company_id AND s.is_active IS TRUE AND btrim(s.actor_ediel_id) = v_sender
         AND lower(s.environment) = lower(coalesce(f ->> 'environment', ''))
         AND (s.valid_from IS NULL OR s.valid_from <= current_date) AND (s.valid_to IS NULL OR s.valid_to >= current_date))
     OR (SELECT count(*) FROM public.actor_readiness_status a WHERE a.ediel_id = v_sender) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM public.actor_readiness_status a
       JOIN public.platform_actor_identifiers i ON i.actor_id = a.platform_market_actor_id
       WHERE a.ediel_id = v_sender AND i.is_verified IS TRUE
         AND lower(i.identifier_type) IN ('edielid', 'ediel_id') AND btrim(i.identifier_value) = v_sender
         AND (i.valid_from IS NULL OR i.valid_from <= current_date) AND (i.valid_to IS NULL OR i.valid_to >= current_date)) THEN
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
DO $post$
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.gridex_ediel_restriction_process_gate_v1(uuid,uuid)')) IS DISTINCT FROM 'badbeef3ebf5879504e582707fb3ab0f0f993534dde4b67b6118ab4822945ecc' THEN
    RAISE EXCEPTION 'restriction_process_gate_postimage_mismatch' USING ERRCODE = '55000';
  END IF;
END $post$;

-- ==== section: B2 ====
DO $pre$
DECLARE v_hash text := (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
  WHERE p.oid = to_regprocedure('public.gridex_freeze_invoice_due_date_v1(uuid,uuid,date,integer,boolean)'));
BEGIN
  IF v_hash IS NULL OR v_hash NOT IN ('1be1e0fe9e04b5c02d6f134afee5f871f0ce10587fa081bd17bc1ced6758f860', '606123a0bb5dcb333f00f10b300c90b9abdd062f68818b5d6e6527a2d6db2bed') THEN
    RAISE EXCEPTION 'invoice_due_date_freeze_preimage_mismatch' USING ERRCODE = '55000', DETAIL = coalesce(v_hash, 'missing');
  END IF;
END $pre$;

CREATE OR REPLACE FUNCTION public.gridex_freeze_invoice_due_date_v1(p_company uuid, p_invoice uuid, p_send_date date,
  p_payment_days integer, p_consumer boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  customer uuid;
  consumer boolean;
  stored public.invoice_due_date_rule_records%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'invoice_due_date_service_role_required' USING ERRCODE = '42501';
  END IF;
  SELECT i.customer_id INTO customer FROM public.customer_invoices i WHERE i.company_id = p_company AND i.id = p_invoice;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice_due_date_invoice_missing' USING ERRCODE = 'P0002'; END IF;
  -- The consumer rule is derived here from the company's own customer row (unknown type -> consumer), as the
  -- consolidated issue does. A caller value that disagrees is refused so a stale application snapshot surfaces.
  consumer := gridex_invoice_groups.customer_is_consumer_v1(p_company, customer);
  IF p_consumer IS DISTINCT FROM consumer THEN
    RAISE EXCEPTION 'invoice_due_date_consumer_mismatch' USING ERRCODE = '22023',
      DETAIL = jsonb_build_object('callerConsumer', p_consumer, 'customerConsumer', consumer)::text;
  END IF;
  stored := public.gridex_record_invoice_due_date_v1(p_company, p_invoice, customer, p_send_date, p_payment_days, consumer);
  RETURN jsonb_build_object('dueDate', stored.due_date, 'rule', stored.rule, 'deviationId', stored.deviation_id,
    'sendDate', stored.send_date);
END
$$;
DO $post$
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.gridex_freeze_invoice_due_date_v1(uuid,uuid,date,integer,boolean)')) IS DISTINCT FROM '606123a0bb5dcb333f00f10b300c90b9abdd062f68818b5d6e6527a2d6db2bed' THEN
    RAISE EXCEPTION 'invoice_due_date_freeze_postimage_mismatch' USING ERRCODE = '55000';
  END IF;
END $post$;

-- ==== section: N3 ====
ALTER TABLE public.invoice_due_day_deviations
  ADD CONSTRAINT invoice_due_day_deviations_customer_fk FOREIGN KEY (customer_id, company_id)
  REFERENCES public.customers (id, company_id) NOT VALID;
ALTER TABLE public.invoice_due_day_deviations VALIDATE CONSTRAINT invoice_due_day_deviations_customer_fk;
-- ==== end ====

COMMIT;
