-- R19 / G2-SKYDDAD-ID, continued from 20261223520000.
--
-- 1. Ediel messages, outbound requests and inbound mail about a protected customer cannot be
--    read with an ordinary staff member's own database session. The row's customer decides.
--    A row without a customer is decided by its site, metering point, switch or request.
-- 2. The page mask reads the same links through one function for service_role.
-- 3. A customer intake that stops at a protected customer is written to the audit log, so
--    the person with the permission sees it in the customer's history.
-- 4. The check before a file is opened finds the customer the same way.
--
-- The set of hidden ids is read once per statement and per link column and then hashed, so
-- the cost per row in a large list is one hash lookup. The sources of the set are indexed.
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS customer_sites_protected_identity_idx ON public.customer_sites (company_id, customer_id) WHERE protected_identity;
CREATE INDEX IF NOT EXISTS grid_owner_data_requests_customer_idx ON public.grid_owner_data_requests (company_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS outbound_requests_customer_idx ON public.outbound_requests (company_id, customer_id) WHERE customer_id IS NOT NULL;

-- Registered customers, and with p_flagged also customers with a site that carries the older
-- protection flag, followed by everything a message can point at instead of the customer.
-- A metering point counts for every customer who has had supply there: an old message without
-- a customer may be about the person who has moved.
CREATE OR REPLACE FUNCTION gridex_protected_customers.links_v1(p_flagged boolean) RETURNS TABLE (company_id uuid, customer_id uuid, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH person AS MATERIALIZED (
    SELECT p.company_id, p.customer_id FROM public.customer_protected_identities p WHERE p.revoked_at IS NULL
    UNION
    SELECT s.company_id, s.customer_id FROM public.customer_sites s
      WHERE p_flagged AND s.protected_identity AND s.customer_id IS NOT NULL AND s.company_id IS NOT NULL
  ), site AS MATERIALIZED (
    SELECT p.company_id, p.customer_id, s.id FROM person p JOIN public.customer_sites s ON s.company_id = p.company_id AND s.customer_id = p.customer_id
  )
  SELECT p.company_id, p.customer_id, p.customer_id FROM person p
  UNION ALL SELECT s.company_id, s.customer_id, s.id FROM site s
  UNION ALL SELECT p.company_id, p.customer_id, m.id FROM person p JOIN public.metering_points m ON m.company_id = p.company_id AND m.customer_id = p.customer_id
  UNION ALL SELECT s.company_id, s.customer_id, m.id FROM site s JOIN public.metering_points m ON m.company_id = s.company_id AND m.site_id = s.id
    WHERE m.customer_id IS NULL
  UNION ALL SELECT s.company_id, s.customer_id, m.id FROM site s JOIN public.metering_points m ON m.company_id = s.company_id AND m.customer_site_id = s.id
    WHERE m.customer_id IS NULL
  UNION ALL SELECT p.company_id, p.customer_id, v.metering_point_id FROM person p JOIN public.customer_supply_periods v
    ON v.company_id = p.company_id AND v.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, r.id FROM person p JOIN public.supplier_switch_requests r ON r.company_id = p.company_id AND r.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, r.id FROM person p JOIN public.grid_owner_data_requests r ON r.company_id = p.company_id AND r.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, r.id FROM person p JOIN public.grid_owner_information_requests r ON r.company_id = p.company_id AND r.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, c.id FROM person p JOIN public.customer_cases c ON c.company_id = p.company_id AND c.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, o.id FROM person p JOIN public.outbound_requests o ON o.company_id = p.company_id AND o.customer_id = p.customer_id
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.links_v1(boolean) FROM PUBLIC, anon, authenticated, service_role;

-- The permission is asked once per company, not once per customer.
CREATE OR REPLACE FUNCTION gridex_protected_customers.hidden_links_from_caller_v1(p_flagged boolean) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH link AS MATERIALIZED (SELECT l.company_id, l.id FROM gridex_protected_customers.links_v1(p_flagged) l),
  closed AS MATERIALIZED (
    SELECT c.company_id FROM (SELECT DISTINCT link.company_id FROM link) c
    WHERE public.gridex_actor_has_company_permission(auth.uid(), c.company_id, 'customers.protected_identity.manage') IS NOT TRUE
  )
  SELECT DISTINCT link.id FROM link JOIN closed ON closed.company_id = link.company_id
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.hidden_links_from_caller_v1(boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION gridex_protected_customers.hidden_links_from_caller_v1(boolean) TO authenticated;

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_messages;
CREATE POLICY protected_customer_select_guard ON public.ediel_messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (switch_request_id IS NULL OR NOT (switch_request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (grid_owner_data_request_id IS NULL OR NOT (grid_owner_data_request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (grid_owner_information_request_id IS NULL OR NOT (grid_owner_information_request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (outbound_request_id IS NULL OR NOT (outbound_request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))) END);

DROP POLICY IF EXISTS protected_customer_select_guard ON public.outbound_requests;
CREATE POLICY protected_customer_select_guard ON public.outbound_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (customer_case_id IS NULL OR NOT (customer_case_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (grid_owner_information_request_id IS NULL OR NOT (grid_owner_information_request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))))
      AND (source_id IS NULL OR NOT (source_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))) END);

-- The table's own checks require a customer whenever a site or a metering point is set.
DROP POLICY IF EXISTS protected_customer_select_guard ON public.manual_inbound_messages;
CREATE POLICY protected_customer_select_guard ON public.manual_inbound_messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE request_id IS NULL OR NOT (request_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true))) END);

-- One answer for the page mask: {customer id: [ids that point at the customer]}.
CREATE OR REPLACE FUNCTION public.gridex_protected_customer_links_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(x.customer_id, x.ids), '{}'::jsonb) FROM (
    SELECT l.customer_id, jsonb_agg(DISTINCT l.id) ids FROM gridex_protected_customers.links_v1(false) l GROUP BY l.customer_id) x
$$;
REVOKE ALL ON FUNCTION public.gridex_protected_customer_links_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_protected_customer_links_v1() TO service_role;

-- As in 20261223500000, with a stopped customer intake as one more subject.
CREATE OR REPLACE FUNCTION public.gridex_protected_customer_access_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid,
  p_subject text DEFAULT 'card') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_allowed boolean;
BEGIN
  IF p_subject IS NULL OR p_subject NOT IN ('card', 'case', 'invoice', 'document', 'power_of_attorney', 'intake') THEN
    RAISE EXCEPTION 'protected_identity_subject_unknown' USING ERRCODE = '22023';
  END IF;
  SELECT p.id INTO v_id FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id
    AND p.revoked_at IS NULL ORDER BY (p.grid_owner_id IS NULL) DESC, p.id LIMIT 1;
  IF v_id IS NULL THEN RETURN 'none'; END IF;
  v_allowed := public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.protected_identity.manage') IS TRUE;
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_id, p_subject || CASE WHEN v_allowed THEN '_viewed' ELSE '_denied' END);
  RETURN CASE WHEN v_allowed THEN 'allowed' ELSE 'denied' END;
END $$;
REVOKE ALL ON FUNCTION public.gridex_protected_customer_access_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_protected_customer_access_v1(uuid,uuid,uuid,text) TO service_role;

-- As in 20261223520000. A message without a customer is resolved through its links, and
-- inbound mail is covered as well.
CREATE OR REPLACE FUNCTION public.gridex_protected_file_access_v1(p_company_id uuid, p_actor_user_id uuid, p_file_id uuid,
  p_subject text DEFAULT 'document') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_customer uuid;
BEGIN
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
  ) found WHERE found.customer_id IS NOT NULL LIMIT 1;
  IF v_customer IS NULL THEN RETURN jsonb_build_object('access', 'none'); END IF;
  RETURN jsonb_build_object('customerId', v_customer,
    'access', public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, v_customer, p_subject));
END $$;
REVOKE ALL ON FUNCTION public.gridex_protected_file_access_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_protected_file_access_v1(uuid,uuid,uuid,text) TO service_role;
