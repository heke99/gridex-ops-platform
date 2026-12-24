-- NY.65, NY.67, PB.08, PF.18. Här registreras endast faktiska besked.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

CREATE TABLE gridex_production_settings.self_billing_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  document_id uuid NOT NULL,
  response text NOT NULL CHECK (response IN ('accepted','objected')),
  received_on date NOT NULL CHECK (isfinite(received_on)),
  evidence_reference text NOT NULL CHECK (btrim(evidence_reference)<>''),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (company_id,customer_id,document_id)
    REFERENCES gridex_production_settings.self_billing_documents(company_id,customer_id,id)
);
CREATE INDEX self_billing_response_history ON gridex_production_settings.self_billing_responses(company_id,customer_id,document_id,seq DESC);
CREATE TRIGGER self_billing_responses_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.self_billing_responses
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER self_billing_responses_keep BEFORE TRUNCATE ON gridex_production_settings.self_billing_responses
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.immutable_v1();
ALTER TABLE gridex_production_settings.self_billing_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.self_billing_responses FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.self_billing_responses FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by) VALUES
 ('gridex_production_settings.self_billing_responses','tenant','Seller responses for an issued document and customer in one company',NULL,'migration:20270120400003')
 ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION public.ediel_record_self_billing_response_v1(p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid,
  p_document_id uuid,p_response text,p_received_on date,p_evidence_reference text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  issued date; statement_id uuid; result uuid;
  evidence text := nullif(btrim(p_evidence_reference),'');
BEGIN
  IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.read') IS NOT TRUE
     OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.write') IS NOT TRUE
  THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501'; END IF;

  -- Lås samma dokument vid upprepade anrop. Svaren och fakturan förblir oförändrade.
  SELECT d.issued_on,d.statement_id INTO issued,statement_id
    FROM gridex_production_settings.self_billing_documents d
    WHERE d.company_id=p_company_id AND d.customer_id=p_customer_id AND d.id=p_document_id
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'self_billing_document_not_found' USING ERRCODE='P0002'; END IF;
  PERFORM gridex_production_settings.authorize_self_billing_document_v1(
    p_company_id,p_actor_user_id,p_customer_id,statement_id,true);
  IF (p_response IN ('accepted','objected')) IS NOT TRUE OR evidence IS NULL
     OR (p_received_on BETWEEN issued AND gridex_production_settings.stockholm_day_v1(now())) IS NOT TRUE
  THEN RAISE EXCEPTION 'self_billing_response_invalid' USING ERRCODE='22023'; END IF;
  SELECT r.id INTO result FROM gridex_production_settings.self_billing_responses r
    WHERE r.company_id=p_company_id AND r.customer_id=p_customer_id AND r.document_id=p_document_id
      AND r.response=p_response AND r.received_on=p_received_on AND r.evidence_reference=evidence;
  IF FOUND THEN RETURN result; END IF;
  INSERT INTO gridex_production_settings.self_billing_responses(
     company_id,customer_id,document_id,response,received_on,evidence_reference,created_by)
  VALUES (p_company_id,p_customer_id,p_document_id,p_response,p_received_on,evidence,p_actor_user_id)
  RETURNING id INTO result;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.ediel_record_self_billing_response_v1(uuid,uuid,uuid,uuid,text,date,text)
 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_record_self_billing_response_v1(uuid,uuid,uuid,uuid,text,date,text) TO service_role;
COMMIT;
