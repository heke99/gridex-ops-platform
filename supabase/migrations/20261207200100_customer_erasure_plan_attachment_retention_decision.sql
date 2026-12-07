-- GDPR-raderingsplanen (gridex_customer_erasure_plan_v1) räknade ALLA kundens
-- supportbilagor som 'erase'. PR #1289 (20261205100200) låter radering
-- (gridex_customer_erasure_apply_v1) behålla bilagor som den gemensamma
-- prövningen gridex_case_attachment_retention_decision_v1(..., 'erasure') inte
-- godtar (räkenskapsinformation, avtalsbevis, fullmakt, tvist, legal hold ...).
-- Planen redovisar nu samma utfall:
--  * finns prövningsfunktionen: support_attachments får eraseCount/retainCount;
--    behålls alla blir åtgärden 'retain' med reason 'attachment_retention' och
--    retainUntil = senaste retain_until; annars 'erase'.
--  * saknas den (före #1289): oförändrat beteende och byte-identisk plan.
-- Planhash: omfattningen hashar per kategori key/action/reason/retainUntil, inte
-- antal. eraseCount/retainCount ändrar därför inte hashen. Endast när alla
-- bilagor behålls ändras åtgärden (kategorin lämnar 'erasable'), och ett redan
-- godkänt förslag får då customer_erasure_scope_changed vid verkställande och
-- kräver ny bedömning, nytt förslag och nytt godkännande (avsiktligt: apply
-- skulle ändå inte radera dem). Merge-ordning: oberoende av #1289; funktionen
-- slås upp vid körning (to_regprocedure). Skriver inte audit_logs; ej audit19-pinnad.
-- Exakt föregångare (hash, ägare, säkerhetsattribut, search_path) krävs.
BEGIN;

DO $erasure_plan_attachment_decision_preflight$
DECLARE p pg_proc%rowtype;
BEGIN
  IF (SELECT count(*) FROM pg_proc x JOIN pg_namespace n ON n.oid = x.pronamespace
      WHERE n.nspname = 'public' AND x.proname = 'gridex_customer_erasure_plan_v1') <> 1 THEN
    RAISE EXCEPTION 'erasure_plan_attachment_decision_exact_predecessor_required: overloads' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO STRICT p FROM pg_proc WHERE oid = 'public.gridex_customer_erasure_plan_v1(uuid,uuid)'::regprocedure;
  IF encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') IS DISTINCT FROM '8a54d493e29dfa83a7ac56dcafa3fa80872cc42f3c259bb6c9aa46cb56cf6839'
     OR p.proowner IS DISTINCT FROM 'postgres'::regrole::oid
     OR p.prosecdef OR p.provolatile <> 's'
     OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog'] THEN
    RAISE EXCEPTION 'erasure_plan_attachment_decision_exact_predecessor_required' USING ERRCODE = '42501';
  END IF;
END $erasure_plan_attachment_decision_preflight$;

CREATE TEMPORARY TABLE gridex_erasure_plan_acl ON COMMIT DROP AS
  SELECT proacl::text AS acl FROM pg_proc WHERE oid = 'public.gridex_customer_erasure_plan_v1(uuid,uuid)'::regprocedure;

CREATE OR REPLACE FUNCTION public.gridex_customer_erasure_plan_v1(p_company_id uuid, p_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  c public.customers%rowtype;
  v_active boolean;
  v_supply boolean;
  v_unsettled boolean;
  v_blocked text;
  v_retention_until date;
  v_retention_ended boolean;
  v_counts jsonb;
  v_key text;
  v_count bigint;
  v_action text;
  v_reason text;
  v_until date;
  v_categories jsonb := '[]'::jsonb;
  v_erasable text[] := ARRAY[]::text[];
  v_att_decided boolean := false;
  v_att_erase bigint := 0;
  v_att_retain bigint := 0;
  v_att_until date;
  v_att_decision jsonb;
  v_att_id uuid;
BEGIN
  SELECT * INTO c FROM public.customers WHERE id = p_customer_id AND company_id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_not_found_for_tenant';
  END IF;

  -- Same gates as gridex_anonymize_customer_v1.
  v_active := c.status NOT IN ('archived', 'moved', 'inactive', 'terminated');
  v_supply := EXISTS (
    SELECT 1 FROM public.customer_supply_periods p
    WHERE p.customer_id = c.id AND p.status IN ('active', 'confirmed_by_grid_owner')
      AND (coalesce(p.actual_end_date, p.end_date) IS NULL OR coalesce(p.actual_end_date, p.end_date) >= current_date));
  v_unsettled := EXISTS (
    SELECT 1 FROM public.customer_invoices i
    WHERE i.customer_id = c.id AND i.status IN ('draft', 'issued', 'sent', 'overdue', 'failed'));
  v_retention_until := public.gridex_customer_retention_until_v1(c.id);
  v_retention_ended := v_retention_until IS NULL OR current_date >= v_retention_until;
  v_blocked := CASE WHEN c.legal_hold THEN 'legal_hold'
    WHEN v_active OR v_supply OR v_unsettled THEN 'ongoing_relationship' END;

  v_counts := jsonb_build_object(
    'identity_master',
      (CASE WHEN c.first_name IS NOT NULL OR c.last_name IS NOT NULL OR c.personal_number IS NOT NULL
         OR c.identity_number IS NOT NULL OR c.org_number IS NOT NULL OR c.organization_number IS NOT NULL
         OR c.apartment_number IS NOT NULL OR c.billing_street IS NOT NULL OR c.billing_postal_code IS NOT NULL
         OR c.billing_city IS NOT NULL OR c.metadata <> '{}'::jsonb OR c.anonymized_at IS NULL THEN 1 ELSE 0 END)
      + (SELECT count(*) FROM public.customer_addresses a WHERE a.customer_id = c.id AND a.company_id = c.company_id
           AND (a.street_1 IS NOT NULL OR a.street_2 IS NOT NULL OR a.postal_code IS NOT NULL OR a.city IS NOT NULL)),
    'contact_channels',
      (CASE WHEN c.email IS NOT NULL OR c.invoice_email IS NOT NULL OR c.phone IS NOT NULL THEN 1 ELSE 0 END)
      + (SELECT count(*) FROM public.customer_contacts x WHERE x.customer_id = c.id AND x.company_id = c.company_id
           AND (x.name IS NOT NULL OR x.email IS NOT NULL OR x.phone IS NOT NULL OR x.title IS NOT NULL)),
    'portal_access',
      (SELECT count(*) FROM public.customer_portal_accounts x WHERE x.customer_id = c.id AND x.company_id = c.company_id
         AND (x.email IS NOT NULL OR x.user_email IS NOT NULL OR x.is_active OR x.verified_identity_snapshot <> '{}'::jsonb))
      + (SELECT count(*) FROM public.customer_portal_identities x WHERE x.customer_id = c.id AND x.company_id = c.company_id
           AND (x.email IS NOT NULL OR x.verified_identifier_hash IS NOT NULL OR x.status NOT IN ('disabled', 'rejected'))),
    'internal_notes',
      (SELECT count(*) FROM public.customer_internal_notes x WHERE x.customer_id = c.id AND x.company_id = c.company_id
         AND (x.body NOT IN ('[Anteckning borttagen vid anonymisering]', '[Anteckning borttagen vid radering]')
              OR x.note IS NOT NULL OR x.metadata <> '{}'::jsonb)),
    'support_attachments',
      (SELECT count(*) FROM public.customer_case_attachments x WHERE x.customer_id = c.id AND x.company_id = c.company_id),
    'supporting_documents',
      (SELECT count(*) FROM public.customer_documents x WHERE x.customer_id = c.id AND x.company_id = c.company_id
         AND public.gridex_customer_erasure_document_class_v1(x) = 'supporting_documents'),
    'projections',
      (SELECT count(*) FROM public.customer_readiness_snapshots x WHERE x.customer_id = c.id AND x.company_id = c.company_id),
    'accounting_records',
      (SELECT count(*) FROM public.customer_invoices x WHERE x.customer_id = c.id AND x.company_id = c.company_id)
      + (SELECT count(*) FROM public.customer_billing_profile_revisions x WHERE x.customer_id = c.id AND x.company_id = c.company_id)
      + (SELECT count(*) FROM public.customer_documents x WHERE x.customer_id = c.id AND x.company_id = c.company_id
           AND public.gridex_customer_erasure_document_class_v1(x) = 'accounting_records'),
    'legal_documents',
      (SELECT count(*) FROM public.customer_contracts x WHERE x.customer_id = c.id AND x.company_id = c.company_id)
      + (SELECT count(*) FROM public.customer_documents x WHERE x.customer_id = c.id AND x.company_id = c.company_id
           AND public.gridex_customer_erasure_document_class_v1(x) = 'legal_documents'),
    'market_and_supply',
      (SELECT count(*) FROM public.customer_supply_periods x WHERE x.customer_id = c.id AND x.company_id = c.company_id)
      + (SELECT count(*) FROM public.customer_sites x WHERE x.customer_id = c.id AND x.company_id = c.company_id),
    'case_history',
      (SELECT count(*) FROM public.customer_cases x WHERE x.customer_id = c.id AND x.company_id = c.company_id),
    'audit_trail',
      (SELECT count(*) FROM public.audit_logs x WHERE x.company_id = c.company_id AND x.entity_type = 'customer'
         AND x.entity_id = c.id::text)
  );

  -- Support attachments follow the shared per-attachment retention check
  -- (gridex_case_attachment_retention_decision_v1, purpose 'erasure') when it
  -- is installed, the same check the erasure apply uses. Without it the plan
  -- keeps the previous behaviour (every attachment counted as erase).
  IF (v_counts ->> 'support_attachments')::bigint > 0
     AND to_regprocedure('public.gridex_case_attachment_retention_decision_v1(uuid,uuid,text)') IS NOT NULL THEN
    v_att_decided := true;
    FOR v_att_id IN SELECT x.id FROM public.customer_case_attachments x
                    WHERE x.customer_id = c.id AND x.company_id = c.company_id ORDER BY x.id LOOP
      EXECUTE 'SELECT public.gridex_case_attachment_retention_decision_v1($1, $2, $3)'
        INTO v_att_decision USING c.company_id, v_att_id, 'erasure';
      IF v_att_decision ->> 'decision' = 'eligible' THEN
        v_att_erase := v_att_erase + 1;
      ELSE
        v_att_retain := v_att_retain + 1;
        v_att_until := greatest(v_att_until, (v_att_decision ->> 'retain_until')::date);
      END IF;
    END LOOP;
  END IF;

  FOREACH v_key IN ARRAY ARRAY['identity_master', 'contact_channels', 'portal_access', 'internal_notes',
    'support_attachments', 'supporting_documents', 'projections', 'accounting_records', 'legal_documents',
    'market_and_supply', 'case_history', 'audit_trail'] LOOP
    v_count := (v_counts ->> v_key)::bigint;
    v_reason := NULL;
    v_until := NULL;
    IF v_key = 'identity_master' THEN
      IF v_count = 0 THEN
        v_action := CASE WHEN c.anonymized_at IS NOT NULL THEN 'done' ELSE 'none' END;
      ELSIF v_blocked IS NOT NULL THEN
        v_action := 'retain'; v_reason := v_blocked;
      ELSIF NOT v_retention_ended THEN
        v_action := 'retain'; v_reason := 'accounting_retention'; v_until := v_retention_until;
      ELSE
        v_action := 'anonymize';
      END IF;
    ELSIF v_key IN ('contact_channels', 'portal_access', 'internal_notes', 'support_attachments',
                    'supporting_documents', 'projections') THEN
      IF v_count = 0 THEN v_action := 'none';
      ELSIF v_blocked IS NOT NULL THEN v_action := 'retain'; v_reason := v_blocked;
      ELSIF v_key = 'support_attachments' AND v_att_decided AND v_att_erase = 0 THEN
        v_action := 'retain'; v_reason := 'attachment_retention'; v_until := v_att_until;
      ELSE v_action := 'erase';
      END IF;
    ELSE
      v_action := CASE WHEN v_count = 0 THEN 'none' ELSE 'retain' END;
      v_reason := CASE v_key
        WHEN 'accounting_records' THEN 'bookkeeping_act_seven_years'
        WHEN 'legal_documents' THEN 'contract_and_poa_evidence'
        WHEN 'market_and_supply' THEN 'market_process_evidence'
        WHEN 'case_history' THEN 'case_evidence'
        ELSE 'audit_trail' END;
      IF v_key = 'accounting_records' AND v_count > 0 THEN v_until := v_retention_until; END IF;
    END IF;
    IF v_action IN ('erase', 'anonymize') THEN v_erasable := v_erasable || v_key; END IF;
    v_categories := v_categories || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'key', v_key, 'count', v_count, 'action', v_action, 'reason', v_reason, 'retainUntil', v_until)
      || CASE WHEN v_key = 'support_attachments' AND v_att_decided
           THEN jsonb_build_object('eraseCount', v_att_erase, 'retainCount', v_att_retain) ELSE '{}'::jsonb END));
  END LOOP;

  RETURN jsonb_build_object(
    'customerId', c.id,
    'customerNumber', c.customer_number,
    'customerStatus', c.status,
    'legalHold', c.legal_hold,
    'anonymizedAt', c.anonymized_at,
    'blockedReason', v_blocked,
    'retentionUntil', v_retention_until,
    'retentionEnded', v_retention_ended,
    'categories', v_categories,
    'erasable', to_jsonb(v_erasable),
    'assessedAt', statement_timestamp());
END $$;


DO $erasure_plan_attachment_decision_postflight$
BEGIN
  IF (SELECT proacl::text FROM pg_proc WHERE oid = 'public.gridex_customer_erasure_plan_v1(uuid,uuid)'::regprocedure)
     IS DISTINCT FROM (SELECT acl FROM gridex_erasure_plan_acl) THEN
    RAISE EXCEPTION 'erasure_plan_attachment_decision_acl_changed' USING ERRCODE = '42501';
  END IF;
END $erasure_plan_attachment_decision_postflight$;

COMMIT;
