-- Rättningsplanen 2026-12-07, steg 13: kund- och lagkrav utanför Ediel
-- (ägarbeslut 2026-12-10). En tabell per bolag för utskick, samtycken,
-- bevakningar, socialnämndsunderrättelser och dödsbo/konkursbo.
-- Dataskydd: rättslig förpliktelse (GDPR art. 6.1 c) som grund; minsta data
-- (bara de nycklar som varje slag tillåter, inga fritexter om hälsa eller
-- ekonomi); RLS per bolag med RESTRICTIVE bolagsguard; revisionslogg utan
-- detaljfält; gallring enligt lagkrav via gridex_purge_customer_legal_records_v1.
-- Samma funktion gallrar onboardingens revisionsrader (steg 12) när bolaget varit
-- arkiverat i 7 år (ägarbeslut 2026-12-10: så länge bolaget är aktivt + 7 år).

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE IF NOT EXISTS public.customer_legal_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  contract_id uuid,
  metering_point_id uuid,
  kind text NOT NULL CHECK (kind IN ('withdrawal_request', 'contract_end_notice', 'dynamic_price_consent', 'terms_change_notice',
    'final_invoice_watch', 'preliminary_billing_watch', 'grid_agreement_evidence', 'social_services_notice', 'estate_case')),
  occurred_on date NOT NULL,
  due_by date,
  closed_at timestamptz,
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object' AND pg_column_size(details) < 4000),
  legal_basis text NOT NULL CHECK (length(btrim(legal_basis)) BETWEEN 3 AND 300),
  legal_hold boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS customer_legal_records_identity_uidx
  ON public.customer_legal_records (company_id, kind, customer_id, coalesce(contract_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(metering_point_id, '00000000-0000-0000-0000-000000000000'::uuid), occurred_on);
CREATE INDEX IF NOT EXISTS customer_legal_records_company_open_idx
  ON public.customer_legal_records (company_id, kind, due_by) WHERE closed_at IS NULL;

ALTER TABLE public.customer_legal_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_legal_records FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_legal_records FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.customer_legal_records TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.customer_legal_records TO service_role;
DROP POLICY IF EXISTS customer_legal_records_company_read ON public.customer_legal_records;
CREATE POLICY customer_legal_records_company_read ON public.customer_legal_records
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS customer_legal_records_company_guard ON public.customer_legal_records;
CREATE POLICY customer_legal_records_company_guard ON public.customer_legal_records
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS customer_legal_records_service ON public.customer_legal_records;
CREATE POLICY customer_legal_records_service ON public.customer_legal_records
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('customer_legal_records', 'tenant',
  'Kund- och lagkrav utanför Ediel per bolag och kund (steg 13): utskick, samtycken, bevakningar, socialnämnd, dödsbo/konkursbo; company_id NOT NULL.', NULL,
  'migration:20261212510000')
ON CONFLICT (table_name) DO NOTHING;

-- Revisionslogg: slag, datum och stängning, aldrig detaljfälten.
CREATE OR REPLACE FUNCTION public.gridex_audit_customer_legal_record_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (NEW.company_id, NEW.created_by, 'customer_legal_record', NEW.id::text, 'customer_legal_record.' || lower(TG_OP),
    jsonb_build_object('kind', NEW.kind, 'customerId', NEW.customer_id, 'occurredOn', NEW.occurred_on, 'dueBy', NEW.due_by, 'closedAt', NEW.closed_at),
    jsonb_build_object('legalBasis', NEW.legal_basis, 'step', 'rattningsplan-2026-12-07-steg-13'));
  RETURN NEW;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_audit_customer_legal_record_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS customer_legal_records_audit ON public.customer_legal_records;
CREATE TRIGGER customer_legal_records_audit AFTER INSERT OR UPDATE ON public.customer_legal_records
  FOR EACH ROW EXECUTE FUNCTION public.gridex_audit_customer_legal_record_v1();

-- Tillåtna detaljnycklar per slag (minsta data).
CREATE OR REPLACE FUNCTION public.gridex_customer_legal_allowed_keys_v1(p_kind text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $body$
  SELECT CASE p_kind
    WHEN 'withdrawal_request' THEN ARRAY['receiptReference','channel','earlyStartRequested','compensationOre','withinDeadline']
    WHEN 'contract_end_notice' THEN ARRAY['contractEndsOn','channel','noticeReference']
    WHEN 'dynamic_price_consent' THEN ARRAY['riskInformationVersion','channel']
    WHEN 'terms_change_notice' THEN ARRAY['effectiveOn','consumer','noticeReference','channel']
    WHEN 'final_invoice_watch' THEN ARRAY['supplyEndedOn','invoiceReference']
    WHEN 'preliminary_billing_watch' THEN ARRAY['firstPreliminaryPeriodStart','reductionPercent']
    WHEN 'grid_agreement_evidence' THEN ARRAY['source']
    WHEN 'social_services_notice' THEN ARRAY['municipalityCode','paymentDemandReference','paymentDemandSentOn','protectedCustomer','chosenMeasure']
    WHEN 'estate_case' THEN ARRAY['estateKind','representativeRole','representativeVerified','contractDecision','documentReference']
  END
$body$;

CREATE OR REPLACE FUNCTION public.gridex_record_customer_legal_event_v1(
  p_company_id uuid, p_kind text, p_record jsonb, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_allowed text[] := public.gridex_customer_legal_allowed_keys_v1(p_kind);
  v_details jsonb := coalesce(p_record->'details', '{}'::jsonb);
  v_customer uuid;
  v_id uuid;
BEGIN
  IF p_company_id IS NULL THEN RAISE EXCEPTION 'customer_legal_company_required' USING ERRCODE = '22023'; END IF;
  IF v_allowed IS NULL OR p_record IS NULL OR jsonb_typeof(v_details) <> 'object' THEN
    RAISE EXCEPTION 'customer_legal_invalid_input' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_details) k WHERE NOT (k = ANY (v_allowed))) THEN
    RAISE EXCEPTION 'customer_legal_details_not_minimal' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_customer := (p_record->>'customerId')::uuid;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'customer_legal_invalid_input' USING ERRCODE = '22023';
  END;
  PERFORM 1 FROM public.customers c WHERE c.id = v_customer AND c.company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'customer_legal_customer_not_in_company' USING ERRCODE = '23503'; END IF;
  IF p_kind = 'social_services_notice' AND coalesce(v_details->>'municipalityCode','') !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'customer_legal_municipality_invalid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.customer_legal_records (company_id, customer_id, contract_id, metering_point_id, kind, occurred_on, due_by, details, legal_basis, created_by)
  VALUES (p_company_id, v_customer, nullif(p_record->>'contractId','')::uuid, nullif(p_record->>'meteringPointId','')::uuid, p_kind,
    (p_record->>'occurredOn')::date, nullif(p_record->>'dueBy','')::date, v_details, p_record->>'legalBasis', p_actor_user_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$body$;

CREATE OR REPLACE FUNCTION public.gridex_close_customer_legal_record_v1(
  p_company_id uuid, p_record_id uuid, p_actor_user_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  IF p_company_id IS NULL THEN RAISE EXCEPTION 'customer_legal_company_required' USING ERRCODE = '22023'; END IF;
  UPDATE public.customer_legal_records r SET closed_at = statement_timestamp()
   WHERE r.id = p_record_id AND r.company_id = p_company_id AND r.closed_at IS NULL;
  RETURN FOUND;
END;
$body$;

-- Gallring enligt lagkrav, per bolag, med dry-run och legal hold.
-- * bokföringsunderlag (slutfaktura, preliminär fakturering): 7 år (bokföringslagen 7 kap. 2 §);
-- * dödsbo/konkursbo: 10 år efter stängning (allmän preskription, 2 § preskriptionslagen);
-- * övriga utskick, samtycken och underrättelser: 3 år efter stängning eller händelse
--   (konsumentfordringar, 2 § andra stycket preskriptionslagen); öppna samtycken och dödsbon behålls;
-- * onboardingens revisionsrader: 7 år efter att bolaget arkiverats.
CREATE OR REPLACE FUNCTION public.gridex_purge_customer_legal_records_v1(
  p_company_id uuid, p_actor_user_id uuid, p_dry_run boolean, p_now timestamptz DEFAULT statement_timestamp()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_records integer;
  v_audit integer;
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
  SELECT count(*) INTO v_audit FROM public.audit_logs a JOIN public.companies c ON c.id = a.company_id
   WHERE a.company_id = p_company_id AND a.action = 'ediel_supplier_onboarded'
     AND c.archived_at IS NOT NULL AND c.archived_at < p_now - interval '7 years';
  IF p_dry_run THEN
    RETURN jsonb_build_object('companyId', p_company_id, 'mode', 'dry_run', 'dueRecords', v_records, 'dueOnboardingAudit', v_audit, 'deletedRecords', 0, 'deletedOnboardingAudit', 0);
  END IF;
  DELETE FROM public.customer_legal_records r USING pg_temp.customer_legal_due d WHERE r.id = d.id;
  DELETE FROM public.audit_logs a USING public.companies c
   WHERE c.id = a.company_id AND a.company_id = p_company_id AND a.action = 'ediel_supplier_onboarded'
     AND c.archived_at IS NOT NULL AND c.archived_at < p_now - interval '7 years';
  IF v_records + v_audit > 0 THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'customer_legal_records', p_company_id::text, 'customer_legal_records.purged',
      jsonb_build_object('deletedRecords', v_records, 'deletedOnboardingAudit', v_audit),
      jsonb_build_object('decision', 'agarbeslut-2026-12-10', 'step', 'rattningsplan-2026-12-07-steg-13'));
  END IF;
  RETURN jsonb_build_object('companyId', p_company_id, 'mode', 'execute', 'dueRecords', v_records, 'dueOnboardingAudit', v_audit,
    'deletedRecords', v_records, 'deletedOnboardingAudit', v_audit);
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_customer_legal_allowed_keys_v1(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_record_customer_legal_event_v1(uuid, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_close_customer_legal_record_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_purge_customer_legal_records_v1(uuid, uuid, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_legal_allowed_keys_v1(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_legal_event_v1(uuid, text, jsonb, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_close_customer_legal_record_v1(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_purge_customer_legal_records_v1(uuid, uuid, boolean, timestamptz) TO service_role;
