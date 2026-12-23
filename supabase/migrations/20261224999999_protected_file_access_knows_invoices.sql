-- R19. gridex_protected_file_access_v1 (20261223580000) did not know the ids of customer invoices and credit
-- notes and answered 'none', which the callers read as "not protected". A consolidated invoice has no export
-- item, so no other id of it was known either. Everything the function knew before is unchanged; new are
-- invoices, credit notes and, when asked about an invoice, 'denied' for an id that is not in the company.
BEGIN;

DO $guard$
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = 'public.gridex_protected_file_access_v1(uuid,uuid,uuid,text)'::regprocedure)
     <> 'a58a5d7123c9998b8707e3ad75da0ec9df0753f5eced129d1bc11b88a16dee3d' THEN
    RAISE EXCEPTION 'gridex_protected_file_access_v1 has an unexpected body';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.gridex_protected_file_access_v1(p_company_id uuid, p_actor_user_id uuid, p_file_id uuid, p_subject text DEFAULT 'document'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_customer uuid; v_invoices uuid[];
BEGIN
  SELECT array_agg(DISTINCT o.invoice_id) INTO v_invoices FROM (
    SELECT v.id AS invoice_id FROM public.customer_invoices v WHERE v.id = p_file_id AND v.company_id = p_company_id
    UNION ALL
    SELECT n.original_invoice_id FROM gridex_invoice_groups.single_credit_notes n WHERE n.id = p_file_id AND n.company_id = p_company_id
    UNION ALL
    SELECT t.original_invoice_id FROM gridex_invoice_groups.full_credit_test_issues t WHERE t.id = p_file_id AND t.company_id = p_company_id
  ) o;
  SELECT found.customer_id INTO v_customer FROM (
    SELECT a.customer_id FROM gridex_requested_changes.artifacts a WHERE a.id = p_file_id AND a.company_id = p_company_id
    UNION ALL
    SELECT m.customer_id FROM public.ediel_messages m WHERE m.id = p_file_id AND m.company_id = p_company_id
    UNION ALL
    SELECT l.customer_id FROM public.ediel_messages m JOIN gridex_protected_customers.links_v1(false) l ON l.company_id = m.company_id
      AND l.id IN (m.site_id, m.metering_point_id, m.switch_request_id, m.grid_owner_data_request_id, m.grid_owner_information_request_id, m.outbound_request_id)
      WHERE m.id = p_file_id AND m.company_id = p_company_id AND m.customer_id IS NULL
    UNION ALL
    SELECT coalesce(m.customer_id, r.customer_id) FROM public.manual_inbound_messages m LEFT JOIN public.grid_owner_information_requests r ON r.id = m.request_id
      WHERE m.id = p_file_id AND coalesce(CASE WHEN m.customer_id IS NULL THEN r.company_id END, m.company_id) = p_company_id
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
    UNION ALL
    -- An invoice, and a credit note through the invoice it credits. A consolidated invoice has no export item.
    SELECT v.customer_id FROM public.customer_invoices v WHERE v.id = ANY (v_invoices) AND v.company_id = p_company_id
    UNION ALL
    SELECT g.id FROM unnest(v_invoices) i(id) CROSS JOIN LATERAL unnest(public.gridex_invoice_group_customers_v1(p_company_id, i.id)) g(id)
  ) found WHERE found.customer_id IS NOT NULL
  -- One invoice can hold several customers: the one with protected identity decides.
  ORDER BY EXISTS (SELECT 1 FROM public.customer_protected_identities p
    WHERE p.company_id = p_company_id AND p.customer_id = found.customer_id AND p.revoked_at IS NULL) DESC LIMIT 1;
  -- An invoice nobody can place in the company is not open to everyone.
  IF v_customer IS NULL AND p_subject = 'invoice' THEN RETURN jsonb_build_object('access', 'denied'); END IF;
  IF v_customer IS NULL THEN
    RETURN jsonb_build_object('access', CASE WHEN gridex_protected_customers.message_undecided_v1(p_company_id, p_actor_user_id, p_file_id) THEN 'denied' ELSE 'none' END);
  END IF;
  RETURN jsonb_build_object('customerId', v_customer,
    'access', public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, v_customer, p_subject));
END $function$;

REVOKE ALL ON FUNCTION public.gridex_protected_file_access_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_protected_file_access_v1(uuid, uuid, uuid, text) TO service_role;

COMMIT;
