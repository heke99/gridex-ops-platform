-- AVT-032 (P0) / AVT-033 (avtalsgranskningen 2026-12-17): samtycket till
-- dynamiskt pris är bevis bara för den risktext kunden såg, för avtalets
-- aktuella erbjudandeversion och, i onlinesigneringen, för rätt försök.
-- * En gemensam definition av dynamiskt pris i app och databas:
--   gridex_is_dynamic_price_contract_v1 = isDynamicPriceContract
--   (lib/customer-legal/obligations.ts). Tidigare täckte triggern bara
--   hourly/quarter, appen även dynamic/timpris/kvartspris och prisupplösning.
-- * Aktuell risktextversion (etikett + SHA-256 över texten) i
--   gridex_dynamic_price_risk_version_v1 = DYNAMIC_PRICE_RISK_VERSION
--   (lib/customer-legal/dynamicPriceConsent.ts). Paritetstest:
--   __tests__/dynamic-price-consent-evidence.test.ts.
-- * Triggern kräver ett öppet samtycke för samma kund och avtal med exakt
--   aktuell version, samma erbjudandeversion (contract_publication_version_id)
--   och, när signeringen sker via länk, kanal online_signing och – om samtycket
--   är bundet till ett försök – samma signature_request_id. Ett samtycke bundet
--   till ett annat (avbrutet, ersatt eller använt) försök räknas aldrig.
-- * Tillåtna detaljnycklar för samtycket: offerVersion och attemptId (minsta data).
-- * Unikheten per dag gällde även samtycken, så ett nytt samtycke samma dag för
--   en ny version gick inte att spara. Samtycken får en egen bevisidentitet.
-- Gäller nya övergångar till signed/active; redan signerade avtal påverkas inte.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_is_dynamic_price_contract_v1(p_contract_type text, p_price_resolution text DEFAULT NULL)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $body$
  SELECT coalesce(p_contract_type, '') ~* '(hourly|quarter|dynamic|timpris|kvartspris)'
      OR coalesce(p_price_resolution, '') IN ('PT15M', 'PT1H', '15min', 'hour')
$body$;

CREATE OR REPLACE FUNCTION public.gridex_dynamic_price_risk_version_v1()
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $body$
  SELECT 'dynpris-risk-2026-12+sha256:672774e4d933a764e9b1452db1d675a71ccca4e244e775dc6c619b2fab3dd8d2'::text
$body$;

CREATE OR REPLACE FUNCTION public.gridex_customer_legal_allowed_keys_v1(p_kind text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $body$
  SELECT CASE p_kind
    WHEN 'withdrawal_request' THEN ARRAY['receiptReference','channel','earlyStartRequested','compensationOre','withinDeadline']
    WHEN 'contract_end_notice' THEN ARRAY['contractEndsOn','channel','noticeReference']
    WHEN 'dynamic_price_consent' THEN ARRAY['riskInformationVersion','channel','offerVersion','attemptId']
    WHEN 'terms_change_notice' THEN ARRAY['effectiveOn','consumer','noticeReference','channel']
    WHEN 'final_invoice_watch' THEN ARRAY['supplyEndedOn','invoiceReference']
    WHEN 'preliminary_billing_watch' THEN ARRAY['firstPreliminaryPeriodStart','reductionPercent','watchStart','watchEnd','supplyPeriodId']
    WHEN 'grid_agreement_evidence' THEN ARRAY['source']
    WHEN 'social_services_notice' THEN ARRAY['municipalityCode','paymentDemandReference','paymentDemandSentOn','protectedCustomer','chosenMeasure']
    WHEN 'estate_case' THEN ARRAY['estateKind','representativeRole','representativeVerified','contractDecision','documentReference']
  END
$body$;

-- Övriga slag behåller sin identitet per dag; samtycken identifieras av beviset.
DROP INDEX IF EXISTS public.customer_legal_records_identity_uidx;
CREATE UNIQUE INDEX customer_legal_records_identity_uidx
  ON public.customer_legal_records (company_id, kind, customer_id, coalesce(contract_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(metering_point_id, '00000000-0000-0000-0000-000000000000'::uuid), occurred_on,
    -- Same segment identity as 20261220000300: two watches of one day differ by supply period and watch window.
    (CASE WHEN kind = 'preliminary_billing_watch' THEN coalesce(details->>'supplyPeriodId', '') ELSE '' END),
    (CASE WHEN kind = 'preliminary_billing_watch' THEN coalesce(details->>'watchStart', '') ELSE '' END),
    (CASE WHEN kind = 'preliminary_billing_watch' THEN coalesce(details->>'watchEnd', '') ELSE '' END))
  WHERE kind <> 'dynamic_price_consent';
CREATE UNIQUE INDEX IF NOT EXISTS customer_legal_records_dynamic_consent_evidence_uidx
  ON public.customer_legal_records (company_id, customer_id, contract_id, (details->>'riskInformationVersion'), (details->>'channel'),
    (coalesce(details->>'offerVersion', '')), (coalesce(details->>'attemptId', '')))
  WHERE kind = 'dynamic_price_consent' AND closed_at IS NULL AND (details->>'riskInformationVersion') LIKE '%+sha256:%';

CREATE OR REPLACE FUNCTION public.gridex_require_dynamic_price_consent_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  -- jsonb view of the row, so the rule does not depend on optional columns.
  v_row jsonb := to_jsonb(NEW);
  v_offer text := nullif(v_row->>'contract_publication_version_id', '');
  v_online boolean := coalesce(v_row#>>'{metadata,signature_method}', '') = 'secure_link_click';
  v_attempt text := nullif(v_row#>>'{metadata,signature_request_id}', '');
BEGIN
  IF NEW.company_id IS NULL OR coalesce(NEW.status, '') NOT IN ('signed', 'active')
     OR NOT public.gridex_is_dynamic_price_contract_v1(NEW.contract_type, v_row->>'price_resolution') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('signed', 'active') THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customer_legal_records r
                  WHERE r.company_id = NEW.company_id AND r.contract_id = NEW.id AND r.customer_id = NEW.customer_id
                    AND r.kind = 'dynamic_price_consent' AND r.closed_at IS NULL
                    AND r.details->>'riskInformationVersion' = public.gridex_dynamic_price_risk_version_v1()
                    AND (v_offer IS NULL OR r.details->>'offerVersion' = v_offer)
                    AND (NOT v_online OR (r.details->>'channel' = 'online_signing'
                         AND (NOT (r.details ? 'attemptId') OR r.details->>'attemptId' = v_attempt)))) THEN
    RAISE EXCEPTION 'dynamic_price_consent_required' USING ERRCODE = '23514',
      HINT = 'Avtal med dynamiskt elpris kräver kundens särskilda samtycke efter information om riskerna, för den risktext och det erbjudande som signeras.';
  END IF;
  RETURN NEW;
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_is_dynamic_price_contract_v1(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_dynamic_price_risk_version_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_customer_legal_allowed_keys_v1(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_require_dynamic_price_consent_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_is_dynamic_price_contract_v1(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_dynamic_price_risk_version_v1() TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_customer_legal_allowed_keys_v1(text) TO service_role;
