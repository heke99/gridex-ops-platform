-- Gallring av härledda kunddata. Ägarbeslut 2026-12-04 (PR #1289):
--  1. customer_monthly_metrics: 24 månader från utgången av statistikmånaden för
--     kund-/anläggningskopplad statistik. Verkligt anonymiserad statistik (utan
--     kund- och anläggningskoppling) behålls. Tabellen har customer_id NOT NULL,
--     så varje rad klassas som kundkopplad (fail closed); en rad utan
--     customer_id klassas anonymised_statistics_retained och raderas aldrig.
--  2. normalized_metering_values: 36 månader från utgången av mätperioden.
--     Gridex interna standard. (Ei EIFS 2025:1 treårsregel gäller nätföretagens
--     tillhandahållande och är INTE källan till denna period.) Värden och
--     versioner som behövs för pågående rättelse, lagstadgad rapportering, för att
--     styrka en faktura eller för ett konkret rättsligt anspråk undantas. En
--     fakturerad normaliserad kopia gallras bara om fakturan kan återskapas ur
--     kvarvarande fakturaunderlag (billing_underlay_items med kvantitet och
--     ögonblicksbild); annars invoice_not_reconstructable.
--  3. customer_case_attachments: vanliga arbetsbilagor 12 månader från att
--     ärendet senast stängdes. Öppna/återöppnade ärenden undantas. Avtalsbevis,
--     fullmakter, räkenskapsinformation och tvistunderlag följer egna regler.
--     Ägarbeslut 2026-12-04 (rev): klassning per bilaga (lagringsklass, privilegierad
--     auditerad setter). Ärendetyp m.m. är bara signaler; oklassad bilaga med
--     möjlig bokföringskoppling blockeras (unclassified_possible_bookkeeping_link).
--  4. Räkenskapsinformation: till utgången av sjunde kalenderåret efter
--     utgången av det kalenderår då räkenskapsåret avslutades (BFL 7 kap. 2 §).
--     Räkenskapsår saknas i schemat, så regeln räknar konservativt med det senast
--     möjliga räkenskapsårsslutet (händelse + 18 månader) när räkenskapsårsslut
--     inte angetts vid klassningen. Befintliga
--     gridex_customer_retention_until_v1 antar kalenderår och ändras inte här.
--  5. Besluten är standardrader (company_id NULL). Längre krav per bolag och per
--     aktörsroll (companies.actor_role) sätts endast via den privilegierade
--     settern; kortare än standard avvisas. Längsta tillämpliga gäller.
--  6. En berättigad GDPR-raderingsbegäran hanteras i raderingsflödet
--     (customer_erasure_cases) och väntar inte på detta jobb.
-- Dry-run ändrar ingenting och skriver ingen audit-rad. Verkställande raderar
-- berättigade metrics/mätvärden och köar bilagefiler; filjobbet kontrollerar om
-- reglerna precis före borttagning och markerar en fil raderad först när
-- storage.objects bekräftar att objektet är borta. Audit skrivs via
-- public.audit_logs; skrivarna kvalificeras i audit19 i 20261205100100.
-- Portalidentiteter/inloggningar och webb-/onboardingansökningar omfattas INTE.
BEGIN;

CREATE TABLE public.customer_data_purge_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid,
  category text NOT NULL CHECK (category IN ('customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments')),
  actor_role text CHECK (actor_role IS NULL OR length(btrim(actor_role)) BETWEEN 1 AND 64),
  retention_months integer NOT NULL CHECK (retention_months BETWEEN 1 AND 600),
  basis text NOT NULL CHECK (basis IN ('end_of_statistics_month', 'end_of_metering_period', 'last_case_closure')),
  source text NOT NULL CHECK (length(btrim(source)) BETWEEN 3 AND 500),
  decided_by uuid,
  decided_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_data_purge_policies_default_shape CHECK (company_id IS NOT NULL OR actor_role IS NOT NULL OR decided_by IS NULL)
);
CREATE UNIQUE INDEX customer_data_purge_policies_scope_key ON public.customer_data_purge_policies
  (coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid), category, coalesce(actor_role, ''));
ALTER TABLE public.customer_data_purge_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_data_purge_policies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_data_purge_policies TO service_role;

INSERT INTO public.customer_data_purge_policies (company_id, category, actor_role, retention_months, basis, source) VALUES
  (NULL, 'customer_monthly_metrics', NULL, 24, 'end_of_statistics_month', 'owner decision 2026-12-04'),
  (NULL, 'normalized_metering_values', NULL, 36, 'end_of_metering_period', 'owner decision 2026-12-04 (internal Gridex default; not Ei EIFS 2025:1)'),
  (NULL, 'customer_case_attachments', NULL, 12, 'last_case_closure', 'owner decision 2026-12-04');

CREATE TABLE public.customer_data_purge_storage_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  run_id uuid NOT NULL,
  source_table text NOT NULL CHECK (source_table = 'customer_case_attachments'),
  source_id uuid NOT NULL,
  bucket text NOT NULL,
  storage_path text NOT NULL,
  path_sha256 text NOT NULL CHECK (path_sha256 ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'deleting', 'failed', 'blocked', 'deleted')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error_code text CHECK (last_error_code IS NULL OR last_error_code ~ '^[a-z0-9_]{1,64}$'),
  blocked_reasons text[],
  deleted_at timestamptz,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, source_table, source_id),
  CONSTRAINT customer_data_purge_storage_queue_deleted_shape CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
);
ALTER TABLE public.customer_data_purge_storage_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_data_purge_storage_queue FROM PUBLIC, anon, authenticated, service_role;

-- Längsta tillämpliga lagringstid: standard, bolagets egna rader och rader för
-- bolagets aktörsroll. NULL = ingen beslutad lagringstid (fail closed).
CREATE FUNCTION public.gridex_customer_data_purge_retention_months_v1(p_company_id uuid, p_category text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT max(p.retention_months) FROM public.customer_data_purge_policies p
  LEFT JOIN public.companies co ON co.id = p_company_id
  WHERE p.category = p_category
    AND (p.company_id IS NULL OR p.company_id = p_company_id)
    AND (p.actor_role IS NULL OR p.actor_role = co.actor_role)
$fn$;
REVOKE ALL ON FUNCTION public.gridex_customer_data_purge_retention_months_v1(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- BFL 7 kap. 2 §: t.o.m. utgången av sjunde kalenderåret efter utgången av det
-- kalenderår då räkenskapsåret avslutades. Med känt räkenskapsårsslut för den
-- kopplade bokföringshändelsen används det. Saknas det (schemat har inga
-- räkenskapsår) antas senast möjliga slut: händelse + 18 månader (max längd för
-- ett räkenskapsår). Ingen händelse alls → NULL (anroparen blockerar).
CREATE FUNCTION public.gridex_bookkeeping_retention_end_v1(p_event date, p_fiscal_year_end date)
RETURNS date LANGUAGE sql IMMUTABLE SET search_path = ''
AS $fn$
  SELECT CASE WHEN p_event IS NULL THEN NULL
    ELSE make_date(extract(year FROM coalesce(p_fiscal_year_end, (p_event + interval '18 months')::date))::int + 7, 12, 31) END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_bookkeeping_retention_end_v1(date, date) FROM PUBLIC, anon, authenticated;

-- Lagringsklass per bilaga (oberoende av ärendetyp). Sätts endast via
-- gridex_set_case_attachment_retention_class_v1 (service_role, auditerad).
CREATE TABLE public.customer_case_attachment_retention_classes (
  attachment_id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  retention_class text NOT NULL CHECK (retention_class IN
    ('ordinary_work', 'accounting_information', 'contract_evidence', 'power_of_attorney', 'dispute_material', 'unclassified')),
  bookkeeping_event_date date,
  fiscal_year_end date,
  -- Verifikation (BFL 5 kap.): bilagan ska kunna hittas via verifikationen.
  voucher_reference text CHECK (voucher_reference IS NULL OR length(btrim(voucher_reference)) BETWEEN 1 AND 120),
  voucher_id uuid,
  rationale text NOT NULL CHECK (length(btrim(rationale)) BETWEEN 10 AND 1000),
  classified_by uuid NOT NULL,
  classified_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attachment_retention_class_fiscal_year CHECK (
    fiscal_year_end IS NULL OR (bookkeeping_event_date IS NOT NULL AND fiscal_year_end >= bookkeeping_event_date
      AND fiscal_year_end < bookkeeping_event_date + interval '18 months')),
  CONSTRAINT attachment_retention_class_dates_only_accounting CHECK (
    retention_class = 'accounting_information'
    OR (bookkeeping_event_date IS NULL AND fiscal_year_end IS NULL AND voucher_reference IS NULL AND voucher_id IS NULL)),
  CONSTRAINT attachment_retention_class_accounting_voucher CHECK (
    retention_class <> 'accounting_information' OR voucher_reference IS NOT NULL)
);
CREATE INDEX customer_case_attachment_retention_classes_voucher
  ON public.customer_case_attachment_retention_classes (company_id, voucher_reference) WHERE voucher_reference IS NOT NULL;

-- Verifierad arkivkopia (BFL 7 kap. 6 §): arkivkopian är ett verkligt objekt i
-- den systemstyrda privata bucketen customer-attachment-archive under bolagets
-- prefix (<company_id>/...). Serverkoden laddar ned arkivobjektet och beräknar
-- själv sha256; den privilegierade registreringen kräver att storage.objects-raden
-- finns i bolagets prefix, att storlek och beräknad hash är lika med stödkopians,
-- och binder objektets id och updated_at. Kopian räknas bara som verifierad så
-- länge exakt det objektet finns kvar oförändrat och stödkopians hash är
-- oförändrad; det prövas igen i varje beslut (gallring, omprövning före
-- filborttagning, radering och återapplicering). Saknas eller ändras arkivet
-- behålls stödkopian. Arkivkopian kan hittas via verifikationen.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('customer-attachment-archive', 'customer-attachment-archive', false, 10485760)
ON CONFLICT (id) DO UPDATE SET public = false;
CREATE TABLE public.customer_case_attachment_archive_copies (
  attachment_id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  archive_bucket text NOT NULL CHECK (archive_bucket = 'customer-attachment-archive'),
  archive_path text NOT NULL,
  storage_object_id uuid NOT NULL,
  object_updated_at timestamptz NOT NULL,
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  verified_at timestamptz NOT NULL DEFAULT now(),
  verified_by uuid NOT NULL,
  CONSTRAINT attachment_archive_path_in_company_prefix CHECK (length(archive_path) BETWEEN 38 AND 500
    AND left(archive_path, 37) = company_id::text || '/' AND archive_path !~ '(^|/)\.{1,2}(/|$)' AND archive_path !~ '//')
);
ALTER TABLE public.customer_case_attachment_archive_copies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_case_attachment_archive_copies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_case_attachment_archive_copies TO service_role;
ALTER TABLE public.customer_case_attachment_retention_classes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_case_attachment_retention_classes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_case_attachment_retention_classes TO service_role;

-- Signaler om möjlig bokföringskoppling (endast granskningssignaler, inte klassning).
CREATE FUNCTION public.gridex_case_possible_bookkeeping_link_v1(p_company_id uuid, p_case_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT EXISTS (
    SELECT FROM public.customer_cases cc WHERE cc.id = p_case_id AND cc.company_id = p_company_id AND (
      cc.case_type IN ('dual_invoice_concern', 'metering_values_error')
      OR cc.billing_blocked OR cc.billing_manual_review OR cc.break_fee_flagged
      OR coalesce(cc.metadata, '{}'::jsonb) ?| ARRAY['invoice_id', 'customer_invoice_id', 'credit_invoice_id', 'replacement_invoice_id',
           'billing_adjustment_case_id', 'refund_id', 'payment_id', 'reconciliation_id', 'bad_debt_id', 'credit_note_id']
      OR EXISTS (SELECT FROM public.billing_adjustment_cases b JOIN public.customer_invoices i
                   ON i.id IN (b.original_invoice_id, b.credit_invoice_id, b.replacement_invoice_id) AND i.company_id = p_company_id
                 WHERE b.company_id = p_company_id AND i.customer_id = cc.customer_id
                   AND b.created_at BETWEEN cc.created_at AND coalesce(cc.closed_at, now()))))
$fn$;
REVOKE ALL ON FUNCTION public.gridex_case_possible_bookkeeping_link_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- EN gemensam lagringsprövning per bilaga för gallringen (p_purpose 'purge'),
-- GDPR-raderingen och återappliceringen efter återställning ('erasure').
-- Radering väntar inte på lagringstider: tidsvillkoren (beslutad period,
-- stängt ärende, 12 månader) gäller bara gallring. Lagringsplikter och
-- rättsliga anspråk (räkenskapsinformation, avtals-/fullmakts-/tvistunderlag,
-- legal hold, begränsning, oklassad med bokföringssignal) gäller båda.
CREATE FUNCTION public.gridex_case_attachment_retention_decision_v1(p_company_id uuid, p_attachment_id uuid, p_purpose text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  a public.customer_case_attachments%rowtype;
  cc public.customer_cases%rowtype;
  rc public.customer_case_attachment_retention_classes%rowtype;
  legal_hold boolean;
  restricted boolean;
  archived boolean;
  cls text;
  months integer;
  reasons text[] := '{}';
  retain_until date;
  accounting_end date;
BEGIN
  IF p_purpose IS NULL OR p_purpose NOT IN ('purge', 'erasure') THEN
    RAISE EXCEPTION 'customer_data_purge_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM public.customer_case_attachments WHERE id = p_attachment_id AND company_id = p_company_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('decision', 'keep', 'reason_codes', jsonb_build_array('attachment_not_found'), 'retain_until', NULL);
  END IF;
  SELECT * INTO cc FROM public.customer_cases WHERE id = a.customer_case_id AND company_id = p_company_id;
  SELECT * INTO rc FROM public.customer_case_attachment_retention_classes WHERE attachment_id = a.id AND company_id = p_company_id;
  cls := coalesce(rc.retention_class, 'unclassified');
  SELECT c.legal_hold,
    EXISTS (SELECT FROM public.customer_processing_restrictions r WHERE r.company_id = c.company_id AND r.customer_id = c.id
            AND r.status IN ('active', 'lift_decided'))
  INTO legal_hold, restricted FROM public.customers c WHERE c.id = a.customer_id AND c.company_id = p_company_id;
  -- Arkivkopian prövas mot lagringen vid varje beslut: samma objekt (id,
  -- updated_at) finns kvar i arkivbucketen under bolagets prefix, med stödkopians
  -- storlek och hash. Annars behålls stödkopian.
  archived := EXISTS (SELECT FROM public.customer_case_attachment_archive_copies v
                      JOIN storage.objects o ON o.id = v.storage_object_id AND o.bucket_id = v.archive_bucket AND o.name = v.archive_path
                      WHERE v.attachment_id = a.id AND v.company_id = p_company_id AND v.content_sha256 = a.sha256
                        AND v.archive_bucket = 'customer-attachment-archive' AND left(v.archive_path, 37) = p_company_id::text || '/'
                        AND o.updated_at = v.object_updated_at
                        AND coalesce(o.metadata->>'size', '') ~ '^[0-9]{1,12}$' AND (o.metadata->>'size')::bigint = a.byte_size);

  IF legal_hold IS NULL OR cc.id IS NULL THEN reasons := reasons || 'customer_unresolved'::text; END IF;
  IF legal_hold THEN reasons := reasons || 'legal_hold'::text; END IF;
  IF restricted THEN reasons := reasons || 'processing_restriction_active'::text; END IF;

  IF cls = 'contract_evidence' THEN reasons := reasons || 'contract_evidence'::text; END IF;
  IF cls = 'power_of_attorney' THEN reasons := reasons || 'power_of_attorney_evidence'::text; END IF;
  IF cls = 'dispute_material' THEN reasons := reasons || 'dispute_evidence'::text; END IF;
  IF cls = 'accounting_information' AND NOT archived THEN
    accounting_end := public.gridex_bookkeeping_retention_end_v1(rc.bookkeeping_event_date, rc.fiscal_year_end);
    IF accounting_end IS NULL THEN reasons := reasons || 'accounting_information_missing_event_date'::text;
    ELSIF current_date <= accounting_end THEN
      reasons := reasons || 'accounting_information'::text;
      retain_until := accounting_end;
    END IF;
  END IF;
  IF cls = 'unclassified' THEN
    IF cc.customer_contract_id IS NOT NULL OR cc.case_type = 'withdrawal'
       OR coalesce(cc.cancellation_status, 'not_required') <> 'not_required'
       OR cc.withdrawal_requested_at IS NOT NULL OR cc.agreement_created_at IS NOT NULL THEN
      reasons := reasons || 'contract_evidence'::text;
    END IF;
    IF cc.case_type = 'missing_authorization' THEN reasons := reasons || 'power_of_attorney_evidence'::text; END IF;
    IF cc.case_type IN ('sales_misunderstanding', 'binding_period_too_long') THEN reasons := reasons || 'dispute_evidence'::text; END IF;
    IF cc.id IS NOT NULL AND public.gridex_case_possible_bookkeeping_link_v1(p_company_id, cc.id) THEN
      reasons := reasons || 'unclassified_possible_bookkeeping_link'::text;
    END IF;
  END IF;

  IF p_purpose = 'purge' THEN
    months := public.gridex_customer_data_purge_retention_months_v1(p_company_id, 'customer_case_attachments');
    IF months IS NULL THEN reasons := 'no_decided_retention_period'::text || reasons; END IF;
    IF cc.id IS NOT NULL AND (cc.status NOT IN ('resolved', 'cancelled', 'closed') OR cc.closed_at IS NULL) THEN
      reasons := reasons || 'case_not_closed'::text;
    END IF;
    IF months IS NOT NULL AND greatest(a.created_at, coalesce(cc.closed_at, 'infinity'::timestamptz)) + make_interval(months => months) > now() THEN
      reasons := reasons || 'within_retention_period'::text;
      IF cc.closed_at IS NOT NULL THEN
        retain_until := greatest(retain_until, (greatest(a.created_at, cc.closed_at) + make_interval(months => months))::date);
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('decision', CASE WHEN cardinality(reasons) = 0 THEN 'eligible' ELSE 'keep' END,
    'reason_codes', to_jsonb(reasons), 'retain_until', retain_until, 'retention_class', cls, 'archive_copy_verified', archived);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_case_attachment_retention_decision_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Per-post bedömning. Läser bara; inga skrivningar.
CREATE FUNCTION public.gridex_customer_data_purge_candidates_v1(p_company_id uuid, p_categories text[])
RETURNS TABLE (category text, record_id uuid, customer_id uuid, reason_codes text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
WITH pol AS (
  SELECT c.category, public.gridex_customer_data_purge_retention_months_v1(p_company_id, c.category) AS months
  FROM unnest(ARRAY['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) AS c(category)
), cust AS (
  SELECT c.id, c.legal_hold,
    EXISTS (SELECT FROM public.customer_processing_restrictions r
            WHERE r.company_id = c.company_id AND r.customer_id = c.id AND r.status IN ('active', 'lift_decided')) AS restricted
  FROM public.customers c WHERE c.company_id = p_company_id
), mm AS (
  SELECT 'customer_monthly_metrics'::text AS category, m.id, m.customer_id, ARRAY_REMOVE(ARRAY[
    CASE WHEN pol.months IS NULL THEN 'no_decided_retention_period' END,
    CASE WHEN m.customer_id IS NULL THEN 'anonymised_statistics_retained' END,
    CASE WHEN m.customer_id IS NOT NULL AND cu.id IS NULL THEN 'customer_unresolved' END,
    CASE WHEN cu.legal_hold THEN 'legal_hold' END,
    CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
    CASE WHEN EXISTS (SELECT FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.customer_id = m.customer_id
           AND i.status = 'draft' AND i.period_start < (m.month + interval '1 month')::date AND i.period_end >= m.month)
         THEN 'pending_invoicing' END,
    CASE WHEN pol.months IS NOT NULL AND (date_trunc('month', m.month) + interval '1 month') + make_interval(months => pol.months) > now()
         THEN 'within_retention_period' END
  ]::text[], NULL) AS reasons
  FROM public.customer_monthly_metrics m
  LEFT JOIN cust cu ON cu.id = m.customer_id
  CROSS JOIN pol WHERE pol.category = 'customer_monthly_metrics'
    AND m.company_id = p_company_id AND 'customer_monthly_metrics' = ANY (p_categories)
), nmv AS (
  SELECT 'normalized_metering_values'::text AS category, n.id, n.customer_id, ARRAY_REMOVE(ARRAY[
    CASE WHEN pol.months IS NULL THEN 'no_decided_retention_period' END,
    CASE WHEN cu.id IS NULL THEN 'customer_unresolved' END,
    CASE WHEN cu.legal_hold THEN 'legal_hold' END,
    CASE WHEN cu.restricted THEN 'processing_restriction_active' END,
    CASE WHEN n.billing_status IN ('pending_match', 'billable', 'blocked', 'conflict') THEN 'pending_invoicing' END,
    -- Fakturerat/fakturaunderlag: kräver återskapbart underlag (kvantitet + ögonblicksbild).
    CASE WHEN (n.billing_status IN ('invoiced', 'credited')
               OR EXISTS (SELECT FROM public.billing_underlay_items b WHERE b.company_id = p_company_id
                          AND (b.source_normalized_metering_value_id = n.id OR b.meter_value_id = n.id)))
           AND NOT EXISTS (SELECT FROM public.billing_underlay_items b WHERE b.company_id = p_company_id
                          AND (b.source_normalized_metering_value_id = n.id OR b.meter_value_id = n.id)
                          AND b.quantity IS NOT NULL AND (b.snapshot_line_hash IS NOT NULL OR b.legal_snapshot_ref IS NOT NULL))
         THEN 'invoice_not_reconstructable' END,
    -- Värden och versioner i rättelsekedjor.
    CASE WHEN EXISTS (SELECT FROM public.billing_adjustment_cases a WHERE a.company_id = p_company_id AND a.source_normalized_metering_value_id = n.id)
           OR EXISTS (SELECT FROM gridex_billing_source.correction_journal j WHERE j.previous_normalized_value_id = n.id OR j.new_normalized_value_id = n.id)
           OR EXISTS (SELECT FROM gridex_e66_intake.mixed_billing_correction_holds h WHERE h.previous_normalized_value_id = n.id OR h.new_normalized_value_id = n.id)
           OR EXISTS (SELECT FROM public.normalized_metering_values v WHERE v.company_id = p_company_id AND v.id <> n.id
                      AND v.source_metering_value_id IS NOT NULL AND v.source_metering_value_id = n.source_metering_value_id
                      AND EXISTS (SELECT FROM public.billing_adjustment_cases a2 WHERE a2.company_id = p_company_id
                                  AND a2.source_normalized_metering_value_id = v.id AND a2.status NOT IN ('completed', 'rejected')))
         THEN 'correction_basis' END,
    CASE WHEN EXISTS (SELECT FROM gridex_e66_metering_stage.effects e WHERE e.normalized_id = n.id)
         THEN 'statutory_reporting_basis' END,
    CASE WHEN pol.months IS NOT NULL AND n.period_end + make_interval(months => pol.months) > now()
         THEN 'within_retention_period' END
  ]::text[], NULL) AS reasons
  FROM public.normalized_metering_values n
  LEFT JOIN cust cu ON cu.id = n.customer_id
  CROSS JOIN pol WHERE pol.category = 'normalized_metering_values'
    AND n.company_id = p_company_id AND 'normalized_metering_values' = ANY (p_categories)
), att AS (
  -- Samma gemensamma prövning som GDPR-raderingen använder.
  SELECT 'customer_case_attachments'::text AS category, a.id, a.customer_id,
    ARRAY(SELECT jsonb_array_elements_text(public.gridex_case_attachment_retention_decision_v1(p_company_id, a.id, 'purge')->'reason_codes')) AS reasons
  FROM public.customer_case_attachments a
  WHERE a.company_id = p_company_id AND 'customer_case_attachments' = ANY (p_categories)
)
SELECT category, id, customer_id, reasons FROM mm
UNION ALL SELECT category, id, customer_id, reasons FROM nmv
UNION ALL SELECT category, id, customer_id, reasons FROM att
$fn$;
REVOKE ALL ON FUNCTION public.gridex_customer_data_purge_candidates_v1(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_set_case_attachment_retention_class_v1(
  p_company_id uuid, p_actor_user_id uuid, p_attachment_id uuid, p_retention_class text,
  p_bookkeeping_event_date date, p_fiscal_year_end date, p_voucher_reference text, p_voucher_id uuid, p_rationale text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE previous text;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'customer_data_purge_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.customer_case_attachments a WHERE a.id = p_attachment_id AND a.company_id = p_company_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer_data_purge_attachment_not_found' USING ERRCODE = '42501'; END IF;
  SELECT retention_class INTO previous FROM public.customer_case_attachment_retention_classes
  WHERE attachment_id = p_attachment_id AND company_id = p_company_id FOR UPDATE;
  INSERT INTO public.customer_case_attachment_retention_classes
    (attachment_id, company_id, retention_class, bookkeeping_event_date, fiscal_year_end, voucher_reference, voucher_id, rationale, classified_by)
  VALUES (p_attachment_id, p_company_id, p_retention_class, p_bookkeeping_event_date, p_fiscal_year_end, p_voucher_reference, p_voucher_id,
    p_rationale, p_actor_user_id)
  ON CONFLICT (attachment_id) DO UPDATE SET retention_class = excluded.retention_class,
    bookkeeping_event_date = excluded.bookkeeping_event_date, fiscal_year_end = excluded.fiscal_year_end,
    voucher_reference = excluded.voucher_reference, voucher_id = excluded.voucher_id,
    rationale = excluded.rationale, classified_by = excluded.classified_by, classified_at = now()
  WHERE public.customer_case_attachment_retention_classes.company_id = p_company_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_case_attachment', p_attachment_id::text, 'customer_data.attachment_retention_classified',
    jsonb_build_object('retention_class', p_retention_class, 'previous_retention_class', previous,
      'bookkeeping_event_date', p_bookkeeping_event_date, 'fiscal_year_end', p_fiscal_year_end,
      'voucher_reference', p_voucher_reference, 'voucher_id', p_voucher_id));
  RETURN jsonb_build_object('attachment_id', p_attachment_id, 'retention_class', p_retention_class);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_set_case_attachment_retention_class_v1(uuid, uuid, uuid, text, date, date, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_set_case_attachment_retention_class_v1(uuid, uuid, uuid, text, date, date, text, uuid, text) TO service_role;

CREATE FUNCTION public.gridex_record_case_attachment_archive_copy_v1(
  p_company_id uuid, p_actor_user_id uuid, p_attachment_id uuid, p_archive_path text, p_computed_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE a public.customer_case_attachments%rowtype; o record;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'customer_data_purge_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM public.customer_case_attachments WHERE id = p_attachment_id AND company_id = p_company_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer_data_purge_attachment_not_found' USING ERRCODE = '42501'; END IF;
  -- Arkivet ligger i systemets arkivbucket, under detta bolags prefix.
  IF p_archive_path IS NULL OR length(p_archive_path) NOT BETWEEN 38 AND 500 OR left(p_archive_path, 37) <> p_company_id::text || '/'
     OR p_archive_path ~ '(^|/)\.{1,2}(/|$)' OR p_archive_path ~ '//' THEN
    RAISE EXCEPTION 'customer_data_purge_archive_path_outside_company' USING ERRCODE = '42501';
  END IF;
  -- Objektet måste finnas i lagringen; storleken jämförs av systemet.
  SELECT x.id, x.updated_at, x.metadata->>'size' AS size INTO o FROM storage.objects x
  WHERE x.bucket_id = 'customer-attachment-archive' AND x.name = p_archive_path;
  IF NOT FOUND OR o.id IS NULL OR o.updated_at IS NULL THEN
    RAISE EXCEPTION 'customer_data_purge_archive_object_missing' USING ERRCODE = '55000';
  END IF;
  IF coalesce(o.size, '') !~ '^[0-9]{1,12}$' OR o.size::bigint <> a.byte_size THEN
    RAISE EXCEPTION 'customer_data_purge_archive_copy_size_mismatch' USING ERRCODE = '22023';
  END IF;
  -- p_computed_sha256 är beräknad av serverkoden ur det nedladdade arkivobjektet.
  IF p_computed_sha256 IS NULL OR p_computed_sha256 !~ '^[0-9a-f]{64}$' OR p_computed_sha256 IS DISTINCT FROM a.sha256 THEN
    RAISE EXCEPTION 'customer_data_purge_archive_copy_hash_mismatch' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.customer_case_attachment_archive_copies (attachment_id, company_id, archive_bucket, archive_path, storage_object_id,
    object_updated_at, content_sha256, verified_by)
  VALUES (p_attachment_id, p_company_id, 'customer-attachment-archive', p_archive_path, o.id, o.updated_at, p_computed_sha256, p_actor_user_id)
  ON CONFLICT (attachment_id) DO UPDATE SET archive_path = excluded.archive_path, storage_object_id = excluded.storage_object_id,
    object_updated_at = excluded.object_updated_at, content_sha256 = excluded.content_sha256, verified_by = excluded.verified_by,
    verified_at = now()
  WHERE public.customer_case_attachment_archive_copies.company_id = p_company_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_case_attachment', p_attachment_id::text, 'customer_data.attachment_archive_copy_verified',
    jsonb_build_object('content_sha256', p_computed_sha256, 'storage_object_id', o.id,
      'archive_path_sha256', encode(sha256(convert_to(p_archive_path, 'UTF8')), 'hex')));
  RETURN jsonb_build_object('attachment_id', p_attachment_id, 'verified', true);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_record_case_attachment_archive_copy_v1(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_case_attachment_archive_copy_v1(uuid, uuid, uuid, text, text) TO service_role;

-- Hitta räkenskapsinformation via verifikationen: klass- och arkivraderna
-- överlever att stödkopian tas bort.
CREATE FUNCTION public.gridex_find_case_attachments_by_voucher_v1(p_company_id uuid, p_voucher_reference text)
RETURNS TABLE (attachment_id uuid, voucher_reference text, voucher_id uuid, bookkeeping_event_date date, fiscal_year_end date,
  retain_until date, support_copy_present boolean, archive_bucket text, archive_path text, archive_present boolean, archive_verified_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT rc.attachment_id, rc.voucher_reference, rc.voucher_id, rc.bookkeeping_event_date, rc.fiscal_year_end,
    public.gridex_bookkeeping_retention_end_v1(rc.bookkeeping_event_date, rc.fiscal_year_end),
    EXISTS (SELECT FROM public.customer_case_attachments a WHERE a.id = rc.attachment_id AND a.company_id = p_company_id),
    v.archive_bucket, v.archive_path,
    EXISTS (SELECT FROM storage.objects o WHERE o.id = v.storage_object_id AND o.bucket_id = v.archive_bucket AND o.name = v.archive_path
            AND o.updated_at = v.object_updated_at),
    v.verified_at
  FROM public.customer_case_attachment_retention_classes rc
  LEFT JOIN public.customer_case_attachment_archive_copies v ON v.attachment_id = rc.attachment_id AND v.company_id = p_company_id
  WHERE rc.company_id = p_company_id AND rc.retention_class = 'accounting_information' AND rc.voucher_reference = p_voucher_reference
  ORDER BY rc.attachment_id
$fn$;
REVOKE ALL ON FUNCTION public.gridex_find_case_attachments_by_voucher_v1(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_find_case_attachments_by_voucher_v1(uuid, text) TO service_role;

CREATE FUNCTION public.gridex_set_customer_data_purge_policy_v1(
  p_company_id uuid, p_actor_user_id uuid, p_category text, p_actor_role text, p_retention_months integer, p_source text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE default_months integer; previous integer;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'customer_data_purge_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  SELECT retention_months INTO default_months FROM public.customer_data_purge_policies
  WHERE company_id IS NULL AND actor_role IS NULL AND category = p_category;
  IF default_months IS NULL OR p_retention_months IS NULL OR p_retention_months < default_months THEN
    RAISE EXCEPTION 'customer_data_purge_override_shorter_than_default' USING ERRCODE = '22023';
  END IF;
  SELECT retention_months INTO previous FROM public.customer_data_purge_policies
  WHERE company_id = p_company_id AND category = p_category AND actor_role IS NOT DISTINCT FROM p_actor_role FOR UPDATE;
  IF previous IS NULL THEN
    INSERT INTO public.customer_data_purge_policies (company_id, category, actor_role, retention_months, basis, source, decided_by)
    SELECT p_company_id, p_category, p_actor_role, p_retention_months, d.basis, p_source, p_actor_user_id
    FROM public.customer_data_purge_policies d WHERE d.company_id IS NULL AND d.actor_role IS NULL AND d.category = p_category;
  ELSE
    UPDATE public.customer_data_purge_policies SET retention_months = p_retention_months, source = p_source,
      decided_by = p_actor_user_id, decided_at = now()
    WHERE company_id = p_company_id AND category = p_category AND actor_role IS NOT DISTINCT FROM p_actor_role;
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_data_purge_policy', p_company_id::text, 'customer_data.purge_policy_set',
    jsonb_build_object('category', p_category, 'actor_role', p_actor_role, 'retention_months', p_retention_months,
      'previous_retention_months', previous, 'source', p_source));
  RETURN jsonb_build_object('category', p_category, 'actor_role', p_actor_role, 'retention_months', p_retention_months);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_set_customer_data_purge_policy_v1(uuid, uuid, text, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_set_customer_data_purge_policy_v1(uuid, uuid, text, text, integer, text) TO service_role;

CREATE FUNCTION public.gridex_purge_customer_derived_data_v1(
  p_company_id uuid, p_actor_user_id uuid, p_categories text[], p_dry_run boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  run_id uuid := gen_random_uuid();
  cat text;
  ids uuid[];
  affected integer;
  summary jsonb := '[]'::jsonb;
  records jsonb;
BEGIN
  IF p_company_id IS NULL OR p_dry_run IS NULL OR p_categories IS NULL OR cardinality(p_categories) = 0
     OR NOT p_categories <@ ARRAY['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments'] THEN
    RAISE EXCEPTION 'customer_data_purge_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies WHERE id = p_company_id) THEN
    RAISE EXCEPTION 'customer_data_purge_company_not_found' USING ERRCODE = '42501';
  END IF;

  IF p_dry_run THEN
    -- Ren läsning: inga raderingar, ingen kö, ingen audit-rad.
    SELECT coalesce(jsonb_agg(jsonb_build_object('category', c.category, 'decision', c.decision,
             'reason_code', c.reason_code, 'records', c.n) ORDER BY c.category, c.decision, c.reason_code), '[]'::jsonb)
    INTO summary FROM (
      SELECT x.category, CASE WHEN cardinality(x.reason_codes) = 0 THEN 'would_purge' ELSE 'blocked' END AS decision,
             coalesce(x.reason_codes[1], 'eligible') AS reason_code, count(*) AS n
      FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, p_categories) x GROUP BY 1, 2, 3) c;
    SELECT coalesce(jsonb_agg(jsonb_build_object('category', x.category, 'record_id', x.record_id,
             'decision', CASE WHEN cardinality(x.reason_codes) = 0 THEN 'would_purge' ELSE 'blocked' END,
             'reason_codes', to_jsonb(x.reason_codes)) ORDER BY x.category, x.record_id), '[]'::jsonb)
    INTO records FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, p_categories) x;
    RETURN jsonb_build_object('mode', 'dry_run', 'company_id', p_company_id, 'summary', summary, 'records', records);
  END IF;

  IF p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'customer_data_purge_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('customer_data_purge:' || p_company_id::text, 0));

  FOREACH cat IN ARRAY ARRAY['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments'] LOOP
    CONTINUE WHEN NOT cat = ANY (p_categories);
    SELECT coalesce(array_agg(x.record_id ORDER BY x.record_id), '{}') INTO ids
    FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, ARRAY[cat]) x WHERE cardinality(x.reason_codes) = 0;
    affected := 0;
    IF cat = 'customer_monthly_metrics' AND cardinality(ids) > 0 THEN
      DELETE FROM public.customer_monthly_metrics WHERE company_id = p_company_id AND id = ANY (ids);
      GET DIAGNOSTICS affected = ROW_COUNT;
    ELSIF cat = 'normalized_metering_values' AND cardinality(ids) > 0 THEN
      DELETE FROM public.normalized_metering_values WHERE company_id = p_company_id AND id = ANY (ids);
      GET DIAGNOSTICS affected = ROW_COUNT;
    ELSIF cat = 'customer_case_attachments' AND cardinality(ids) > 0 THEN
      -- Bilageraden behålls tills filjobbet verifierat att objektet är borta.
      INSERT INTO public.customer_data_purge_storage_queue (company_id, customer_id, run_id, source_table, source_id, bucket, storage_path, path_sha256)
      SELECT a.company_id, a.customer_id, run_id, 'customer_case_attachments', a.id, 'support-case-attachments', a.storage_path,
             encode(sha256(convert_to(a.storage_path, 'UTF8')), 'hex')
      FROM public.customer_case_attachments a WHERE a.company_id = p_company_id AND a.id = ANY (ids)
      ON CONFLICT (company_id, source_table, source_id) DO NOTHING;
      GET DIAGNOSTICS affected = ROW_COUNT;
    END IF;
    IF affected > 0 THEN
      INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
      VALUES (p_company_id, p_actor_user_id, 'customer_data_purge_run', run_id::text,
        CASE WHEN cat = 'customer_case_attachments' THEN 'customer_data.file_purge_queued' ELSE 'customer_data.purged' END,
        jsonb_build_object('category', cat, 'count', affected,
          'record_ids_sha256', encode(sha256(convert_to(array_to_string(ids, ','), 'UTF8')), 'hex'),
          'retention_months', public.gridex_customer_data_purge_retention_months_v1(p_company_id, cat)));
    END IF;
    summary := summary || jsonb_build_object('category', cat,
      CASE WHEN cat = 'customer_case_attachments' THEN 'queued' ELSE 'purged' END, affected);
  END LOOP;
  RETURN jsonb_build_object('mode', 'execute', 'company_id', p_company_id, 'run_id', run_id, 'summary', summary);
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_purge_customer_derived_data_v1(uuid, uuid, text[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_purge_customer_derived_data_v1(uuid, uuid, text[], boolean) TO service_role;

-- Filjobbet: kö per bolag (läser bara).
CREATE FUNCTION public.gridex_customer_data_purge_file_queue_v1(p_company_id uuid, p_max_attempts integer)
RETURNS TABLE (queue_id uuid, bucket text, storage_path text, path_sha256 text, attempts integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT q.id, q.bucket, q.storage_path, q.path_sha256, q.attempts FROM public.customer_data_purge_storage_queue q
  WHERE q.company_id = p_company_id
    AND (q.status IN ('pending', 'failed') OR q.status = 'deleting' AND q.lease_expires_at <= now()) AND q.attempts < greatest(p_max_attempts, 1)
  ORDER BY q.created_at, q.id
$fn$;
REVOKE ALL ON FUNCTION public.gridex_customer_data_purge_file_queue_v1(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_data_purge_file_queue_v1(uuid, integer) TO service_role;

-- Omprövning precis före borttagning (läser bara): alla gallringsregler för
-- bilagan med aktuell policy + aktiva referenser till samma lagringsobjekt.
CREATE FUNCTION public.gridex_customer_data_purge_file_recheck_v1(p_company_id uuid, p_queue_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE q public.customer_data_purge_storage_queue%rowtype; reasons text[];
BEGIN
  SELECT * INTO q FROM public.customer_data_purge_storage_queue WHERE id = p_queue_id AND company_id = p_company_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('decision', 'blocked', 'reason_codes', jsonb_build_array('queue_item_not_found')); END IF;
  IF q.status = 'deleted' THEN RETURN jsonb_build_object('decision', 'already_deleted', 'reason_codes', '[]'::jsonb); END IF;
  IF NOT EXISTS (SELECT FROM public.customer_case_attachments a WHERE a.id = q.source_id AND a.company_id = p_company_id
                 AND a.storage_path = q.storage_path) THEN
    reasons := ARRAY['source_record_changed_or_missing'];
  ELSE
    SELECT x.reason_codes INTO reasons FROM public.gridex_customer_data_purge_candidates_v1(p_company_id, ARRAY['customer_case_attachments']) x
    WHERE x.record_id = q.source_id;
  END IF;
  IF EXISTS (SELECT FROM public.customer_case_attachments a WHERE a.storage_path = q.storage_path AND a.id <> q.source_id)
     OR EXISTS (SELECT FROM public.customer_documents d WHERE coalesce(d.storage_bucket, q.bucket) = q.bucket
                AND (d.file_path = q.storage_path OR d.storage_key = q.storage_path)) THEN
    reasons := coalesce(reasons, '{}'::text[]) || 'active_reference'::text;
  END IF;
  reasons := coalesce(reasons, ARRAY['recheck_unavailable']);
  RETURN jsonb_build_object('decision', CASE WHEN cardinality(reasons) = 0 THEN 'allowed' ELSE 'blocked' END,
    'reason_codes', to_jsonb(reasons));
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_customer_data_purge_file_recheck_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_data_purge_file_recheck_v1(uuid, uuid) TO service_role;

-- Utfall för ett köat objekt. 'deleted' kräver att storage.objects saknar
-- objektet (Supabase Storage har ingen användarexponerad versionshistorik: en
-- rad per bucket+namn) och att omprövningen fortfarande tillåter; först då tas
-- bilageraden bort och kön markeras raderad. Audit innehåller id och sökvägshash,
-- aldrig sökväg eller filinnehåll.
CREATE FUNCTION public.gridex_customer_data_purge_file_outcome_v1(
  p_company_id uuid, p_actor_user_id uuid, p_queue_id uuid, p_outcome text, p_error_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE q public.customer_data_purge_storage_queue%rowtype; recheck jsonb; status_after text; action text;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('deleted', 'blocked', 'transient_failure', 'failed')
     OR (p_error_code IS NOT NULL AND p_error_code !~ '^[a-z0-9_]{1,64}$') THEN
    RAISE EXCEPTION 'customer_data_purge_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF p_actor_user_id IS NULL
     OR NOT EXISTS (SELECT FROM public.company_memberships m WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id
                    AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'customer_data_purge_actor_not_company_member' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO q FROM public.customer_data_purge_storage_queue WHERE id = p_queue_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer_data_purge_queue_item_not_found' USING ERRCODE = '42501'; END IF;
  IF q.status = 'deleted' THEN RETURN jsonb_build_object('status', 'deleted', 'idempotent', true); END IF;
  recheck := public.gridex_customer_data_purge_file_recheck_v1(p_company_id, p_queue_id);

  IF p_outcome = 'deleted' THEN
    IF EXISTS (SELECT FROM storage.objects o WHERE o.bucket_id = q.bucket AND o.name = q.storage_path) THEN
      RAISE EXCEPTION 'customer_data_purge_file_not_verified_deleted' USING ERRCODE = '55000';
    END IF;
    IF recheck->>'decision' <> 'allowed' THEN
      -- Objektet är redan borta men regeln blockerar nu: registreras som avvikelse, raden behålls.
      UPDATE public.customer_data_purge_storage_queue SET status = 'blocked', last_error_code = 'deleted_after_block',
        blocked_reasons = ARRAY(SELECT jsonb_array_elements_text(recheck->'reason_codes')), updated_at = now() WHERE id = q.id;
      -- Operatörssynlig avvikelse: objektet togs bort under leasefönstret men en
      -- regel (t.ex. nytt legal hold/återöppnat ärende) blockerar nu.
      status_after := 'blocked'; action := 'customer_data.file_deleted_after_block';
    ELSE
      DELETE FROM public.customer_case_attachments WHERE id = q.source_id AND company_id = p_company_id;
      UPDATE public.customer_data_purge_storage_queue SET status = 'deleted', deleted_at = now(), last_error_code = NULL, lease_expires_at = NULL,
        updated_at = now() WHERE id = q.id;
      status_after := 'deleted'; action := 'customer_data.file_deleted';
    END IF;
  ELSIF p_outcome = 'blocked' THEN
    IF recheck->>'decision' = 'allowed' THEN
      RAISE EXCEPTION 'customer_data_purge_block_not_confirmed' USING ERRCODE = '55000';
    END IF;
    UPDATE public.customer_data_purge_storage_queue SET status = 'blocked', lease_expires_at = NULL,
      blocked_reasons = ARRAY(SELECT jsonb_array_elements_text(recheck->'reason_codes')), updated_at = now() WHERE id = q.id;
    status_after := 'blocked'; action := 'customer_data.file_purge_blocked';
  ELSE
    UPDATE public.customer_data_purge_storage_queue SET status = 'failed', attempts = attempts + 1, lease_expires_at = NULL,
      last_error_code = coalesce(p_error_code, p_outcome), updated_at = now() WHERE id = q.id;
    status_after := 'failed'; action := 'customer_data.file_purge_failed';
  END IF;

  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_data_purge_file', q.id::text, action,
    jsonb_build_object('queue_id', q.id, 'source_table', q.source_table, 'source_id', q.source_id, 'bucket', q.bucket,
      'path_sha256', q.path_sha256, 'outcome', p_outcome, 'error_code', p_error_code, 'reason_codes', recheck->'reason_codes'));
  RETURN jsonb_build_object('status', status_after, 'reason_codes', recheck->'reason_codes');
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_customer_data_purge_file_outcome_v1(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_data_purge_file_outcome_v1(uuid, uuid, uuid, text, text) TO service_role;


-- Claim/lease före Storage-borttagning: omprövar under radlås (FOR UPDATE) och
-- sätter status 'deleting' med kort lease. Endast en arbetare åt gången; en
-- utgången lease kan tas om. Kvarvarande fönster = tiden mellan claim och
-- Storage-anropet (högst leasetiden); en regel som börjar gälla där upptäcks
-- efter borttagningen och loggas som customer_data.file_deleted_after_block.
CREATE FUNCTION public.gridex_customer_data_purge_file_claim_v1(p_company_id uuid, p_queue_id uuid, p_lease_seconds integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE q public.customer_data_purge_storage_queue%rowtype; recheck jsonb;
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'customer_data_purge_invalid_arguments' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO q FROM public.customer_data_purge_storage_queue WHERE id = p_queue_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('decision', 'blocked', 'reason_codes', jsonb_build_array('queue_item_not_found')); END IF;
  IF q.status = 'deleted' THEN RETURN jsonb_build_object('decision', 'already_deleted', 'reason_codes', '[]'::jsonb); END IF;
  IF q.status = 'blocked' OR q.status = 'deleting' AND q.lease_expires_at > now() THEN
    RETURN jsonb_build_object('decision', 'blocked', 'reason_codes', jsonb_build_array(CASE WHEN q.status = 'blocked' THEN 'already_blocked' ELSE 'claimed_by_other_worker' END));
  END IF;
  -- Lås kundraden så att legal hold/begränsning inte kan ändras mitt i omprövningen.
  PERFORM 1 FROM public.customers c WHERE c.id = q.customer_id AND c.company_id = p_company_id FOR SHARE;
  PERFORM 1 FROM public.customer_case_attachments a JOIN public.customer_cases cc ON cc.id = a.customer_case_id
    WHERE a.id = q.source_id AND a.company_id = p_company_id FOR SHARE;
  recheck := public.gridex_customer_data_purge_file_recheck_v1(p_company_id, p_queue_id);
  IF recheck->>'decision' = 'allowed' THEN
    UPDATE public.customer_data_purge_storage_queue SET status = 'deleting',
      lease_expires_at = now() + make_interval(secs => p_lease_seconds), updated_at = now() WHERE id = q.id;
  END IF;
  RETURN recheck;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_customer_data_purge_file_claim_v1(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_data_purge_file_claim_v1(uuid, uuid, integer) TO service_role;

COMMIT;
