-- R19 / G2-SKYDDAD-ID, continued from 20261223500000.
--
-- 1. Nothing about a customer with protected population registration goes to the billing
--    partner until the company's owner has answered what may be sent. The existing decision
--    function for held exports answers yes for these customers, so the invoice files, the
--    provider dispatch, the export centre, consolidated invoices and partner_exports hold
--    them the way they already hold a GDPR restriction. No source says which details the
--    partner may receive; when the owner has answered, a new migration replaces this rule.
-- 2. Ordinary staff cannot read powers of attorney, agreements, invoices, documents, cases
--    or messages about the customer with their own database session.
-- 3. An invoice, a signed agreement, a sent Ediel message or an archived source document about the
--    customer is opened only by a person with the permission.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.gridex_customer_processing_restricted_v1(p_company_id uuid, p_customer_id uuid, p_operation text, p_categories text[] DEFAULT NULL::text[]) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF p_operation IS NULL OR NOT (p_operation = ANY (public.gridex_customer_restriction_operations_v1())) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_processing_operation_unknown';
  END IF;
  IF p_company_id IS NULL OR p_customer_id IS NULL THEN RETURN false; END IF;
  -- R19: held until the owner has answered what the billing partner may receive.
  IF p_operation IN ('invoice_export', 'partner_export') AND EXISTS (
    SELECT 1 FROM public.customer_protected_identities p
    WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id AND p.revoked_at IS NULL) THEN
    RETURN true;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.customer_processing_restrictions r
    WHERE r.company_id = p_company_id AND r.customer_id = p_customer_id
      AND r.status IN ('active', 'lift_decided') AND r.effective_from <= statement_timestamp()
      AND p_operation = ANY (r.operations)
      AND (p_categories IS NULL OR r.categories && p_categories)
      -- Ediel exceptions apply per message only (gridex_ediel_restriction_exception_valid_v1).
      AND NOT EXISTS (
        SELECT 1 FROM public.customer_processing_restriction_exceptions e
        WHERE e.company_id = r.company_id AND e.restriction_id = r.id AND e.operation = p_operation AND e.revoked_at IS NULL
          AND p_operation <> 'ediel_outbound' AND e.ediel_outbox_id IS NULL));
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_processing_restricted_v1(uuid,uuid,text,text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_processing_restricted_v1(uuid,uuid,text,text[]) TO service_role;

-- Most archived sources sit in schemas the application cannot read. The customer is found
-- here from the id of the file or message, and the access is decided and logged by the same function as the customer card.
CREATE FUNCTION public.gridex_protected_file_access_v1(p_company_id uuid, p_actor_user_id uuid, p_file_id uuid,
  p_subject text DEFAULT 'document') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_customer uuid;
BEGIN
  SELECT found.customer_id INTO v_customer FROM (
    SELECT a.customer_id FROM gridex_requested_changes.artifacts a WHERE a.id = p_file_id AND a.company_id = p_company_id
    UNION ALL
    SELECT m.customer_id FROM public.ediel_messages m WHERE m.id = p_file_id AND m.company_id = p_company_id
    UNION ALL
    SELECT i.customer_id FROM public.invoice_export_items i WHERE i.id = p_file_id AND i.company_id = p_company_id
    UNION ALL
    SELECT c.customer_id FROM public.customer_contracts c WHERE c.company_id = p_company_id AND c.id IN (
      SELECT a.contract_id FROM gridex_requested_customer_changes.artifacts a WHERE a.id = p_file_id AND a.company_id = p_company_id
      UNION ALL SELECT d.customer_contract_id FROM public.customer_contract_documents d WHERE d.id = p_file_id AND d.company_id = p_company_id
      UNION ALL SELECT a.contract_id FROM gridex_bilateral_customer_sources.artifacts a WHERE a.id = p_file_id AND a.company_id = p_company_id
      UNION ALL SELECT a.contract_id FROM gridex_contract_source_intake.artifacts a WHERE a.id = p_file_id AND a.company_id = p_company_id
      UNION ALL SELECT (a.selector ->> 'contractId')::uuid FROM gridex_regulated_supply.artifacts a WHERE a.id = p_file_id AND a.company_id = p_company_id)
    UNION ALL
    SELECT s.customer_id FROM public.customer_supply_periods s JOIN gridex_supply_rescission.artifacts a
      ON s.id = (a.selector ->> 'supplyPeriodId')::uuid WHERE a.id = p_file_id AND a.company_id = p_company_id AND s.company_id = p_company_id
  ) found WHERE found.customer_id IS NOT NULL LIMIT 1;
  IF v_customer IS NULL THEN RETURN jsonb_build_object('access', 'none'); END IF;
  RETURN jsonb_build_object('customerId', v_customer,
    'access', public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, v_customer, p_subject));
END $$;
REVOKE ALL ON FUNCTION public.gridex_protected_file_access_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_protected_file_access_v1(uuid,uuid,uuid,text) TO service_role;

-- The same guard as on customers, contacts, addresses and sites.
CREATE POLICY protected_customer_select_guard ON public.powers_of_attorney AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.authorization_scopes AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_contracts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_invoices AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_invoice_documents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_documents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_authorization_documents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_case_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_communications AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.communication_logs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.tenant_email_outbox AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_notifications AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_internal_notes AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_legal_acceptances AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_portal_accounts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_portal_claims AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_portal_identities AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_portal_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_portal_completions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_onboarding_applications AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_onboarding_legal_snapshots AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.website_customer_applications AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_import_rows AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.document_ai_extractions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.billing_export_run_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.partner_exports AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
COMMIT;
