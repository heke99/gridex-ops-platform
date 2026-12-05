-- Lagringsmodell för portalinloggningar och webb-/onboardingansökningar.
-- Ägarbeslut "steg 3" (2026-12-04) och perioder/regler (2026-12-05): ingen generell
-- radering. Varje post klassas i
--  (a) account_access        konto och behörighet/åtkomst (portalkonto, portalidentitet)
--  (b) login_history         inloggnings-/åtkomsthistorik (API-åtkomstlogg, portalhändelser,
--                            identitetsanspråk). 12 månader från inloggningstidpunkten.
--  (c) abandoned_draft       påbörjade/avbrutna ansökningar utan ingånget avtal och
--                            oanvända signeringslänkar. 2 månader från senaste aktivitet.
--                            Ersättningsregel: när en annan länk/ansökan för samma
--                            ansökan/avtal/kund SIGNERATS blir äldre osignerade länkar/
--                            utkast för samma subjekt gallringsbara direkt
--                            (superseded_by_signed) och osignerade länkar för avtalet
--                            ogiltigförklaras (revoked_at) vid signeringens commit.
--  (d) submitted_or_signed   inskickade/signerade handlingar: juridiska ögonblicksbilder,
--                            ansökningar kopplade till ingånget avtal, använda
--                            signeringslänkar och avtalsdokument (filer). Behålls alltid
--                            (avtalsbevis; räkenskapsinformation enligt BFL 7 kap. 2 §
--                            t.o.m. utgången av sjunde året efter utgången av det
--                            kalenderår då räkenskapsåret avslutades). Gallras aldrig här.
-- Perioderna är standardrader; bolag kan endast sätta LÄNGRE perioder (auditerad setter).
-- GDPR-minimering/radering tillämpas tillsammans med undantag (rättslig förpliktelse,
-- rättsliga anspråk): legal_hold och aktiv behandlingsbegränsning blockerar (b)/(c).
-- En berättigad raderingsbegäran hanteras i customer_erasure_cases.
--
-- Stängning av upphörd åtkomst (a), per bolag, reversibel (ingen radering):
--  * relationen har upphört (positiv slutsignal, inget pågående avtal/leverans/ansökan/
--    öppen faktura/öppet ärende, ej sammanslagen kund), och
--  * 90 dagars karens har löpt från slutfakturan (senaste fakturan; saknas faktura,
--    från relationens slut), och
--  * ett aviseringsmejl (mall portal.access_closure_notice, tenant_email_outbox) har
--    registrerats för just denna karensgrund och bekräftats SKICKAT (status sent), och
--  * 14 dagar har gått sedan aviseringen skickades. Utan registrerad skickad avisering
--    stängs ingenting. Manuellt återöppnad åtkomst stängs inte automatiskt igen för
--    samma karensgrund.
--
-- Gallring (b)/(c): gridex_purge_portal_application_records_v1 raderar endast poster
-- som klassats eligible i tabeller utan inbyggd skyddsklass. Tabeller som skyddas av
-- gridex_ediel_retention.record_target_guard_v1 (portal_access_log_history,
-- portal_event_history, contract_signature_request_personal) får aldrig DELETE; de
-- rapporteras native_class_retention_required och lämnas till det befintliga
-- native-flödet. Referensblockerade poster rapporteras delete_blocked_by_reference.
-- Skrivare till audit_logs kvalificeras i audit19 i 20261206100100.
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
  (NULL, 'login_history', 12, 'event_time', 'owner decision 2026-12-05'),
  (NULL, 'abandoned_draft', 2, 'last_activity', 'owner decision 2026-12-05'),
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
  notice_id uuid NOT NULL,
  closed_by uuid NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  reopened_by uuid,
  reopened_at timestamptz,
  CONSTRAINT customer_portal_access_closures_reopen_shape CHECK ((reopened_at IS NULL) = (reopened_by IS NULL))
);
CREATE UNIQUE INDEX customer_portal_access_closures_open_key ON public.customer_portal_access_closures (company_id, source_table, source_id)
  WHERE reopened_at IS NULL;
ALTER TABLE public.customer_portal_access_closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_portal_access_closures FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_portal_access_closures TO service_role;

-- Avisering före stängning. Bunden till karensgrunden (grace_anchor_at): om relationen
-- återupptas och upphör igen krävs en ny avisering.
CREATE TABLE public.customer_portal_access_closure_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  grace_anchor_at timestamptz NOT NULL,
  communication_log_id uuid NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, customer_id, grace_anchor_at)
);
ALTER TABLE public.customer_portal_access_closure_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_portal_access_closure_notices FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_portal_access_closure_notices TO service_role;

-- Tenant-isolation F-6: varje public-tabell klassas.
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('portal_application_retention_policies', 'mixed', 'Holds platform default portal/application retention policies and per-company longer overrides.', 'NULL = the platform default retention policy for the category.', 'migration:portal_application_retention'),
  ('customer_portal_access_closures', 'tenant', 'Per-company reversible closure of ceased customer portal access.', NULL, 'migration:portal_application_retention'),
  ('customer_portal_access_closure_notices', 'tenant', 'Per-company notice sent to a customer before ceased portal access is closed.', NULL, 'migration:portal_application_retention')
ON CONFLICT (table_name) DO NOTHING;

-- Gällande period för (b)/(c): längsta av standard och bolagets egen rad.
CREATE FUNCTION public.gridex_portal_application_retention_months_v1(p_company_id uuid, p_category text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT CASE WHEN p_category = 'submitted_or_signed' THEN NULL ELSE (
    SELECT max(p.retention_months) FROM public.portal_application_retention_policies p
    WHERE p.category = p_category AND (p.company_id IS NULL OR p.company_id = p_company_id)) END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_application_retention_months_v1(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Relationsläge per kund. ceased = true endast när relationen bevisligen upphört
-- (positiv slutsignal) och inget pågår. grace_anchor_at = slutfakturan (senaste
-- icke-makulerade fakturan) eller, utan faktura, relationens senaste slutdatum.
CREATE FUNCTION public.gridex_portal_relationship_state_v1(p_company_id uuid)
RETURNS TABLE (customer_id uuid, ceased boolean, reason_codes text[], grace_anchor_at timestamptz)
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
              AND x.status NOT IN ('resolved', 'cancelled', 'closed')) AS case_open,
      (SELECT max(coalesce(i.issued_at, i.created_at)) FROM public.customer_invoices i
       WHERE i.company_id = p_company_id AND i.customer_id = c.id AND i.status <> 'cancelled') AS final_invoice_at,
      greatest(c.ended_at, c.lifecycle_closed_at, c.moved_out_at::timestamptz,
        (SELECT max(e.at) FROM public.customer_contracts k CROSS JOIN LATERAL (VALUES (k.ended_at), (k.ends_at)) e(at)
         WHERE k.company_id = p_company_id AND k.customer_id = c.id AND e.at <= now()),
        (SELECT max(coalesce(p.actual_end_date, p.end_date))::timestamptz FROM public.customer_supply_periods p
         WHERE p.company_id = p_company_id AND p.customer_id = c.id AND coalesce(p.actual_end_date, p.end_date) <= current_date)) AS relationship_end_at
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
    ]::text[], NULL),
    coalesce(s.final_invoice_at, s.relationship_end_at)
  FROM s
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_relationship_state_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Stängningsläge per kund med öppen åtkomst. Konstanter: 90 dagars karens efter
-- slutfaktura, 14 dagar från skickad avisering till stängning.
-- stage: not_ceased | grace_period | manually_reopened | notice_due | notice_pending_delivery
--        | notice_period | closable
CREATE FUNCTION public.gridex_portal_access_closure_status_v1(p_company_id uuid)
RETURNS TABLE (customer_id uuid, stage text, reason_codes text[], grace_anchor_at timestamptz, grace_ends_at timestamptz,
  notice_id uuid, notice_sent_at timestamptz, closes_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  WITH rel AS (
    SELECT r.* FROM public.gridex_portal_relationship_state_v1(p_company_id) r
    WHERE EXISTS (SELECT FROM public.customer_portal_accounts a WHERE a.company_id = p_company_id AND a.customer_id = r.customer_id
                  AND a.is_active AND a.status IS DISTINCT FROM 'closed')
       OR EXISTS (SELECT FROM public.customer_portal_identities i WHERE i.company_id = p_company_id AND i.customer_id = r.customer_id
                  AND i.status IN ('active', 'pending_review'))
  ), x AS (
    SELECT r.customer_id, r.ceased, r.reason_codes, r.grace_anchor_at,
      r.grace_anchor_at + interval '90 days' AS grace_ends_at,
      n.id AS notice_id,
      (SELECT min(o.sent_at) FROM public.tenant_email_outbox o
       WHERE o.company_id = p_company_id AND o.customer_id = r.customer_id AND o.communication_log_id = n.communication_log_id
         AND o.email_type = 'portal.access_closure_notice' AND o.status = 'sent' AND o.sent_at IS NOT NULL) AS notice_sent_at,
      EXISTS (SELECT FROM public.customer_portal_access_closures c JOIN public.customer_portal_access_closure_notices cn ON cn.id = c.notice_id
              WHERE c.company_id = p_company_id AND c.customer_id = r.customer_id AND c.reopened_at IS NOT NULL
                AND cn.grace_anchor_at = r.grace_anchor_at) AS reopened
    FROM rel r
    LEFT JOIN public.customer_portal_access_closure_notices n
      ON n.company_id = p_company_id AND n.customer_id = r.customer_id AND n.grace_anchor_at = r.grace_anchor_at
  )
  SELECT x.customer_id,
    CASE WHEN NOT x.ceased THEN 'not_ceased'
         WHEN x.grace_anchor_at IS NULL THEN 'not_ceased'
         WHEN x.grace_ends_at > now() THEN 'grace_period'
         WHEN x.reopened THEN 'manually_reopened'
         WHEN x.notice_id IS NULL THEN 'notice_due'
         WHEN x.notice_sent_at IS NULL THEN 'notice_pending_delivery'
         WHEN x.notice_sent_at + interval '14 days' > now() THEN 'notice_period'
         ELSE 'closable' END,
    CASE WHEN x.ceased AND x.grace_anchor_at IS NULL THEN ARRAY['grace_anchor_unresolved'] ELSE x.reason_codes END,
    x.grace_anchor_at, x.grace_ends_at, x.notice_id, x.notice_sent_at, x.notice_sent_at + interval '14 days'
  FROM x
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_access_closure_status_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_portal_access_closure_status_v1(uuid) TO service_role;

-- 1. Klassning per post. decision: retain (a/d, gallras aldrig här), eligible eller
--    blocked (b/c). reason_codes[1] är huvudorsak. superseded_by_signed gör en
--    (c)-post gallringsbar direkt (perioden ersätts), men bara för rena, aldrig inskickade
--    utkast med exakt samma subjekt (samma avtal, eller samma anläggning OCH mätpunkt med
--    båda sidor ifyllda) och bara mot ett avtal med faktiskt signed_at. Webbansökningar är
--    alltid inskickade och ersätts aldrig. legal_hold och behandlingsbegränsning blockerar.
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
    SELECT r.customer_id, r.ceased FROM public.gridex_portal_relationship_state_v1(p_company_id) r
  ), signed_contract AS (
    SELECT k.id, k.customer_id, coalesce(k.customer_site_id, k.site_id) AS site_id, k.metering_point_id,
      k.signed_at
    FROM public.customer_contracts k WHERE k.company_id = p_company_id
      AND k.signed_at IS NOT NULL
  ), bound_contract AS (
    -- Försiktighet: ett avtal som är signerat, aktivt, avslutat eller låst räknas som
    -- bindande underlag för kopplade ansökningar även om signed_at saknas.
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
    SELECT 'customer_portal_api_access_logs'::text AS source_table, l.id, l.customer_id, l.created_at AS at
    FROM public.customer_portal_api_access_logs l WHERE l.company_id = p_company_id
    UNION ALL
    SELECT 'customer_portal_events', e.id, e.customer_id, e.created_at
    FROM public.customer_portal_events e WHERE e.company_id = p_company_id
    UNION ALL
    SELECT 'customer_portal_claims', cl.id, cl.customer_id, coalesce(cl.claimed_at, cl.created_at)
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
    SELECT 'website_customer_applications'::text AS source_table, w.id, w.customer_id, w.contract_id, false AS pure_draft,
      coalesce(w.customer_site_id, NULL::uuid) AS site_id, w.metering_point_id,
      greatest(w.updated_at, w.created_at) AS last_activity,
      w.status IN ('rejected', 'failed', 'cancelled', 'switch_rejected', 'grid_owner_rejected_request') AS terminal_without_start,
      w.status IN ('completed', 'active', 'switch_confirmed', 'switch_requested', 'ready_for_switch', 'contract_created',
                   'confirmation_sent', 'cooling_off_sent') AS progressed
    FROM public.website_customer_applications w WHERE w.company_id = p_company_id
    UNION ALL
    SELECT 'customer_onboarding_applications', o.id, o.customer_id, o.contract_id,
      o.status IN ('draft', 'started', 'in_progress', 'abandoned'), o.customer_site_id, o.metering_point_id,
      greatest(o.updated_at, o.created_at), o.status IN ('rejected', 'failed', 'cancelled'), o.status IN ('committed', 'completed')
    FROM public.customer_onboarding_applications o WHERE o.company_id = p_company_id
  ), app AS (
    SELECT a.*,
      CASE WHEN a.contract_id IN (SELECT id FROM bound_contract) THEN 'submitted_or_signed'
           WHEN a.contract_id IS NOT NULL AND EXISTS (SELECT FROM public.customer_onboarding_legal_snapshots s WHERE s.company_id = p_company_id
                        AND s.customer_id = a.customer_id AND s.contract_id = a.contract_id)
             THEN 'submitted_or_signed'
           -- Endast rena onboarding-utkast är (c). Webbansökningar och övriga
           -- onboardingstatusar är inskickade och behålls under ordinarie bevarande.
           WHEN NOT a.pure_draft THEN 'submitted_or_signed'
           ELSE 'abandoned_draft' END AS category,
      -- Ersatt: ett rent utkast vars exakta subjekt (samma avtal, eller samma anläggning
      -- och mätpunkt med båda sidor ifyllda) har ett senare faktiskt signerat avtal.
      a.pure_draft AND NOT a.progressed AND EXISTS (SELECT FROM signed_contract k
        WHERE k.customer_id = a.customer_id AND k.signed_at IS NOT NULL AND k.signed_at > a.last_activity
          AND (k.id = a.contract_id
               OR (a.site_id IS NOT NULL AND a.metering_point_id IS NOT NULL
                   AND k.site_id = a.site_id AND k.metering_point_id = a.metering_point_id))) AS superseded
    FROM app_src a
  ), app_cls AS (
    SELECT a.source_table, a.id, a.customer_id, a.category,
      CASE WHEN a.category = 'submitted_or_signed' THEN
        CASE WHEN a.pure_draft OR a.contract_id IN (SELECT id FROM bound_contract)
               OR (a.contract_id IS NOT NULL AND EXISTS (SELECT FROM public.customer_onboarding_legal_snapshots s
                   WHERE s.company_id = p_company_id AND s.customer_id = a.customer_id AND s.contract_id = a.contract_id))
             THEN ARRAY['linked_signed_contract_evidence'] ELSE ARRAY['submitted_application'] END
      WHEN a.superseded THEN ARRAY_REMOVE(ARRAY[
        CASE WHEN cu.legal_hold THEN 'legal_hold' END,
        CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
        'superseded_by_signed']::text[], NULL)
      ELSE ARRAY_REMOVE(ARRAY[
        CASE WHEN pol.draft_months IS NULL THEN 'no_decided_retention_period' END,
        CASE WHEN cu.legal_hold THEN 'legal_hold' END,
        CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
        CASE WHEN pol.draft_months IS NOT NULL AND a.last_activity + make_interval(months => pol.draft_months) > now() THEN 'within_retention_period' END
      ]::text[], NULL) END AS reasons
    FROM app a LEFT JOIN cust cu ON cu.id = a.customer_id CROSS JOIN pol
  ), sig_src AS (
    SELECT r.*,
      r.used_at IS NULL AND (r.customer_contract_id IN (SELECT id FROM signed_contract)
        OR EXISTS (SELECT FROM public.customer_contract_signature_requests o WHERE o.company_id = p_company_id
                   AND o.customer_contract_id = r.customer_contract_id AND o.id <> r.id AND o.used_at IS NOT NULL)) AS superseded
    FROM public.customer_contract_signature_requests r WHERE r.company_id = p_company_id
  ), sig AS (
    SELECT 'customer_contract_signature_requests'::text AS source_table, r.id, r.customer_id,
      CASE WHEN r.used_at IS NOT NULL THEN 'submitted_or_signed' ELSE 'abandoned_draft' END AS category,
      CASE WHEN r.used_at IS NOT NULL THEN ARRAY['signature_completed']
      WHEN r.superseded THEN ARRAY_REMOVE(ARRAY[
        CASE WHEN cu.legal_hold THEN 'legal_hold' END,
        CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
        -- En osignerad länk ska vara ogiltigförklarad innan den kan gallras.
        CASE WHEN r.revoked_at IS NULL AND r.expires_at > now() THEN 'signature_request_open' END,
        'superseded_by_signed']::text[], NULL)
      ELSE ARRAY_REMOVE(ARRAY[
        CASE WHEN pol.draft_months IS NULL THEN 'no_decided_retention_period' END,
        CASE WHEN r.revoked_at IS NULL AND r.expires_at > now() THEN 'signature_request_open' END,
        CASE WHEN cu.legal_hold THEN 'legal_hold' END,
        CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
        CASE WHEN pol.draft_months IS NOT NULL AND coalesce(least(r.revoked_at, r.expires_at), r.expires_at) + make_interval(months => pol.draft_months) > now()
             THEN 'within_retention_period' END
      ]::text[], NULL) END AS reasons
    FROM sig_src r LEFT JOIN cust cu ON cu.id = r.customer_id CROSS JOIN pol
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
    CASE WHEN category = 'submitted_or_signed' THEN 'retain'
         WHEN reasons = ARRAY['superseded_by_signed'] OR cardinality(reasons) = 0 THEN 'eligible' ELSE 'blocked' END, reasons FROM app_cls
  UNION ALL SELECT source_table, id, customer_id, category,
    CASE WHEN category = 'submitted_or_signed' THEN 'retain'
         WHEN reasons = ARRAY['superseded_by_signed'] OR cardinality(reasons) = 0 THEN 'eligible' ELSE 'blocked' END, reasons FROM sig
  UNION ALL SELECT source_table, id, customer_id, category, 'retain', reasons FROM docs
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_application_retention_classify_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 4. Dry-run-rapport: endast aggregat och orsakskoder. Ändrar ingenting och skriver ingen audit-rad.
CREATE FUNCTION public.gridex_portal_application_retention_dry_run_v1(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE summary jsonb; policies jsonb; closure jsonb;
BEGIN
  IF p_company_id IS NULL OR NOT EXISTS (SELECT FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'portal_retention_company_not_found' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('category', x.category, 'source_table', x.source_table, 'decision', x.decision,
           'reason_code', x.reason_code, 'records', x.n) ORDER BY x.category, x.source_table, x.decision, x.reason_code), '[]'::jsonb)
  INTO summary FROM (
    SELECT c.category, c.source_table, c.decision,
      CASE WHEN c.decision = 'retain' THEN array_to_string(c.reason_codes, '+')
           WHEN c.decision = 'eligible' THEN coalesce(c.reason_codes[1], 'eligible') ELSE c.reason_codes[1] END AS reason_code,
      count(*) AS n
    FROM public.gridex_portal_application_retention_classify_v1(p_company_id) c GROUP BY 1, 2, 3, 4) x;
  SELECT jsonb_object_agg(c.category, public.gridex_portal_application_retention_months_v1(p_company_id, c.category))
  INTO policies FROM unnest(ARRAY['login_history', 'abandoned_draft', 'submitted_or_signed']) c(category);
  SELECT coalesce(jsonb_object_agg(s.stage, s.n), '{}'::jsonb) INTO closure
  FROM (SELECT stage, count(*) AS n FROM public.gridex_portal_access_closure_status_v1(p_company_id) GROUP BY 1) s;
  RETURN jsonb_build_object('mode', 'dry_run', 'company_id', p_company_id, 'retention_months', policies,
    'deletion_performed', false, 'summary', summary, 'access_closure_stages', closure);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_application_retention_dry_run_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_portal_application_retention_dry_run_v1(uuid) TO service_role;

-- 3. Bolagsspecifik period för (b)/(c); endast längre än standard. (d) kan inte sättas. Auditerad.
CREATE FUNCTION public.gridex_set_portal_application_retention_policy_v1(
  p_company_id uuid, p_actor_user_id uuid, p_category text, p_retention_months integer, p_source text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE previous integer; had_row boolean; default_months integer;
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
  SELECT retention_months INTO default_months FROM public.portal_application_retention_policies
  WHERE company_id IS NULL AND category = p_category;
  IF default_months IS NULL OR p_retention_months < default_months THEN
    RAISE EXCEPTION 'portal_retention_override_shorter_than_default' USING ERRCODE = '22023';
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

-- Registrera aviseringen (mejlet köas av appen via sendCompanyEmail med mallen
-- portal.access_closure_notice). Idempotent: samma kommunikationslogg för samma
-- karensgrund returnerar befintlig rad; en annan logg avvisas.
CREATE FUNCTION public.gridex_record_portal_access_closure_notice_v1(
  p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_communication_log_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE st record; existing public.customer_portal_access_closure_notices; new_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'portal_retention_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('portal_access_closure:' || p_company_id::text, 0));
  SELECT * INTO st FROM public.gridex_portal_access_closure_status_v1(p_company_id) s WHERE s.customer_id = p_customer_id;
  IF NOT FOUND OR st.grace_anchor_at IS NULL THEN
    RAISE EXCEPTION 'portal_retention_notice_not_due' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO existing FROM public.customer_portal_access_closure_notices
  WHERE company_id = p_company_id AND customer_id = p_customer_id AND grace_anchor_at = st.grace_anchor_at;
  IF FOUND THEN
    IF existing.communication_log_id IS DISTINCT FROM p_communication_log_id THEN
      RAISE EXCEPTION 'portal_retention_notice_already_recorded' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('notice_id', existing.id, 'duplicate', true);
  END IF;
  IF st.stage <> 'notice_due' THEN
    RAISE EXCEPTION 'portal_retention_notice_not_due' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT FROM public.tenant_email_outbox o WHERE o.company_id = p_company_id AND o.customer_id = p_customer_id
                 AND o.communication_log_id = p_communication_log_id AND o.email_type = 'portal.access_closure_notice'
                 AND o.status NOT IN ('failed', 'cancelled', 'blocked_tenant_state')) THEN
    RAISE EXCEPTION 'portal_retention_notice_email_not_queued' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.customer_portal_access_closure_notices (company_id, customer_id, grace_anchor_at, communication_log_id, recorded_by)
  VALUES (p_company_id, p_customer_id, st.grace_anchor_at, p_communication_log_id, p_actor_user_id) RETURNING id INTO new_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_portal_access_closure_notice', new_id::text, 'portal_access.closure_notice_recorded',
    jsonb_build_object('communication_log_id', p_communication_log_id, 'grace_anchor_at', st.grace_anchor_at,
      'grace_days', 90, 'notice_days', 14));
  RETURN jsonb_build_object('notice_id', new_id, 'duplicate', false);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_record_portal_access_closure_notice_v1(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_portal_access_closure_notice_v1(uuid, uuid, uuid, uuid) TO service_role;

-- 2. Stäng upphörd åtkomst per bolag (reversibelt, ingen radering). Endast kunder i
--    stage 'closable' (karens + skickad avisering + 14 dagar). p_dry_run = true
--    returnerar läget utan att ändra något.
CREATE FUNCTION public.gridex_close_ceased_portal_access_v1(p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE run_id uuid := gen_random_uuid(); accounts integer := 0; identities integer := 0; customers_closed integer := 0; candidates jsonb;
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL THEN
    RAISE EXCEPTION 'portal_retention_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'portal_retention_company_not_found' USING ERRCODE = '42501';
  END IF;
  IF p_dry_run THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('customer_id', s.customer_id, 'stage', s.stage, 'reason_codes', to_jsonb(s.reason_codes),
             'grace_ends_at', s.grace_ends_at, 'closes_at', s.closes_at) ORDER BY s.customer_id), '[]'::jsonb)
    INTO candidates FROM public.gridex_portal_access_closure_status_v1(p_company_id) s;
    RETURN jsonb_build_object('mode', 'dry_run', 'company_id', p_company_id, 'customers', candidates);
  END IF;

  IF p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'portal_retention_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('portal_access_closure:' || p_company_id::text, 0));

  CREATE TEMPORARY TABLE IF NOT EXISTS gridex_portal_closable_customers (customer_id uuid PRIMARY KEY, notice_id uuid NOT NULL) ON COMMIT DROP;
  TRUNCATE pg_temp.gridex_portal_closable_customers;
  INSERT INTO pg_temp.gridex_portal_closable_customers
  SELECT s.customer_id, s.notice_id FROM public.gridex_portal_access_closure_status_v1(p_company_id) s
  WHERE s.stage = 'closable' AND s.notice_id IS NOT NULL AND s.notice_sent_at IS NOT NULL;
  GET DIAGNOSTICS customers_closed = ROW_COUNT;

  WITH target AS (
    SELECT a.id, a.customer_id, a.status, a.is_active, c.notice_id FROM public.customer_portal_accounts a
    JOIN pg_temp.gridex_portal_closable_customers c ON c.customer_id = a.customer_id
    WHERE a.company_id = p_company_id AND a.is_active AND a.status IS DISTINCT FROM 'closed' FOR UPDATE OF a
  ), logged AS (
    INSERT INTO public.customer_portal_access_closures (company_id, customer_id, run_id, source_table, source_id, previous_status,
      previous_is_active, reason_codes, notice_id, closed_by)
    SELECT p_company_id, t.customer_id, run_id, 'customer_portal_accounts', t.id, t.status, t.is_active,
      ARRAY['relationship_ceased', 'grace_period_elapsed', 'notice_period_elapsed'], t.notice_id, p_actor_user_id
    FROM target t RETURNING source_id
  )
  UPDATE public.customer_portal_accounts a SET is_active = false, status = 'closed', updated_at = now()
  FROM logged l WHERE a.id = l.source_id AND a.company_id = p_company_id;
  GET DIAGNOSTICS accounts = ROW_COUNT;

  WITH target AS (
    SELECT i.id, i.customer_id, i.status, c.notice_id FROM public.customer_portal_identities i
    JOIN pg_temp.gridex_portal_closable_customers c ON c.customer_id = i.customer_id
    WHERE i.company_id = p_company_id AND i.status IN ('active', 'pending_review') FOR UPDATE OF i
  ), logged AS (
    INSERT INTO public.customer_portal_access_closures (company_id, customer_id, run_id, source_table, source_id, previous_status,
      previous_is_active, reason_codes, notice_id, closed_by)
    SELECT p_company_id, t.customer_id, run_id, 'customer_portal_identities', t.id, t.status, NULL,
      ARRAY['relationship_ceased', 'grace_period_elapsed', 'notice_period_elapsed'], t.notice_id, p_actor_user_id
    FROM target t RETURNING source_id
  )
  UPDATE public.customer_portal_identities i SET status = 'disabled', updated_at = now()
  FROM logged l WHERE i.id = l.source_id AND i.company_id = p_company_id;
  GET DIAGNOSTICS identities = ROW_COUNT;

  IF accounts + identities > 0 THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
    VALUES (p_company_id, p_actor_user_id, 'customer_portal_access_closure_run', run_id::text, 'portal_access.ceased_closed',
      jsonb_build_object('accounts_closed', accounts, 'identities_disabled', identities, 'customers', customers_closed,
        'customer_ids_sha256', encode(sha256(convert_to((SELECT string_agg(customer_id::text, ',' ORDER BY customer_id)
          FROM pg_temp.gridex_portal_closable_customers), 'UTF8')), 'hex'),
        'grace_days', 90, 'notice_days', 14, 'reversible', true));
  END IF;
  RETURN jsonb_build_object('mode', 'execute', 'company_id', p_company_id, 'run_id', run_id,
    'accounts_closed', accounts, 'identities_disabled', identities);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_close_ceased_portal_access_v1(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_close_ceased_portal_access_v1(uuid, uuid, boolean) TO service_role;

-- Återöppning av en stängning: återställer tidigare tillstånd om posten fortfarande
-- står i det tillstånd stängningen satte. Auditerad. Samma karensgrund stängs
-- därefter inte automatiskt igen (stage manually_reopened).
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

-- 6. Smalt undantag i postskyddet (ägarbeslut): gridex_ediel_retention.record_target_guard_v1
--    tillåter DELETE i customer_portal_api_access_logs, customer_portal_events och
--    customer_contract_signature_requests endast när
--    - transaktionen har gridex.portal_retention_actor = systemkontot (sätts av
--      gridex_purge_portal_application_records_v1 och nollställs innan den returnerar), och
--    - raden själv är äldre än beslutad bevarandetid (12 mån inloggning/händelser, 2 mån
--      för oanvända länkar efter återkallelse/utgång; använda länkar aldrig), och
--    - kunden inte har legal hold eller aktiv behandlingsbegränsning.
--    Allt annat skydd (tombstones, övriga tabeller, INSERT/UPDATE) är oförändrat. Kontrollen
--    upprepar villkoren på raden, så även en förfalskad GUC kan bara radera redan gallringsbara rader.
CREATE FUNCTION public.gridex_portal_retention_guarded_row_eligible_v1(p_table text, p_row jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT coalesce(
    p_table IN ('customer_portal_api_access_logs', 'customer_portal_events', 'customer_contract_signature_requests')
    AND NOT EXISTS (SELECT FROM public.customers c WHERE c.company_id = (p_row->>'company_id')::uuid
                    AND c.id = (p_row->>'customer_id')::uuid AND c.legal_hold)
    AND NOT EXISTS (SELECT FROM public.customer_processing_restrictions x WHERE x.company_id = (p_row->>'company_id')::uuid
                    AND x.customer_id = (p_row->>'customer_id')::uuid AND x.status IN ('active', 'lift_decided'))
    AND CASE WHEN p_table = 'customer_contract_signature_requests' THEN
          p_row->>'used_at' IS NULL
          AND ((p_row->>'revoked_at') IS NOT NULL OR (p_row->>'expires_at')::timestamptz <= now())
          AND least((p_row->>'revoked_at')::timestamptz, (p_row->>'expires_at')::timestamptz)
              + make_interval(months => public.gridex_portal_application_retention_months_v1((p_row->>'company_id')::uuid, 'abandoned_draft')) <= now()
        ELSE (p_row->>'created_at')::timestamptz
              + make_interval(months => public.gridex_portal_application_retention_months_v1((p_row->>'company_id')::uuid, 'login_history')) <= now()
        END, false)
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_retention_guarded_row_eligible_v1(text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_portal_retention_guarded_delete_allowed_v1(p_table text, p_row jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT coalesce(pg_catalog.current_setting('gridex.portal_retention_actor', true) = '7e5e0000-0000-4000-8000-00000000d0a1', false)
    AND public.gridex_portal_retention_guarded_row_eligible_v1(p_table, p_row)
$fn$;
REVOKE ALL ON FUNCTION public.gridex_portal_retention_guarded_delete_allowed_v1(text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_portal_retention_guarded_delete_allowed_v1(text, jsonb) TO gridex_ediel_retention_owner;

-- 5. Gallring (b)/(c). Dry-run ändrar ingenting och skriver ingen audit-rad. Skarpt
--    läge raderar eligible poster; varje post i egen subtransaktion så att en
--    referensblockerad post inte stoppar andra. Skyddade tabeller
--    (customer_portal_api_access_logs, customer_portal_events,
--    customer_contract_signature_requests) raderas endast när aktören är
--    systemkontot (ägarbeslut "smalt undantag"); skyddet prövar då själv åldern,
--    legal hold och behandlingsbegränsning igen. Annars native_class_retention_required.
CREATE FUNCTION public.gridex_purge_portal_application_records_v1(p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE run_id uuid := gen_random_uuid(); r record; v_outcome text; summary jsonb; deleted_ids uuid[] := '{}'; n integer;
  v_system boolean := p_actor_user_id IS NOT DISTINCT FROM '7e5e0000-0000-4000-8000-00000000d0a1'::uuid;
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL THEN
    RAISE EXCEPTION 'portal_retention_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'portal_retention_company_not_found' USING ERRCODE = '42501';
  END IF;
  IF NOT p_dry_run AND (p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active)) THEN
    RAISE EXCEPTION 'portal_retention_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  IF NOT p_dry_run THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('portal_application_purge:' || p_company_id::text, 0));
  END IF;
  CREATE TEMPORARY TABLE IF NOT EXISTS gridex_portal_purge_outcomes (source_table text, record_id uuid, outcome text) ON COMMIT DROP;
  TRUNCATE pg_temp.gridex_portal_purge_outcomes;
  IF v_system AND NOT p_dry_run THEN
    PERFORM pg_catalog.set_config('gridex.portal_retention_actor', p_actor_user_id::text, true);
  END IF;
  FOR r IN SELECT c.source_table, c.record_id FROM public.gridex_portal_application_retention_classify_v1(p_company_id) c
           WHERE c.decision = 'eligible' AND c.category IN ('login_history', 'abandoned_draft') ORDER BY 1, 2 LOOP
    IF r.source_table IN ('customer_portal_api_access_logs', 'customer_portal_events', 'customer_contract_signature_requests')
       AND NOT v_system THEN
      v_outcome := 'native_class_retention_required';
    ELSIF r.source_table IN ('customer_portal_api_access_logs', 'customer_portal_events', 'customer_contract_signature_requests')
       AND NOT public.gridex_portal_retention_guarded_row_eligible_v1(r.source_table, CASE r.source_table
         WHEN 'customer_portal_api_access_logs' THEN (SELECT to_jsonb(x) FROM public.customer_portal_api_access_logs x WHERE x.id = r.record_id AND x.company_id = p_company_id)
         WHEN 'customer_portal_events' THEN (SELECT to_jsonb(x) FROM public.customer_portal_events x WHERE x.id = r.record_id AND x.company_id = p_company_id)
         ELSE (SELECT to_jsonb(x) FROM public.customer_contract_signature_requests x WHERE x.id = r.record_id AND x.company_id = p_company_id) END) THEN
      -- Ersatt länk som ännu inte nått 2 månader: skyddet släpper den först efter bevarandetiden.
      v_outcome := 'protected_retention_period_pending';
    ELSIF p_dry_run THEN
      v_outcome := 'would_delete';
    ELSE
      BEGIN
        IF r.source_table = 'customer_portal_claims' THEN
          DELETE FROM public.customer_portal_claims WHERE id = r.record_id AND company_id = p_company_id;
        ELSIF r.source_table = 'website_customer_applications' THEN
          DELETE FROM public.website_customer_applications WHERE id = r.record_id AND company_id = p_company_id;
        ELSIF r.source_table = 'customer_onboarding_applications' THEN
          DELETE FROM public.customer_onboarding_applications WHERE id = r.record_id AND company_id = p_company_id;
        ELSIF r.source_table = 'customer_portal_api_access_logs' THEN
          DELETE FROM public.customer_portal_api_access_logs WHERE id = r.record_id AND company_id = p_company_id;
        ELSIF r.source_table = 'customer_portal_events' THEN
          DELETE FROM public.customer_portal_events WHERE id = r.record_id AND company_id = p_company_id;
        ELSIF r.source_table = 'customer_contract_signature_requests' THEN
          DELETE FROM public.customer_contract_signature_requests WHERE id = r.record_id AND company_id = p_company_id AND used_at IS NULL;
        END IF;
        GET DIAGNOSTICS n = ROW_COUNT;
        v_outcome := CASE WHEN n = 1 THEN 'deleted' ELSE 'not_found' END;
        IF n = 1 THEN deleted_ids := deleted_ids || r.record_id; END IF;
      EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
        v_outcome := 'delete_blocked_by_reference';
      WHEN raise_exception THEN
        IF SQLERRM NOT IN ('customer_record_native_class_retention_required', 'customer_record_retention_tombstoned') THEN RAISE; END IF;
        v_outcome := 'protected_by_retention_guard';
      END;
    END IF;
    INSERT INTO pg_temp.gridex_portal_purge_outcomes VALUES (r.source_table, r.record_id, v_outcome);
  END LOOP;
  SELECT coalesce(jsonb_agg(jsonb_build_object('source_table', o.source_table, 'outcome', o.outcome, 'records', o.n)
           ORDER BY o.source_table, o.outcome), '[]'::jsonb)
  INTO summary FROM (SELECT source_table, outcome, count(*) AS n FROM pg_temp.gridex_portal_purge_outcomes GROUP BY 1, 2) o;
  IF NOT p_dry_run AND cardinality(deleted_ids) > 0 THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
    VALUES (p_company_id, p_actor_user_id, 'portal_application_purge_run', run_id::text, 'portal_retention.purged',
      jsonb_build_object('summary', summary, 'deleted', cardinality(deleted_ids),
        'record_ids_sha256', encode(sha256(convert_to(array_to_string(deleted_ids, ','), 'UTF8')), 'hex'),
        'login_history_months', public.gridex_portal_application_retention_months_v1(p_company_id, 'login_history'),
        'abandoned_draft_months', public.gridex_portal_application_retention_months_v1(p_company_id, 'abandoned_draft')));
  END IF;
  IF v_system AND NOT p_dry_run THEN
    PERFORM pg_catalog.set_config('gridex.portal_retention_actor', '', true);
  END IF;
  RETURN jsonb_build_object('mode', CASE WHEN p_dry_run THEN 'dry_run' ELSE 'execute' END, 'company_id', p_company_id,
    'run_id', CASE WHEN p_dry_run THEN NULL ELSE run_id END, 'summary', summary);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_purge_portal_application_records_v1(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_portal_application_records_v1(uuid, uuid, boolean) TO service_role;

-- Ersättningsregel: när en signeringslänk används ogiltigförklaras alla andra oanvända länkar för samma avtal. Körs vid
-- commit (DEFERRABLE INITIALLY DEFERRED) så att länken som används i samma
-- transaktion hinner få used_at och aldrig själv återkallas.
CREATE FUNCTION public.gridex_revoke_superseded_signature_links_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE v_company uuid; v_contract uuid;
BEGIN
  v_company := NEW.company_id; v_contract := NEW.customer_contract_id;
  IF v_contract IS NULL THEN RETURN NULL; END IF;
  UPDATE public.customer_contract_signature_requests SET revoked_at = clock_timestamp()
  WHERE company_id = v_company AND customer_contract_id = v_contract AND used_at IS NULL AND revoked_at IS NULL;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_revoke_superseded_signature_links_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER zz_revoke_superseded_signature_links
  AFTER UPDATE OF used_at ON public.customer_contract_signature_requests DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.used_at IS NULL AND NEW.used_at IS NOT NULL)
  EXECUTE FUNCTION public.gridex_revoke_superseded_signature_links_v1();
-- Inget motsvarande trigger på customer_contracts: dess triggeruppsättning är fryst (26
-- triggers, ediel-poa-contract-trigger-profile). Ett avtal som signerats på annat sätt gör
-- ändå alla övriga länkar oanvändbara: signeringsfinaliseringen kräver status
-- pending_signature och signed_at IS NULL (contract_not_pending_signature).

-- DB05_INSTALL_OWNER_SCOPE_BEGIN
-- Same guarded atomic install capability as existing OPS part03/part11.
-- No role/owner/application capability persists outside this transaction.
DO $db05_install_preflight$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='postgres' AND NOT rolsuper AND rolinherit AND rolcreaterole AND rolbypassrls)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='gridex_ediel_retention_owner' AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND rolbypassrls)
 OR (SELECT nspowner FROM pg_namespace WHERE nspname='gridex_ediel_retention') IS DISTINCT FROM 'gridex_ediel_retention_owner'::regrole::oid
 OR EXISTS(SELECT FROM pg_auth_members WHERE roleid='gridex_ediel_retention_owner'::regrole AND member<>'postgres'::regrole)
 OR (SELECT jsonb_agg(jsonb_build_array(g.rolname,m.admin_option,m.inherit_option,m.set_option) ORDER BY g.rolname COLLATE "C") FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.grantor WHERE m.roleid='gridex_ediel_retention_owner'::regrole AND m.member='postgres'::regrole)
 IS DISTINCT FROM '[["postgres",false,false,true],["supabase_admin",true,false,false]]'::jsonb
 OR pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') IS DISTINCT FROM false
 OR pg_has_role('postgres','gridex_ediel_retention_owner','SET') IS DISTINCT FROM true
 OR pg_has_role('postgres','gridex_ediel_retention_owner','MEMBER') IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'db05_qualified_non_super_migration_owner_profile_required' USING ERRCODE='42501';END IF;
 IF to_regclass('pg_temp.gridex_portal_guard_install_scope') IS NOT NULL THEN RAISE EXCEPTION 'db05_unexpected_existing_install_scope';END IF;
END $db05_install_preflight$;
CREATE TEMPORARY TABLE gridex_portal_guard_install_scope ON COMMIT DROP AS
 SELECT (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_auth_members m) AS memberships,
 (SELECT jsonb_agg(to_jsonb(r)-'rolpassword' ORDER BY r.oid) FROM pg_roles r) AS roles,
 (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.oid) FROM pg_namespace n WHERE n.nspname IN('public','gridex_ediel_retention')) AS namespaces,
 has_schema_privilege('gridex_ediel_retention_owner','public','CREATE') AS owner_public_create;
GRANT gridex_ediel_retention_owner TO postgres WITH ADMIN FALSE, INHERIT TRUE, SET TRUE GRANTED BY postgres;
DO $db05_install_capability$ BEGIN
 IF NOT pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') THEN RAISE EXCEPTION 'db05_atomic_owner_inheritance_unavailable';END IF;
 -- No new public-function owner transfer; no temporary public CREATE.
END $db05_install_capability$;
-- DB05_INSTALL_OWNER_SCOPE_END

DO $portal_retention_guard_exception$
DECLARE b text; nb text;
BEGIN
  SELECT prosrc INTO STRICT b FROM pg_catalog.pg_proc WHERE oid = 'gridex_ediel_retention.record_target_guard_v1()'::regprocedure;
  IF encode(sha256(convert_to(b, 'UTF8')), 'hex') <> 'da092a2c2b5003d44e83a5bf24317899bb947ec93fb3db4b2e61424fe59a0f3e'
     OR length(b) - length(replace(b, $o$ IF TG_OP='DELETE' THEN RAISE EXCEPTION 'customer_record_native_class_retention_required';$o$, '')) <> length($o$ IF TG_OP='DELETE' THEN RAISE EXCEPTION 'customer_record_native_class_retention_required';$o$) THEN
    RAISE EXCEPTION 'portal_retention_guard_anchor_required' USING ERRCODE = '42501';
  END IF;
  nb := replace(b, $o$ IF TG_OP='DELETE' THEN RAISE EXCEPTION 'customer_record_native_class_retention_required';$o$,
    $n$ IF TG_OP='DELETE' THEN IF public.gridex_portal_retention_guarded_delete_allowed_v1(TG_TABLE_NAME,to_jsonb(old)) THEN RETURN old;END IF;RAISE EXCEPTION 'customer_record_native_class_retention_required';$n$);
  IF encode(sha256(convert_to(nb, 'UTF8')), 'hex') <> '26b5907aaa4e9150d53ad8d9164e65bd4f75369dcd82f8b8818aa7de7bd1703b' THEN
    RAISE EXCEPTION 'portal_retention_guard_unrelated_change_forbidden' USING ERRCODE = '42501';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION gridex_ediel_retention.record_target_guard_v1() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS %L', nb);
END
$portal_retention_guard_exception$;

-- DB05_INSTALL_OWNER_RESTORE_BEGIN
DO $db05_install_restore$
DECLARE before_row record;BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_portal_guard_install_scope;
 -- No temporary public CREATE was introduced.
 GRANT gridex_ediel_retention_owner TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_auth_members m) IS DISTINCT FROM before_row.memberships
 OR (SELECT jsonb_agg(to_jsonb(r)-'rolpassword' ORDER BY r.oid) FROM pg_roles r) IS DISTINCT FROM before_row.roles
 OR (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.oid) FROM pg_namespace n WHERE n.nspname IN('public','gridex_ediel_retention')) IS DISTINCT FROM before_row.namespaces
 OR pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'db05_install_roles_memberships_namespaces_must_restore';END IF;
END $db05_install_restore$;
-- DB05_INSTALL_OWNER_RESTORE_END

COMMIT;
