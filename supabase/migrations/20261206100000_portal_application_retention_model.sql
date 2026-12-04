-- Lagringsmodell för portalinloggningar och webb-/onboardingansökningar.
-- Ägarbeslut "steg 3" (2026-12-04): ingen generell radering. Varje post klassas i
--  (a) account_access        konto och behörighet/åtkomst (portalkonto, portalidentitet)
--  (b) login_history         inloggnings-/åtkomsthistorik (API-åtkomstlogg, portalhändelser,
--                            identitetsanspråk)
--  (c) abandoned_draft       påbörjade/avbrutna ansökningar utan ingånget avtal och
--                            oanvända signeringslänkar
--  (d) submitted_or_signed   inskickade/signerade handlingar: juridiska ögonblicksbilder,
--                            ansökningar kopplade till ingånget avtal, använda
--                            signeringslänkar och avtalsdokument (filer)
-- med orsakskoder. Regler:
--  * (a) raderas aldrig av detta jobb. Åtkomst vars underliggande relation upphört
--    kan STÄNGAS per bolag (reversibelt: tidigare status sparas, återöppning finns).
--  * (b) och (c) är konfigurerbara men har INGEN beslutad period: standardraderna har
--    retention_months NULL och klassas no_decided_retention_period (fail closed).
--  * (d) behålls alltid (avtalsbevis; räkenskapsinformation enligt BFL 7 kap. 2 §
--    t.o.m. utgången av sjunde året efter utgången av det kalenderår då
--    räkenskapsåret avslutades). Detta jobb gallrar aldrig (d).
--  * GDPR-minimering/radering tillämpas tillsammans med undantag (rättslig
--    förpliktelse, rättsliga anspråk): legal_hold och aktiv behandlingsbegränsning
--    blockerar (b)/(c). En berättigad raderingsbegäran hanteras i
--    customer_erasure_cases och väntar inte på detta jobb.
-- Endast klassning, stängning/återöppning av åtkomst och dry-run-rapport. Ingen
-- schemaläggning och ingen radering finns här. Skrivare till audit_logs kvalificeras
-- i audit19 i 20261206100100.
BEGIN;

CREATE TABLE public.portal_application_retention_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid,
  category text NOT NULL CHECK (category IN ('login_history', 'abandoned_draft', 'submitted_or_signed')),
  retention_months integer CHECK (retention_months IS NULL OR retention_months BETWEEN 1 AND 600),
  basis text NOT NULL CHECK (basis IN ('event_time', 'last_activity', 'always_retained')),
  source text NOT NULL CHECK (length(btrim(source)) BETWEEN 3 AND 500),
  decided_by uuid,
  decided_at timestamptz NOT NULL DEFAULT now(),
  -- (d) är aldrig konfigurerbar och har aldrig en gallringsperiod.
  CONSTRAINT portal_application_retention_policies_signed_always_retained
    CHECK ((category = 'submitted_or_signed') = (basis = 'always_retained')
           AND (category <> 'submitted_or_signed' OR (retention_months IS NULL AND company_id IS NULL))),
  CONSTRAINT portal_application_retention_policies_default_shape CHECK (company_id IS NOT NULL OR decided_by IS NULL)
);
CREATE UNIQUE INDEX portal_application_retention_policies_scope_key ON public.portal_application_retention_policies
  (coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid), category);
ALTER TABLE public.portal_application_retention_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_application_retention_policies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.portal_application_retention_policies TO service_role;

INSERT INTO public.portal_application_retention_policies (company_id, category, retention_months, basis, source) VALUES
  (NULL, 'login_history', NULL, 'event_time', 'owner decision 2026-12-04 step 3: configurable, no period decided'),
  (NULL, 'abandoned_draft', NULL, 'last_activity', 'owner decision 2026-12-04 step 3: configurable, no period decided'),
  (NULL, 'submitted_or_signed', NULL, 'always_retained', 'owner decision 2026-12-04 step 3: contract evidence / BFL 7:2, never purged by this job');

-- Reversibel stängning: tidigare tillstånd per post sparas.
CREATE TABLE public.customer_portal_access_closures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  run_id uuid NOT NULL,
  source_table text NOT NULL CHECK (source_table IN ('customer_portal_accounts', 'customer_portal_identities')),
  source_id uuid NOT NULL,
  previous_status text,
  previous_is_active boolean,
  reason_codes text[] NOT NULL,
  closed_by uuid NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  reopened_by uuid,
  reopened_at timestamptz,
  CONSTRAINT customer_portal_access_closures_reopen_shape CHECK ((reopened_at IS NULL) = (reopened_by IS NULL))
);
CREATE UNIQUE INDEX customer_portal_access_closures_open_key ON public.customer_portal_access_closures (source_table, source_id)
  WHERE reopened_at IS NULL;
ALTER TABLE public.customer_portal_access_closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_portal_access_closures FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_portal_access_closures TO service_role;

-- Gällande period för (b)/(c): bolagets egen rad före standard. NULL = ingen beslutad period.
CREATE FUNCTION public.gridex_portal_application_retention_months_v1(p_company_id uuid, p_category text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT CASE WHEN p_category = 'submitted_or_signed' THEN NULL ELSE coalesce(
    (SELECT p.retention_months FROM public.portal_application_retention_policies p WHERE p.company_id = p_company_id AND p.category = p_category),
    (SELECT p.retention_months FROM public.portal_application_retention_policies p WHERE p.company_id IS NULL AND p.category = p_category)) END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_application_retention_months_v1(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Relationsläge per kund. ceased = true endast när relationen bevisligen upphört
-- (positiv slutsignal) och inget pågår (avtal, leveransperiod, ansökan, öppen
-- faktura, öppet ärende). Sammanslagen kund hanteras av sammanslagningsflödet.
CREATE FUNCTION public.gridex_portal_relationship_state_v1(p_company_id uuid)
RETURNS TABLE (customer_id uuid, ceased boolean, reason_codes text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  WITH s AS (
    SELECT c.id,
      c.merged_into_customer_id IS NOT NULL AS merged,
      (c.status IN ('inactive', 'moved', 'terminated', 'archived') OR c.lifecycle_closed_at IS NOT NULL
        OR c.ended_at IS NOT NULL OR (c.moved_out_at IS NOT NULL AND c.moved_out_at <= current_date)) AS customer_ended,
      EXISTS (SELECT FROM public.customer_contracts k WHERE k.company_id = p_company_id AND k.customer_id = c.id
              AND k.status IN ('draft', 'pending_signature', 'signature_failed', 'signed', 'active')
              AND (k.ended_at IS NULL OR k.ended_at > now()) AND (k.ends_at IS NULL OR k.ends_at > now())) AS contract_open,
      EXISTS (SELECT FROM public.customer_contracts k WHERE k.company_id = p_company_id AND k.customer_id = c.id
              AND (k.status IN ('terminated', 'cancelled', 'expired') OR k.ended_at <= now() OR k.ends_at <= now())) AS contract_ended,
      EXISTS (SELECT FROM public.customer_supply_periods p WHERE p.company_id = p_company_id AND p.customer_id = c.id
              AND p.status IS DISTINCT FROM 'ended' AND p.status IS DISTINCT FROM 'cancelled'
              AND (coalesce(p.actual_end_date, p.end_date) IS NULL OR coalesce(p.actual_end_date, p.end_date) >= current_date)) AS supply_open,
      EXISTS (SELECT FROM public.customer_supply_periods p WHERE p.company_id = p_company_id AND p.customer_id = c.id
              AND (p.status = 'ended' OR coalesce(p.actual_end_date, p.end_date) < current_date)) AS supply_ended,
      EXISTS (SELECT FROM public.website_customer_applications w WHERE w.company_id = p_company_id AND w.customer_id = c.id
              AND w.status NOT IN ('completed', 'active', 'rejected', 'failed', 'cancelled', 'switch_rejected', 'grid_owner_rejected_request'))
      OR EXISTS (SELECT FROM public.customer_onboarding_applications o WHERE o.company_id = p_company_id AND o.customer_id = c.id
              AND o.status NOT IN ('committed', 'completed', 'rejected', 'failed', 'cancelled')) AS application_open,
      EXISTS (SELECT FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.customer_id = c.id
              AND i.status IN ('draft', 'issued', 'sent', 'overdue', 'failed')) AS invoice_open,
      EXISTS (SELECT FROM public.customer_cases x WHERE x.company_id = p_company_id AND x.customer_id = c.id
              AND x.status NOT IN ('resolved', 'cancelled', 'closed')) AS case_open
    FROM public.customers c WHERE c.company_id = p_company_id
  )
  SELECT s.id,
    NOT (s.merged OR s.contract_open OR s.supply_open OR s.application_open OR s.invoice_open OR s.case_open)
      AND (s.customer_ended OR s.contract_ended OR s.supply_ended),
    ARRAY_REMOVE(ARRAY[
      CASE WHEN s.merged THEN 'customer_merged_handled_by_merge_flow' END,
      CASE WHEN s.contract_open THEN 'contract_open' END,
      CASE WHEN s.supply_open THEN 'supply_period_open' END,
      CASE WHEN s.application_open THEN 'application_in_progress' END,
      CASE WHEN s.invoice_open THEN 'invoice_open' END,
      CASE WHEN s.case_open THEN 'case_open' END,
      CASE WHEN NOT (s.customer_ended OR s.contract_ended OR s.supply_ended) THEN 'no_relationship_end_signal' END
    ]::text[], NULL)
  FROM s
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_relationship_state_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 1. Klassning per post. decision: retain (a/d, aldrig gallras här), eligible eller
--    blocked (b/c; eligible betyder endast "skulle kunna gallras" i en framtida,
--    separat beslutad körning). reason_codes[1] är huvudorsak.
CREATE FUNCTION public.gridex_portal_application_retention_classify_v1(p_company_id uuid)
RETURNS TABLE (source_table text, record_id uuid, customer_id uuid, category text, decision text, reason_codes text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  WITH pol AS (
    SELECT public.gridex_portal_application_retention_months_v1(p_company_id, 'login_history') AS login_months,
           public.gridex_portal_application_retention_months_v1(p_company_id, 'abandoned_draft') AS draft_months
  ), cust AS (
    SELECT c.id, c.legal_hold,
      EXISTS (SELECT FROM public.customer_processing_restrictions r
              WHERE r.company_id = c.company_id AND r.customer_id = c.id AND r.status IN ('active', 'lift_decided')) AS restricted
    FROM public.customers c WHERE c.company_id = p_company_id
  ), rel AS (
    SELECT * FROM public.gridex_portal_relationship_state_v1(p_company_id)
  ), signed_contract AS (
    SELECT k.id FROM public.customer_contracts k WHERE k.company_id = p_company_id
      AND (k.signed_at IS NOT NULL OR k.status IN ('signed', 'active', 'terminated', 'expired') OR k.locked_at IS NOT NULL)
  ), acc AS (
    SELECT 'customer_portal_accounts'::text AS source_table, a.id, a.customer_id, 'account_access'::text AS category, 'retain'::text AS decision,
      ARRAY['account_access_record',
        CASE WHEN a.is_active IS FALSE OR a.status IN ('closed', 'disabled', 'revoked', 'inactive') THEN 'access_closed'
             WHEN rel.ceased THEN 'access_ceased_closable' ELSE 'access_open' END] AS reasons
    FROM public.customer_portal_accounts a LEFT JOIN rel ON rel.customer_id = a.customer_id WHERE a.company_id = p_company_id
    UNION ALL
    SELECT 'customer_portal_identities', i.id, i.customer_id, 'account_access', 'retain',
      ARRAY['account_access_record',
        CASE WHEN i.status IN ('disabled', 'rejected') THEN 'access_closed'
             WHEN rel.ceased THEN 'access_ceased_closable' ELSE 'access_open' END]
    FROM public.customer_portal_identities i LEFT JOIN rel ON rel.customer_id = i.customer_id WHERE i.company_id = p_company_id
  ), hist_src AS (
    SELECT 'customer_portal_api_access_logs'::text AS source_table, l.id, l.customer_id, l.created_at AS at, 'portal_access_log'::text AS kind
    FROM public.customer_portal_api_access_logs l WHERE l.company_id = p_company_id
    UNION ALL
    SELECT 'customer_portal_events', e.id, e.customer_id, e.created_at, 'portal_event'
    FROM public.customer_portal_events e WHERE e.company_id = p_company_id
    UNION ALL
    SELECT 'customer_portal_claims', cl.id, cl.customer_id, coalesce(cl.claimed_at, cl.updated_at, cl.created_at), 'identity_claim_attempt'
    FROM public.customer_portal_claims cl WHERE cl.company_id = p_company_id
  ), hist AS (
    SELECT h.source_table, h.id, h.customer_id, 'login_history'::text AS category, ARRAY_REMOVE(ARRAY[
      CASE WHEN pol.login_months IS NULL THEN 'no_decided_retention_period' END,
      CASE WHEN cu.legal_hold THEN 'legal_hold' END,
      CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
      CASE WHEN pol.login_months IS NOT NULL AND h.at + make_interval(months => pol.login_months) > now() THEN 'within_retention_period' END
    ]::text[], NULL) AS reasons
    FROM hist_src h LEFT JOIN cust cu ON cu.id = h.customer_id CROSS JOIN pol
  ), app_src AS (
    SELECT 'website_customer_applications'::text AS source_table, w.id, w.customer_id, w.contract_id, w.status,
      greatest(w.updated_at, w.created_at) AS last_activity,
      w.status IN ('rejected', 'failed', 'cancelled', 'switch_rejected', 'grid_owner_rejected_request') AS terminal_without_start,
      w.status IN ('completed', 'active', 'switch_confirmed', 'switch_requested', 'ready_for_switch', 'contract_created',
                   'confirmation_sent', 'cooling_off_sent') AS progressed
    FROM public.website_customer_applications w WHERE w.company_id = p_company_id
    UNION ALL
    SELECT 'customer_onboarding_applications', o.id, o.customer_id, o.contract_id, o.status, greatest(o.updated_at, o.created_at),
      o.status IN ('rejected', 'failed', 'cancelled'), o.status IN ('committed', 'completed')
    FROM public.customer_onboarding_applications o WHERE o.company_id = p_company_id
  ), app AS (
    SELECT a.source_table, a.id, a.customer_id,
      CASE WHEN a.contract_id IN (SELECT id FROM signed_contract) THEN 'submitted_or_signed'
           WHEN EXISTS (SELECT FROM public.customer_onboarding_legal_snapshots s WHERE s.company_id = p_company_id
                        AND s.customer_id = a.customer_id AND s.contract_id IS NOT DISTINCT FROM a.contract_id AND a.contract_id IS NOT NULL)
             THEN 'submitted_or_signed'
           ELSE 'abandoned_draft' END AS category,
      a.terminal_without_start, a.progressed, a.last_activity
    FROM app_src a
  ), app_cls AS (
    SELECT a.source_table, a.id, a.customer_id, a.category,
      CASE WHEN a.category = 'submitted_or_signed' THEN ARRAY['linked_signed_contract_evidence']
      ELSE ARRAY_REMOVE(ARRAY[
        CASE WHEN pol.draft_months IS NULL THEN 'no_decided_retention_period' END,
        CASE WHEN NOT a.terminal_without_start THEN
          CASE WHEN a.progressed THEN 'application_progressed_without_signed_contract' ELSE 'application_in_progress' END END,
        CASE WHEN cu.legal_hold THEN 'legal_hold' END,
        CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
        CASE WHEN pol.draft_months IS NOT NULL AND a.last_activity + make_interval(months => pol.draft_months) > now() THEN 'within_retention_period' END
      ]::text[], NULL) END AS reasons
    FROM app a LEFT JOIN cust cu ON cu.id = a.customer_id CROSS JOIN pol
  ), sig AS (
    SELECT 'customer_contract_signature_requests'::text AS source_table, r.id, r.customer_id,
      CASE WHEN r.used_at IS NOT NULL OR r.customer_contract_id IN (SELECT id FROM signed_contract) THEN 'submitted_or_signed' ELSE 'abandoned_draft' END AS category,
      CASE WHEN r.used_at IS NOT NULL THEN ARRAY['signature_completed']
           WHEN r.customer_contract_id IN (SELECT id FROM signed_contract) THEN ARRAY['linked_signed_contract_evidence']
      ELSE ARRAY_REMOVE(ARRAY[
        CASE WHEN pol.draft_months IS NULL THEN 'no_decided_retention_period' END,
        CASE WHEN r.revoked_at IS NULL AND r.expires_at > now() THEN 'signature_request_open' END,
        CASE WHEN cu.legal_hold THEN 'legal_hold' END,
        CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
        CASE WHEN pol.draft_months IS NOT NULL AND greatest(coalesce(r.revoked_at, r.expires_at), r.expires_at) + make_interval(months => pol.draft_months) > now()
             THEN 'within_retention_period' END
      ]::text[], NULL) END AS reasons
    FROM public.customer_contract_signature_requests r LEFT JOIN cust cu ON cu.id = r.customer_id CROSS JOIN pol
    WHERE r.company_id = p_company_id
  ), docs AS (
    SELECT 'customer_onboarding_legal_snapshots'::text AS source_table, s.id, s.customer_id, 'submitted_or_signed'::text AS category,
      ARRAY['signed_legal_snapshot'] AS reasons
    FROM public.customer_onboarding_legal_snapshots s WHERE s.company_id = p_company_id
    UNION ALL
    SELECT 'customer_contract_documents', d.id, k.customer_id, 'submitted_or_signed',
      ARRAY['contract_document_file',
        CASE WHEN EXISTS (SELECT FROM storage.objects o WHERE o.bucket_id = d.storage_bucket AND o.name = d.storage_path)
             THEN 'storage_object_present' ELSE 'storage_object_missing' END]
    FROM public.customer_contract_documents d LEFT JOIN public.customer_contracts k ON k.id = d.customer_contract_id AND k.company_id = d.company_id
    WHERE d.company_id = p_company_id
  )
  SELECT source_table, id, customer_id, category, decision, reasons FROM acc
  UNION ALL SELECT source_table, id, customer_id, category,
    CASE WHEN cardinality(reasons) = 0 THEN 'eligible' ELSE 'blocked' END, reasons FROM hist
  UNION ALL SELECT source_table, id, customer_id, category,
    CASE WHEN category = 'submitted_or_signed' THEN 'retain' WHEN cardinality(reasons) = 0 THEN 'eligible' ELSE 'blocked' END, reasons FROM app_cls
  UNION ALL SELECT source_table, id, customer_id, category,
    CASE WHEN category = 'submitted_or_signed' THEN 'retain' WHEN cardinality(reasons) = 0 THEN 'eligible' ELSE 'blocked' END, reasons FROM sig
  UNION ALL SELECT source_table, id, customer_id, category, 'retain', reasons FROM docs
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_application_retention_classify_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 4. Dry-run-rapport: endast aggregat och orsakskoder. Ändrar ingenting och skriver ingen audit-rad.
CREATE FUNCTION public.gridex_portal_application_retention_dry_run_v1(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE summary jsonb; policies jsonb;
BEGIN
  IF p_company_id IS NULL OR NOT EXISTS (SELECT FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'portal_retention_company_not_found' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('category', x.category, 'source_table', x.source_table, 'decision', x.decision,
           'reason_code', x.reason_code, 'records', x.n) ORDER BY x.category, x.source_table, x.decision, x.reason_code), '[]'::jsonb)
  INTO summary FROM (
    SELECT c.category, c.source_table, c.decision,
      CASE WHEN c.decision = 'retain' THEN array_to_string(c.reason_codes, '+') ELSE coalesce(c.reason_codes[1], 'eligible') END AS reason_code,
      count(*) AS n
    FROM public.gridex_portal_application_retention_classify_v1(p_company_id) c GROUP BY 1, 2, 3, 4) x;
  SELECT jsonb_object_agg(c.category, public.gridex_portal_application_retention_months_v1(p_company_id, c.category))
  INTO policies FROM unnest(ARRAY['login_history', 'abandoned_draft', 'submitted_or_signed']) c(category);
  RETURN jsonb_build_object('mode', 'dry_run', 'company_id', p_company_id, 'retention_months', policies,
    'deletion_performed', false, 'summary', summary);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_application_retention_dry_run_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_portal_application_retention_dry_run_v1(uuid) TO service_role;

-- 3. Bolagsspecifik period för (b)/(c). (d) kan inte sättas. Auditerad.
CREATE FUNCTION public.gridex_set_portal_application_retention_policy_v1(
  p_company_id uuid, p_actor_user_id uuid, p_category text, p_retention_months integer, p_source text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE previous integer; had_row boolean;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'portal_retention_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  IF p_category IS NULL OR p_category NOT IN ('login_history', 'abandoned_draft') THEN
    RAISE EXCEPTION 'portal_retention_category_not_configurable' USING ERRCODE = '22023';
  END IF;
  IF p_retention_months IS NULL OR p_retention_months NOT BETWEEN 1 AND 600
     OR p_source IS NULL OR length(btrim(p_source)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'portal_retention_invalid_policy' USING ERRCODE = '22023';
  END IF;
  SELECT true, retention_months INTO had_row, previous FROM public.portal_application_retention_policies
  WHERE company_id = p_company_id AND category = p_category FOR UPDATE;
  IF had_row IS NULL THEN
    INSERT INTO public.portal_application_retention_policies (company_id, category, retention_months, basis, source, decided_by)
    VALUES (p_company_id, p_category, p_retention_months, CASE WHEN p_category = 'login_history' THEN 'event_time' ELSE 'last_activity' END,
      p_source, p_actor_user_id);
  ELSE
    UPDATE public.portal_application_retention_policies SET retention_months = p_retention_months, source = p_source,
      decided_by = p_actor_user_id, decided_at = now()
    WHERE company_id = p_company_id AND category = p_category;
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'portal_application_retention_policy', p_company_id::text, 'portal_retention.policy_set',
    jsonb_build_object('category', p_category, 'retention_months', p_retention_months, 'previous_retention_months', previous, 'source', p_source));
  RETURN jsonb_build_object('category', p_category, 'retention_months', p_retention_months);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_set_portal_application_retention_policy_v1(uuid, uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_set_portal_application_retention_policy_v1(uuid, uuid, text, integer, text) TO service_role;

-- 2. Stäng upphörd åtkomst per bolag (reversibelt, ingen radering). p_dry_run = true
--    returnerar kandidaterna utan att ändra något.
CREATE FUNCTION public.gridex_close_ceased_portal_access_v1(p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE run_id uuid := gen_random_uuid(); accounts integer := 0; identities integer := 0; candidates jsonb;
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL THEN
    RAISE EXCEPTION 'portal_retention_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'portal_retention_company_not_found' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('customer_id', r.customer_id, 'ceased', r.ceased, 'reason_codes', to_jsonb(r.reason_codes))
           ORDER BY r.customer_id), '[]'::jsonb)
  INTO candidates FROM public.gridex_portal_relationship_state_v1(p_company_id) r
  WHERE EXISTS (SELECT FROM public.customer_portal_accounts a WHERE a.company_id = p_company_id AND a.customer_id = r.customer_id
                AND a.is_active AND a.status IS DISTINCT FROM 'closed')
     OR EXISTS (SELECT FROM public.customer_portal_identities i WHERE i.company_id = p_company_id AND i.customer_id = r.customer_id
                AND i.status IN ('active', 'pending_review'));
  IF p_dry_run THEN
    RETURN jsonb_build_object('mode', 'dry_run', 'company_id', p_company_id, 'customers', candidates);
  END IF;

  IF p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'portal_retention_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('portal_access_closure:' || p_company_id::text, 0));

  CREATE TEMPORARY TABLE IF NOT EXISTS gridex_portal_ceased_customers (customer_id uuid PRIMARY KEY, reason_codes text[]) ON COMMIT DROP;
  TRUNCATE pg_temp.gridex_portal_ceased_customers;
  INSERT INTO pg_temp.gridex_portal_ceased_customers
  SELECT r.customer_id, ARRAY['relationship_ceased'] FROM public.gridex_portal_relationship_state_v1(p_company_id) r WHERE r.ceased;

  WITH target AS (
    SELECT a.id, a.customer_id, a.status, a.is_active FROM public.customer_portal_accounts a
    JOIN pg_temp.gridex_portal_ceased_customers c ON c.customer_id = a.customer_id
    WHERE a.company_id = p_company_id AND a.is_active AND a.status IS DISTINCT FROM 'closed' FOR UPDATE OF a
  ), logged AS (
    INSERT INTO public.customer_portal_access_closures (company_id, customer_id, run_id, source_table, source_id, previous_status,
      previous_is_active, reason_codes, closed_by)
    SELECT p_company_id, t.customer_id, run_id, 'customer_portal_accounts', t.id, t.status, t.is_active, ARRAY['relationship_ceased'], p_actor_user_id
    FROM target t RETURNING source_id
  )
  UPDATE public.customer_portal_accounts a SET is_active = false, status = 'closed', updated_at = now()
  FROM logged l WHERE a.id = l.source_id AND a.company_id = p_company_id;
  GET DIAGNOSTICS accounts = ROW_COUNT;

  WITH target AS (
    SELECT i.id, i.customer_id, i.status FROM public.customer_portal_identities i
    JOIN pg_temp.gridex_portal_ceased_customers c ON c.customer_id = i.customer_id
    WHERE i.company_id = p_company_id AND i.status IN ('active', 'pending_review') FOR UPDATE OF i
  ), logged AS (
    INSERT INTO public.customer_portal_access_closures (company_id, customer_id, run_id, source_table, source_id, previous_status,
      previous_is_active, reason_codes, closed_by)
    SELECT p_company_id, t.customer_id, run_id, 'customer_portal_identities', t.id, t.status, NULL, ARRAY['relationship_ceased'], p_actor_user_id
    FROM target t RETURNING source_id
  )
  UPDATE public.customer_portal_identities i SET status = 'disabled', updated_at = now()
  FROM logged l WHERE i.id = l.source_id AND i.company_id = p_company_id;
  GET DIAGNOSTICS identities = ROW_COUNT;

  IF accounts + identities > 0 THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
    VALUES (p_company_id, p_actor_user_id, 'customer_portal_access_closure_run', run_id::text, 'portal_access.ceased_closed',
      jsonb_build_object('accounts_closed', accounts, 'identities_disabled', identities,
        'customers', (SELECT count(*) FROM pg_temp.gridex_portal_ceased_customers),
        'customer_ids_sha256', encode(sha256(convert_to((SELECT string_agg(customer_id::text, ',' ORDER BY customer_id)
          FROM pg_temp.gridex_portal_ceased_customers), 'UTF8')), 'hex'), 'reversible', true));
  END IF;
  RETURN jsonb_build_object('mode', 'execute', 'company_id', p_company_id, 'run_id', run_id,
    'accounts_closed', accounts, 'identities_disabled', identities);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_close_ceased_portal_access_v1(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_close_ceased_portal_access_v1(uuid, uuid, boolean) TO service_role;

-- Återöppning av en stängning: återställer tidigare tillstånd om posten fortfarande
-- står i det tillstånd stängningen satte. Auditerad.
CREATE FUNCTION public.gridex_reopen_portal_access_v1(p_company_id uuid, p_actor_user_id uuid, p_closure_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE c public.customer_portal_access_closures; n integer := 0;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'portal_retention_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'portal_retention_reopen_reason_required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.customer_portal_access_closures
  WHERE id = p_closure_id AND company_id = p_company_id AND reopened_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal_retention_closure_not_found' USING ERRCODE = '42501'; END IF;
  IF c.source_table = 'customer_portal_accounts' THEN
    UPDATE public.customer_portal_accounts SET is_active = c.previous_is_active, status = c.previous_status, updated_at = now()
    WHERE id = c.source_id AND company_id = p_company_id AND is_active = false AND status = 'closed';
  ELSE
    UPDATE public.customer_portal_identities SET status = c.previous_status, updated_at = now()
    WHERE id = c.source_id AND company_id = p_company_id AND status = 'disabled';
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'portal_retention_access_changed_since_closure' USING ERRCODE = '40001'; END IF;
  UPDATE public.customer_portal_access_closures SET reopened_at = now(), reopened_by = p_actor_user_id WHERE id = c.id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, c.source_table, c.source_id::text, 'portal_access.reopened',
    jsonb_build_object('closure_id', c.id, 'run_id', c.run_id, 'restored_status', c.previous_status, 'reason', p_reason));
  RETURN jsonb_build_object('closure_id', c.id, 'source_table', c.source_table, 'restored_status', c.previous_status);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_reopen_portal_access_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_reopen_portal_access_v1(uuid, uuid, uuid, text) TO service_role;

COMMIT;
