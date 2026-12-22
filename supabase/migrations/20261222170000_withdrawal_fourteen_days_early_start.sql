-- Ånger och tidig start (ägarbeslut 2026-12-19, samlad åtgärdsplan 8.1).
-- Framåtmigrering; inga tidigare migreringar ändras.
--
-- 1. Ångerrätten gäller alltid 14 dagar från tecknandet, för konsumenter och
--    för enskild firma. public.gridex_customer_withdrawal_right_v1 avgör vem
--    som har rätten: customer_type 'private' (konsument) eller 'business' vars
--    organisationsnummer är ägarens personnummer (enskild firma; samma
--    normalisering som gridex_normalize_swedish_identity och
--    normalizeSwedishIdentityNumber i lib/validation/customerFields.ts). Ett
--    aktiebolag eller annan juridisk person (tredje siffran >= 2) och en
--    förening har ingen ångerrätt. En företagskund utan läsbart
--    organisationsnummer får ingen rätt (stängt läge, rapporteras).
-- 2. Signeringsfunktionerna sparar bara ångerfristen för konsumenter med
--    ångerinformation i villkorspaketet. Triggern
--    customer_contracts_withdrawal_deadline_tg sätter
--    withdrawal_deadline_at = slutet av dag 14 (svensk tid) när ett
--    distansavtal blir signerat utan frist och kunden har ångerrätt, så att
--    enskild firma får samma frist. Funktionerna själva ändras inte (deras
--    kroppar är låsta av revisionsregistret). Helgförskjutningen görs som
--    tidigare vid visning och beslut (withdrawalLastDay*, lag 1930:173).
-- 3. Tidig start (lag 2005:59 2 kap. 15 §): kundens val vid signeringen sparas
--    som oföränderligt bevis i customer_contract_evidence (evidence_type
--    'signing_early_start_choice_v1') med tid, textversion och
--    signeringsförsök, av public.gridex_record_signing_early_start_choice_v1.
--    Bara valet för det försök som signerades, sparat före signeringen, räknas.
-- 4. Rättning efter parallella migreringar: 20261219160000 ersatte listan över
--    tillåtna detaljnycklar utan de nycklar 20261219100000 lade till för en
--    ånger i portalen (receivedAt, receivedOn, ...), så varje portalånger
--    stoppades med customer_legal_details_not_minimal. Den återskapade också
--    dygnsindexet för ånger, medan 20261219100000:s index v2 fortfarande gav
--    samtycken en dygnsnyckel. Listan blir unionen av båda, och indexen får
--    de villkor båda migreringarna avsåg.
-- 5. Personalens ångerregistrering (gridex_register_contract_withdrawal_case_v1)
--    öppnade ett andra ångerärende när kunden redan ångrat i portalen. Ett nytt
--    ärende från den registreringen nekas nu med contract_withdrawal_case_already_open
--    när avtalet redan har ett öppet ångerärende; personalen fortsätter i det
--    ärendet. (Funktionens kropp är låst av revisionsregistret och anroparen
--    kräver att ärendet har avsiktens id, så en koppling till det öppna ärendet
--    kräver en egen ändring av funktionen, registret och anroparen.)
-- 6. Lagrade standardmallar för avtalsbekräftelse och ångerinformation som
--    fortfarande är exakt en tidigare standardtext får den nya texten (ingen
--    teknisk referens, rubriken "Villkor och information:", 14 dagar). Egna
--    texter ändras inte. Samma sak för inbjudan till signering
--    (contract.signature_requested): knappen heter "Teckna elavtal med betalningsskyldighet" (AVT-095).

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- 4. Tillåtna detaljnycklar: unionen av 20261219100000 och 20261219160000.
CREATE OR REPLACE FUNCTION public.gridex_customer_legal_allowed_keys_v1(p_kind text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $body$
  SELECT CASE p_kind
    WHEN 'withdrawal_request' THEN ARRAY['receiptReference','channel','earlyStartRequested','compensationOre','withinDeadline',
      'receivedAt','receivedOn','lastWithdrawalDay','deadlineBasis','actualSupplyStarted','customerCaseId']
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
REVOKE ALL ON FUNCTION public.gridex_customer_legal_allowed_keys_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_legal_allowed_keys_v1(text) TO service_role;

-- 4. Dygnsnyckeln gäller varken avtalsbundna ångrar (en öppen per avtal,
--    customer_legal_records_open_withdrawal_uidx) eller samtycken (egen
--    bevisidentitet, customer_legal_records_dynamic_consent_evidence_uidx).
DROP INDEX IF EXISTS public.customer_legal_records_identity_uidx;
DROP INDEX IF EXISTS public.customer_legal_records_identity_v2_uidx;
CREATE UNIQUE INDEX customer_legal_records_identity_v2_uidx
  ON public.customer_legal_records (company_id, kind, customer_id, coalesce(contract_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(metering_point_id, '00000000-0000-0000-0000-000000000000'::uuid), occurred_on,
    -- Same segment identity as 20261220000300: two watches of one day differ by supply period and watch window.
    (CASE WHEN kind = 'preliminary_billing_watch' THEN coalesce(details->>'supplyPeriodId', '') ELSE '' END),
    (CASE WHEN kind = 'preliminary_billing_watch' THEN coalesce(details->>'watchStart', '') ELSE '' END),
    (CASE WHEN kind = 'preliminary_billing_watch' THEN coalesce(details->>'watchEnd', '') ELSE '' END))
  WHERE (kind <> 'withdrawal_request' OR contract_id IS NULL) AND kind <> 'dynamic_price_consent';

-- 1. Vem har ångerrätt: 'consumer', 'sole_trader' eller NULL.
CREATE OR REPLACE FUNCTION public.gridex_customer_withdrawal_right_v1(p_customer_type text, p_org_number text, p_today date)
RETURNS text LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_identity text;
BEGIN
  IF p_customer_type = 'private' THEN RETURN 'consumer'; END IF;
  IF p_customer_type IS DISTINCT FROM 'business' THEN RETURN NULL; END IF;
  v_identity := public.gridex_normalize_swedish_identity(p_org_number, 'organization', p_today);
  -- A legal person's number has a third digit >= 2; a sole trader's is a birth month (0 or 1).
  IF v_identity ~ '^[0-9]{10}$' AND substr(v_identity, 3, 1) IN ('0', '1') THEN RETURN 'sole_trader'; END IF;
  RETURN NULL;
END
$body$;
REVOKE ALL ON FUNCTION public.gridex_customer_withdrawal_right_v1(text, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_withdrawal_right_v1(text, text, date) TO service_role;
COMMENT ON FUNCTION public.gridex_customer_withdrawal_right_v1(text, text, date) IS
  'Ångerrätt (ägarbeslut 2026-12-19): consumer för privatkund, sole_trader för företagskund med enskild firma (organisationsnumret är ägarens personnummer), annars NULL. Tvilling: customerWithdrawalRight i lib/customer-legal/portalWithdrawal.ts.';

-- 2. Fjorton dagar från tecknandet även för enskild firma.
CREATE OR REPLACE FUNCTION public.gridex_contract_withdrawal_deadline_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_customer record;
  v_day date;
BEGIN
  IF NEW.signed_at IS NULL OR NEW.withdrawal_deadline_at IS NOT NULL OR NEW.is_distance_agreement IS NOT TRUE
     OR (TG_OP = 'UPDATE' AND OLD.signed_at IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  -- Only the contract's own customer in the same company is read.
  SELECT c.customer_type, c.org_number INTO v_customer
    FROM public.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  v_day := (NEW.signed_at AT TIME ZONE 'Europe/Stockholm')::date;
  IF public.gridex_customer_withdrawal_right_v1(v_customer.customer_type, v_customer.org_number, v_day) IS NULL THEN
    RETURN NEW;
  END IF;
  -- The end of Swedish day 14, as the signing functions store it for consumers.
  NEW.withdrawal_deadline_at := ((v_day + 15)::timestamp AT TIME ZONE 'Europe/Stockholm')
    - interval '1 microsecond';
  RETURN NEW;
END
$body$;
REVOKE ALL ON FUNCTION public.gridex_contract_withdrawal_deadline_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS customer_contracts_withdrawal_deadline_tg ON public.customer_contracts;
CREATE TRIGGER customer_contracts_withdrawal_deadline_tg
  BEFORE INSERT OR UPDATE OF signed_at ON public.customer_contracts
  FOR EACH ROW EXECUTE FUNCTION public.gridex_contract_withdrawal_deadline_v1();

-- 3. Kundens val om tidig start vid signeringen, bundet till försöket.
CREATE OR REPLACE FUNCTION public.gridex_record_signing_early_start_choice_v1(
  p_token_hash text,
  p_requested boolean,
  p_text_version text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_request record;
  v_contract record;
  v_captured_at timestamptz;
  v_snapshot jsonb;
  v_id uuid;
BEGIN
  IF coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' OR p_requested IS NULL
     OR coalesce(p_text_version, '') !~ '^[a-z0-9-]{3,60}\+sha256:[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'early_start_choice_invalid_input' USING ERRCODE = '22023';
  END IF;
  -- The same row lock as the signing, so a choice and the signing are serial.
  SELECT r.id, r.company_id, r.customer_id, r.customer_contract_id, r.used_at, r.revoked_at, r.expires_at INTO v_request
    FROM public.customer_contract_signature_requests r WHERE r.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'signature_link_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_request.used_at IS NOT NULL THEN RAISE EXCEPTION 'signature_link_already_used' USING ERRCODE = '55000'; END IF;
  IF v_request.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'signature_link_revoked' USING ERRCODE = '55000'; END IF;
  IF v_request.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'signature_link_expired' USING ERRCODE = '55000'; END IF;
  SELECT c.id, c.status, c.signed_at INTO v_contract
    FROM public.customer_contracts c
   WHERE c.id = v_request.customer_contract_id AND c.company_id = v_request.company_id AND c.customer_id = v_request.customer_id;
  IF NOT FOUND OR v_contract.status IS DISTINCT FROM 'pending_signature' OR v_contract.signed_at IS NOT NULL THEN
    RAISE EXCEPTION 'contract_not_pending_signature' USING ERRCODE = '23514';
  END IF;
  v_captured_at := clock_timestamp();
  v_snapshot := jsonb_build_object(
    'schema', 'gridex_signing_early_start_choice_v1', 'company_id', v_request.company_id, 'customer_id', v_request.customer_id,
    'contract_id', v_request.customer_contract_id, 'signature_request_id', v_request.id, 'requested', p_requested,
    'text_version', p_text_version, 'captured_at', to_char(v_captured_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
  INSERT INTO public.customer_contract_evidence (company_id, customer_contract_id, evidence_type, evidence_snapshot, evidence_sha256, captured_at)
  VALUES (v_request.company_id, v_request.customer_contract_id, 'signing_early_start_choice_v1', v_snapshot,
    encode(sha256(convert_to(v_snapshot::text, 'UTF8')), 'hex'), v_captured_at)
  RETURNING id INTO v_id;
  RETURN v_snapshot || jsonb_build_object('evidence_id', v_id);
END
$body$;
REVOKE ALL ON FUNCTION public.gridex_record_signing_early_start_choice_v1(text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_signing_early_start_choice_v1(text, boolean, text) TO service_role;

-- 5. Högst ett öppet ångerärende per avtal från personalens registrering.
CREATE OR REPLACE FUNCTION public.gridex_contract_withdrawal_single_open_case_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
BEGIN
  IF NEW.source IS DISTINCT FROM 'customer_card_contract_withdrawal_v1' OR NEW.case_type IS DISTINCT FROM 'withdrawal'
     OR NEW.customer_contract_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_cases w
              WHERE w.company_id = NEW.company_id AND w.customer_contract_id = NEW.customer_contract_id
                AND w.case_type = 'withdrawal' AND w.status NOT IN ('resolved', 'cancelled', 'closed')) THEN
    RAISE EXCEPTION 'contract_withdrawal_case_already_open' USING ERRCODE = '23505',
      HINT = 'Avtalet har redan ett öppet ångerärende. Fortsätt i det ärendet.';
  END IF;
  RETURN NEW;
END
$body$;
REVOKE ALL ON FUNCTION public.gridex_contract_withdrawal_single_open_case_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS customer_cases_withdrawal_single_open_tg ON public.customer_cases;
CREATE TRIGGER customer_cases_withdrawal_single_open_tg
  BEFORE INSERT ON public.customer_cases
  FOR EACH ROW EXECUTE FUNCTION public.gridex_contract_withdrawal_single_open_case_v1();

-- Kundtexter i lagrade standardmallar: en bolagsrad som fortfarande är exakt en
-- tidigare standardtext får den nya (ingen teknisk referens, rubriken "Villkor och
-- information:", ångerrätten 14 dagar från tecknandet). Egna texter ändras inte.
UPDATE public.company_email_templates t
   SET body_html = $tpl$<p>Hej {{customer_name}},</p><p>Ditt avtal {{contract_name}} hos {{company_name}} är tecknat.</p><p>Avtalsnummer: {{contract_number}}.<br>Kundnummer: {{customer_number}}.<br>Tecknat: {{signed_at}}.<br>Önskat startdatum: {{start_date}}.</p><p>Pris: {{price_summary}}</p><p>Villkor och information: {{legal_versions_summary}}</p><p>{{agreement_pdf_note}}</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$,
       body_text = $tpl$Hej {{customer_name}}, ditt avtal {{contract_name}} hos {{company_name}} är tecknat. Avtalsnummer: {{contract_number}}. Kundnummer: {{customer_number}}. Tecknat: {{signed_at}}. Önskat startdatum: {{start_date}}. Pris: {{price_summary}}. Villkor och information: {{legal_versions_summary}}. {{agreement_pdf_note}}$tpl$,
       updated_at = now()
 WHERE t.template_key = 'contract.confirmation_sent'
   AND ((t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Ditt avtal {{contract_name}} hos {{company_name}} är tecknat.</p><p>Avtalsnummer: {{contract_number}}.<br>Kundnummer: {{customer_number}}.<br>Tecknat: {{signed_at}}.<br>Önskat startdatum: {{start_date}}.</p><p>Pris: {{price_summary}}</p><p>Juridiska versioner: {{legal_versions_summary}}</p><p>Referens: {{offer_reference}}</p><p>{{agreement_pdf_note}}</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$ AND t.body_text IS NOT DISTINCT FROM $tpl$Hej {{customer_name}}, ditt avtal {{contract_name}} hos {{company_name}} är tecknat. Avtalsnummer: {{contract_number}}. Kundnummer: {{customer_number}}. Tecknat: {{signed_at}}. Önskat startdatum: {{start_date}}. Pris: {{price_summary}}. Juridiska versioner: {{legal_versions_summary}}. Referens: {{offer_reference}}. {{agreement_pdf_note}}$tpl$)
     OR (t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Ditt avtal {{contract_name}} hos {{company_name}} är tecknat.</p><p>Avtalsnummer: {{contract_number}}. Kundnummer: {{customer_number}}. Tecknat: {{signed_at}}. Startdatum: {{start_date}}.</p><p>Pris: {{price_summary}}</p><p>Juridiska versioner: {{legal_versions_summary}}</p><p>Referens: {{offer_reference}}</p><p>{{agreement_pdf_note}}</p>$tpl$ AND t.body_text IS NOT DISTINCT FROM $tpl$Hej {{customer_name}}, ditt avtal {{contract_name}} hos {{company_name}} är tecknat. Avtalsnummer: {{contract_number}}. Pris: {{price_summary}}. Referens: {{offer_reference}}.$tpl$));
UPDATE public.company_email_templates t
   SET body_html = $tpl$<p>Hej {{customer_name}},</p><p>Här kommer information om din ångerrätt för avtalet hos {{company_name}}.</p><p>Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det. Ångerfristen gäller till och med {{cancellation_deadline}}.</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$,
       body_text = $tpl$Hej {{customer_name}}, här kommer information om din ångerrätt för avtalet hos {{company_name}}. Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det. Ångerfristen gäller till och med {{cancellation_deadline}}.$tpl$,
       updated_at = now()
 WHERE t.template_key = 'contract.cooling_off_sent'
   AND ((t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Här kommer information om din ångerrätt för avtalet hos {{company_name}}.</p><p>Ångerfristen gäller till {{cancellation_deadline}}.</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$ AND t.body_text IS NOT DISTINCT FROM $tpl$Hej {{customer_name}}, här kommer information om din ångerrätt för avtalet hos {{company_name}}. Ångerfristen gäller till {{cancellation_deadline}}.$tpl$)
     OR (t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Här kommer information om ångerrätten för ditt avtal hos {{company_name}}.</p><p>Ångerfristen gäller till {{cancellation_deadline}}.</p><p>Frågor: {{support_email}}.</p>$tpl$ AND t.body_text IS NOT DISTINCT FROM $tpl$Hej {{customer_name}}, ångerfristen för ditt avtal hos {{company_name}} gäller till {{cancellation_deadline}}.$tpl$));

-- AVT-095 (lag 2005:59 2 kap. 9 §): the signing invitation names the button
-- "Teckna elavtal med betalningsskyldighet" and says that the customer then pays for the electricity.
-- Only a stored row that is still exactly the earlier default is updated.
UPDATE public.company_email_templates t
   SET body_html = $tpl$<p>Hej {{customer_name}},</p><p>Ditt avtal {{contract_name}} är redo att signeras hos {{company_name}}.</p><p>Avtalsnummer: {{contract_number}}.</p><p><a href="{{portal_url}}">Öppna avtalet och signera online</a></p><p>På sidan ser du den frysta pris- och villkorsversionen. För att teckna avtalet trycker du på knappen <strong>Teckna elavtal med betalningsskyldighet</strong>. Då ingår du ett avtal som innebär att du betalar för elen enligt priset och villkoren på sidan.</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$,
       body_text = $tpl$Hej {{customer_name}}, ditt avtal {{contract_name}} hos {{company_name}} är redo att signeras. Avtalsnummer: {{contract_number}}. Öppna {{portal_url}} och tryck Teckna elavtal med betalningsskyldighet. Då ingår du ett avtal som innebär att du betalar för elen enligt priset och villkoren på sidan. Frågor: {{support_email}}.$tpl$,
       updated_at = now()
 WHERE t.template_key = 'contract.signature_requested'
   AND t.body_html = $tpl$<p>Hej {{customer_name}},</p><p>Ditt avtal {{contract_name}} är redo att signeras hos {{company_name}}.</p><p>Avtalsnummer: {{contract_number}}.</p><p><a href="{{portal_url}}">Öppna avtalet och signera online</a></p><p>På sidan ser du den frysta pris- och villkorsversionen. För att signera behöver du bara trycka på knappen <strong>Signera avtal</strong>.</p><p>Har du frågor når du oss på {{support_email}}.</p>$tpl$
   AND t.body_text IS NOT DISTINCT FROM $tpl$Hej {{customer_name}}, ditt avtal {{contract_name}} hos {{company_name}} är redo att signeras. Avtalsnummer: {{contract_number}}. Öppna {{portal_url}} och tryck Signera avtal. Frågor: {{support_email}}.$tpl$;
