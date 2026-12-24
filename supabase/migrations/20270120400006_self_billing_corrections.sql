-- r4456: PF.17, NY.65, PB.08. Correction authority is internal to the
-- issuing transaction. No outbound delivery or payment is created.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Both parts of a VAT replacement retain the reference and reason alongside
-- created_by and created_at. Keep case notes out of the invoice payload.
ALTER TABLE gridex_production_settings.self_billing_documents
 ADD COLUMN corrected_document_id uuid,
 ADD COLUMN correction_reason text,
 ADD CONSTRAINT manual_correction_source FOREIGN KEY(company_id,customer_id,corrected_document_id)
   REFERENCES gridex_production_settings.self_billing_documents(company_id,customer_id,id),
 ADD CONSTRAINT manual_correction_reason CHECK(
   (corrected_document_id IS NULL)=(correction_reason IS NULL)
   AND corrected_document_id IS DISTINCT FROM id AND correction_reason ~ '[^[:space:]]');
CREATE INDEX self_billing_corrections_original ON gridex_production_settings.self_billing_documents
 (company_id,customer_id,corrected_document_id) WHERE corrected_document_id IS NOT NULL;

-- Resolve the customer's decision as of the delivery date. A withdrawal
-- is a decision too, so select the latest version before testing its choice.
DO $agreement$
DECLARE
 body text:=pg_get_functiondef('gridex_production_settings.self_billing_agreement_v1(uuid,uuid,date)'::regprocedure);
 needle text:='WHERE company_id=p_company_id AND customer_id=p_customer_id ORDER BY seq DESC LIMIT 1';
BEGIN
 IF cardinality(string_to_array(body,needle))<>2 THEN RAISE EXCEPTION 'self_billing_agreement_source_changed'; END IF;
 EXECUTE replace(body,needle,'WHERE company_id=p_company_id AND customer_id=p_customer_id AND agreed_on<=p_day ORDER BY agreed_on DESC,seq DESC LIMIT 1');
END $agreement$;

-- Reuse the locked issuer after the delivery-order VAT migration. Both
-- entry points share every scope, mandate, source, VAT and numbering check.
DO $issuer$
DECLARE
 body text;
 find_previous text;
 get_deal constant text:='deal:=gridex_production_settings.self_billing_agreement_v1(p_company_id,p_customer_id,today);';
 correction text:=$select$
 current_deal:=gridex_production_settings.self_billing_agreement_v1(p_company_id,p_customer_id,today);
 IF prior.id IS NULL THEN
   IF p_reason IS NOT NULL THEN RAISE EXCEPTION 'self_billing_original_required'; END IF;
   IF current_deal IS NULL THEN RAISE EXCEPTION 'self_billing_agreement_required'; END IF;
   deal:=gridex_production_settings.self_billing_agreement_v1(p_company_id,p_customer_id,(s.basis->>'firstDay')::date);
   IF deal IS DISTINCT FROM gridex_production_settings.self_billing_agreement_v1(
     p_company_id,p_customer_id,(s.basis->>'lastDay')::date)
   THEN RAISE EXCEPTION 'self_billing_agreement_terms_changed'; END IF;
   terms_basis:=s;
 ELSE
   -- Neither a matching number nor an unrelated statement for the same
   -- customer is sufficient. The last document and its invoice must be
   -- ancestors of this revision, for the same delivery and meter.
   WITH RECURSIVE chain(id,parent) AS (
     SELECT s.id,s.supersedes_id
     UNION
     SELECT x.id,x.supersedes_id FROM chain a
     JOIN gridex_production_settings.compensation_statements x ON x.id=a.parent
      AND x.company_id=p_company_id AND x.customer_id=p_customer_id
      AND x.metering_point_id=s.metering_point_id AND x.supply_period_id=s.supply_period_id AND x.period_month=s.period_month
   )
   SELECT d.* INTO anchor FROM gridex_production_settings.self_billing_documents d
   WHERE d.company_id=p_company_id AND d.customer_id=p_customer_id AND d.kind='invoice' AND d.number=original
     AND d.statement_id IN (SELECT id FROM chain) AND prior.id IN (SELECT id FROM chain);
   IF anchor.id IS NULL THEN RAISE EXCEPTION 'self_billing_original_required'; END IF;
   SELECT * INTO STRICT terms_basis FROM gridex_production_settings.compensation_statements x
    WHERE x.company_id=p_company_id AND x.customer_id=p_customer_id AND x.id=anchor.statement_id;
   deal:=anchor.agreement;
   IF current_deal IS NULL AND p_reason IS NULL THEN RAISE EXCEPTION 'self_billing_manual_correction_required'; END IF;
 END IF;
 IF p_electronic AND current_deal->'electronicConsent' IS DISTINCT FROM 'true'::jsonb
 THEN RAISE EXCEPTION 'self_billing_electronic_consent_required'; END IF;
$select$;
BEGIN
 SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid='public.ediel_issue_production_self_billing_v1(uuid,uuid,uuid,uuid,boolean)'::regprocedure;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'85922d10f617c49a110d3a68f38e5e9d5e8062f962292f61001290d0d01f2ea3'
 THEN RAISE EXCEPTION 'self_billing_issue_source_changed'; END IF;
 find_previous:=substring(body FROM position(' -- The last issued version' IN body)
   FOR position(' cancellation:=source' IN body)-position(' -- The last issued version' IN body));
 body:=replace(body,'DECLARE', $decl$DECLARE
 anchor gridex_production_settings.self_billing_documents;
 terms_basis gridex_production_settings.compensation_statements;
 current_deal jsonb;$decl$);
 body:=replace(body,find_previous,'');
 body:=replace(body,get_deal,find_previous||correction);
 body:=replace(body,'IF issued IS NOT NULL THEN',$replay$IF issued IS NOT NULL THEN
  IF EXISTS(SELECT FROM gridex_production_settings.self_billing_documents d
     WHERE d.company_id=p_company_id AND d.customer_id=p_customer_id AND d.statement_id=p_statement_id
      AND d.correction_reason IS DISTINCT FROM p_reason)
  THEN RAISE EXCEPTION 'self_billing_correction_reason_changed'; END IF;$replay$);
 body:=replace(body,$old$IF EXISTS (SELECT FROM jsonb_array_elements(s.result->'lines') l
   WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(source->'models') t$old$,
   $new$IF EXISTS (SELECT FROM jsonb_array_elements(terms_basis.result->'lines') l
   WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(terms_basis.basis->'models') t$new$);
 body:=replace(body,'agreement,retain_through,created_by)','agreement,retain_through,created_by,corrected_document_id,correction_reason)');
 body:=replace(body,'doc,deal,retention,p_actor_user_id);',
   'doc,deal,retention,p_actor_user_id,CASE WHEN p_reason IS NOT NULL THEN anchor.id END,p_reason);');
 EXECUTE format($create$CREATE FUNCTION gridex_production_settings.issue_with_original_v1(
   p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid,p_statement_id uuid,p_electronic boolean,p_reason text)
   RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog SET timezone TO 'UTC' AS %L$create$,body);
END $issuer$;
REVOKE ALL ON FUNCTION gridex_production_settings.issue_with_original_v1(uuid,uuid,uuid,uuid,boolean,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.ediel_issue_production_self_billing_v1(
 p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid,p_statement_id uuid,p_electronic boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
BEGIN
 RETURN gridex_production_settings.issue_with_original_v1(p_company_id,p_actor_user_id,p_customer_id,p_statement_id,p_electronic,NULL);
END $$;

CREATE FUNCTION public.ediel_correct_production_self_billing_v1(
 p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid,p_statement_id uuid,p_electronic boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
BEGIN
 IF (p_reason ~ '[^[:space:]]') IS NOT TRUE THEN RAISE EXCEPTION 'self_billing_correction_reason_required'; END IF;
 RETURN gridex_production_settings.issue_with_original_v1(p_company_id,p_actor_user_id,p_customer_id,p_statement_id,p_electronic,btrim(p_reason));
END $$;
REVOKE ALL ON FUNCTION public.ediel_correct_production_self_billing_v1(uuid,uuid,uuid,uuid,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_correct_production_self_billing_v1(uuid,uuid,uuid,uuid,boolean,text) TO service_role;
COMMIT;
