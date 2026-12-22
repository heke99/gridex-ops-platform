-- R19 / G2-SKYDDAD-ID och den andra säkerhetsgranskningen (794b499a4b).
--
-- Regeln i 20261223520000–560000 gällde tabeller med kundens id. Den här migreringen stänger även
-- de tabeller och funktioner som når kunden genom ett meddelande, avtal, byte, ärende eller utskick.
--
-- 1. En sammanslagen kundpost räknas som samma person som den post den slogs ihop med.
-- 2. Id:n som pekar på en skyddad kund: avtal, fullmakter, handlingar, fakturor, ansökningar och
--    meddelanden, utöver anläggning, mätpunkt, byte och begäran. Mängden läses en gång per sats.
-- 3. Tabeller som en egen session läser får radregeln genom den kopplingen.
-- 4. Tabeller som bara läses av systemet: egen session får inte läsa dem alls.
-- 5. Funktioner med höjd behörighet utelämnar eller nekar en skyddad kund.
-- Listan över tabeller, vyer och funktioner tas fram ur databasen och prövas i
-- __tests__/ediel-r443-protected-catalogue.test.ts. En ny läsbar tabell utan regel eller granskat
-- skäl stoppas där. Migreringen kan köras om.
SET LOCAL lock_timeout = '5s';

-- 1–2 ----------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ediel_messages_protected_customer_idx ON public.ediel_messages (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_exports_protected_customer_idx ON public.partner_exports (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS contract_price_snapshots_protected_customer_idx ON public.contract_price_snapshots (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_energy_sharing_s_requests_protected_customer_idx ON public.ediel_energy_sharing_s_requests (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS energy_service_permissions_protected_customer_idx ON public.energy_service_permissions (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_no_customer_site_idx ON public.ediel_messages (site_id) WHERE customer_id IS NULL AND site_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_no_customer_metering_point_idx ON public.ediel_messages (metering_point_id) WHERE customer_id IS NULL AND metering_point_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_no_customer_switch_request_idx ON public.ediel_messages (switch_request_id) WHERE customer_id IS NULL AND switch_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_no_customer_go_data_request_idx ON public.ediel_messages (grid_owner_data_request_id) WHERE customer_id IS NULL AND grid_owner_data_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_no_customer_go_information_request_idx ON public.ediel_messages (grid_owner_information_request_id) WHERE customer_id IS NULL AND grid_owner_information_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ediel_messages_no_customer_outbound_request_idx ON public.ediel_messages (outbound_request_id) WHERE customer_id IS NULL AND outbound_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS customers_merged_into_idx ON public.customers (merged_into_customer_id) WHERE merged_into_customer_id IS NOT NULL;

CREATE OR REPLACE FUNCTION gridex_protected_customers.person_v1(p_flagged boolean) RETURNS TABLE (company_id uuid, customer_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET jit = off SET enable_seqscan = off AS $$
  WITH RECURSIVE person(company_id, customer_id) AS (
    SELECT r.company_id, r.customer_id FROM (
      SELECT p.company_id, p.customer_id FROM public.customer_protected_identities p WHERE p.revoked_at IS NULL
      UNION
      SELECT s.company_id, s.customer_id FROM public.customer_sites s
        WHERE p_flagged AND s.protected_identity AND s.customer_id IS NOT NULL AND s.company_id IS NOT NULL) r
    UNION
    SELECT c.company_id, c.other FROM person p CROSS JOIN LATERAL (
      SELECT m.company_id, m.id AS other FROM public.customers m WHERE m.merged_into_customer_id = p.customer_id AND m.company_id = p.company_id
      UNION ALL
      SELECT m.company_id, m.merged_into_customer_id FROM public.customers m WHERE m.id = p.customer_id AND m.company_id = p.company_id AND m.merged_into_customer_id IS NOT NULL) c
  )
  SELECT person.company_id, person.customer_id FROM person
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.person_v1(boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION gridex_protected_customers.is_protected_v1(p_company_id uuid, p_customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_customer_id IS NOT NULL AND EXISTS (SELECT 1 FROM gridex_protected_customers.person_v1(false) p
    WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id)
$$;

-- Som i 20261223530000, med sammanslagna kundposter.
CREATE OR REPLACE FUNCTION gridex_protected_customers.links_v1(p_flagged boolean) RETURNS TABLE (company_id uuid, customer_id uuid, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH person AS MATERIALIZED (
    SELECT p.company_id, p.customer_id FROM gridex_protected_customers.person_v1(p_flagged) p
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

-- Bolagen där den inloggade saknar behörigheten. Frågan ställs en gång per bolag.
CREATE OR REPLACE FUNCTION gridex_protected_customers.closed_companies_v1(p_flagged boolean) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.company_id FROM (SELECT DISTINCT p.company_id FROM gridex_protected_customers.person_v1(p_flagged) p) c
  WHERE public.gridex_actor_has_company_permission(auth.uid(), c.company_id, 'customers.protected_identity.manage') IS NOT TRUE
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.closed_companies_v1(boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION gridex_protected_customers.hidden_from_caller_v1() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.customer_id FROM gridex_protected_customers.person_v1(false) p
  WHERE p.company_id IN (SELECT gridex_protected_customers.closed_companies_v1(false))
$$;

-- Kunden och allt med eget id som hör till kunden. Meddelanden är många och läses för sig.
CREATE OR REPLACE FUNCTION gridex_protected_customers.owned_v1(p_flagged boolean) RETURNS TABLE (company_id uuid, customer_id uuid, id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET jit = off SET enable_seqscan = off SET enable_hashjoin = off SET enable_mergejoin = off AS $$
  WITH person AS MATERIALIZED (SELECT p.company_id, p.customer_id FROM gridex_protected_customers.person_v1(p_flagged) p)
  SELECT l.company_id, l.customer_id, l.id FROM gridex_protected_customers.links_v1(p_flagged) l
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.customer_contracts x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.powers_of_attorney x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.customer_authorization_documents x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.customer_documents x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.customer_info_requests x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.website_customer_applications x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.customer_application_intakes x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.customer_onboarding_applications x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.external_contract_intakes x ON x.company_id = p.company_id AND x.created_customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.billing_underlays x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.customer_invoices x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.pricing_runs x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.partner_exports x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.contract_price_snapshots x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.communication_logs x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.customer_portal_identities x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.energy_sharing_cases x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.ediel_energy_sharing_s_requests x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.customer_supply_periods x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.metering_permissions x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
  UNION ALL SELECT p.company_id, p.customer_id, x.id FROM person p JOIN public.energy_service_permissions x ON x.company_id = p.company_id AND x.customer_id = p.customer_id
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.owned_v1(boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION gridex_protected_customers.hidden_owned_from_caller_v1(p_flagged boolean) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT DISTINCT o.id FROM gridex_protected_customers.owned_v1(p_flagged) o
  WHERE o.company_id IN (SELECT gridex_protected_customers.closed_companies_v1(p_flagged))
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.hidden_owned_from_caller_v1(boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION gridex_protected_customers.hidden_owned_from_caller_v1(boolean) TO authenticated;

-- Meddelanden om en skyddad kund: kunden på raden, eller utan kund genom anläggning, mätpunkt, byte eller begäran.
CREATE OR REPLACE FUNCTION gridex_protected_customers.hidden_messages_from_caller_v1(p_flagged boolean) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET jit = off SET enable_seqscan = off SET enable_hashjoin = off SET enable_mergejoin = off AS $$
  WITH closed AS MATERIALIZED (SELECT x.id FROM gridex_protected_customers.closed_companies_v1(p_flagged) AS x(id)),
  owned AS MATERIALIZED (SELECT l.company_id, l.customer_id, l.id FROM gridex_protected_customers.links_v1(p_flagged) l JOIN closed ON closed.id = l.company_id)
  SELECT hit.id FROM (
  SELECT o.company_id, m.id FROM owned o JOIN public.ediel_messages m ON m.customer_id = o.customer_id AND m.company_id = o.company_id WHERE o.id = o.customer_id
  UNION SELECT o.company_id, m.id FROM owned o JOIN public.ediel_messages m ON m.site_id = o.id AND m.customer_id IS NULL AND m.company_id = o.company_id
  UNION SELECT o.company_id, m.id FROM owned o JOIN public.ediel_messages m ON m.metering_point_id = o.id AND m.customer_id IS NULL AND m.company_id = o.company_id
  UNION SELECT o.company_id, m.id FROM owned o JOIN public.ediel_messages m ON m.switch_request_id = o.id AND m.customer_id IS NULL AND m.company_id = o.company_id
  UNION SELECT o.company_id, m.id FROM owned o JOIN public.ediel_messages m ON m.grid_owner_data_request_id = o.id AND m.customer_id IS NULL AND m.company_id = o.company_id
  UNION SELECT o.company_id, m.id FROM owned o JOIN public.ediel_messages m ON m.grid_owner_information_request_id = o.id AND m.customer_id IS NULL AND m.company_id = o.company_id
  UNION SELECT o.company_id, m.id FROM owned o JOIN public.ediel_messages m ON m.outbound_request_id = o.id AND m.customer_id IS NULL AND m.company_id = o.company_id
  ) hit
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.hidden_messages_from_caller_v1(boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION gridex_protected_customers.hidden_messages_from_caller_v1(boolean) TO authenticated;

-- För funktioner med höjd behörighet: en inloggad person utan behörigheten nekas. Systemets egna anrop prövas inte här.
CREATE OR REPLACE FUNCTION gridex_protected_customers.assert_caller_v1(p_company_id uuid, p_customer_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.role() IS DISTINCT FROM 'service_role'
     AND gridex_protected_customers.is_protected_v1(p_company_id, p_customer_id)
     AND public.gridex_actor_has_company_permission(auth.uid(), p_company_id, 'customers.protected_identity.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'protected_customer_handler_required' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_protected_customers.assert_caller_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 3 ------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS protected_customer_select_guard ON public.billing_export_run_items;
CREATE POLICY protected_customer_select_guard ON public.billing_export_run_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (billing_underlay_id IS NULL OR NOT (billing_underlay_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (source_id IS NULL OR NOT (source_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (partner_export_id IS NULL OR NOT (partner_export_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (blocker_case_id IS NULL OR NOT (blocker_case_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.billing_underlay_items;
CREATE POLICY protected_customer_select_guard ON public.billing_underlay_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE NOT (billing_underlay_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.billing_underlays;
CREATE POLICY protected_customer_select_guard ON public.billing_underlays AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (source_request_id IS NULL OR NOT (source_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (pricing_snapshot_id IS NULL OR NOT (pricing_snapshot_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_price_snapshot_id IS NULL OR NOT (contract_price_snapshot_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (supply_period_id IS NULL OR NOT (supply_period_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.canonical_energy_flow_events;
CREATE POLICY protected_customer_select_guard ON public.canonical_energy_flow_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.communication_logs;
CREATE POLICY protected_customer_select_guard ON public.communication_logs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.contract_price_snapshots;
CREATE POLICY protected_customer_select_guard ON public.contract_price_snapshots AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_addresses;
CREATE POLICY protected_customer_select_guard ON public.customer_addresses AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_authorization_documents;
CREATE POLICY protected_customer_select_guard ON public.customer_authorization_documents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (power_of_attorney_id IS NULL OR NOT (power_of_attorney_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (replaced_document_id IS NULL OR NOT (replaced_document_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_contacts;
CREATE POLICY protected_customer_select_guard ON public.customer_contacts AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_contract_events;
CREATE POLICY protected_customer_select_guard ON public.customer_contract_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_contracts;
CREATE POLICY protected_customer_select_guard ON public.customer_contracts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_price_snapshot_id IS NULL OR NOT (contract_price_snapshot_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (website_application_id IS NULL OR NOT (website_application_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_correction_requests;
CREATE POLICY protected_customer_select_guard ON public.customer_correction_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_application_id IS NULL OR NOT (customer_application_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_data_tasks;
CREATE POLICY protected_customer_select_guard ON public.customer_data_tasks AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_documents;
CREATE POLICY protected_customer_select_guard ON public.customer_documents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (power_of_attorney_id IS NULL OR NOT (power_of_attorney_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_duplicate_resolution_events;
CREATE POLICY protected_customer_select_guard ON public.customer_duplicate_resolution_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (existing_customer_id IS NULL OR NOT (existing_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_events;
CREATE POLICY protected_customer_select_guard ON public.customer_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (portal_identity_id IS NULL OR NOT (portal_identity_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_import_rows;
CREATE POLICY protected_customer_select_guard ON public.customer_import_rows AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (possible_existing_customer_id IS NULL OR NOT (possible_existing_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_internal_notes;
CREATE POLICY protected_customer_select_guard ON public.customer_internal_notes AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_invoice_documents;
CREATE POLICY protected_customer_select_guard ON public.customer_invoice_documents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (invoice_id IS NULL OR NOT (invoice_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_invoice_lines;
CREATE POLICY protected_customer_select_guard ON public.customer_invoice_lines AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (invoice_id IS NULL OR NOT (invoice_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_price_snapshot_id IS NULL OR NOT (contract_price_snapshot_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_invoices;
CREATE POLICY protected_customer_select_guard ON public.customer_invoices AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (agreement_id IS NULL OR NOT (agreement_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (billing_underlay_id IS NULL OR NOT (billing_underlay_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (partner_export_id IS NULL OR NOT (partner_export_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_merge_events;
CREATE POLICY protected_customer_select_guard ON public.customer_merge_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (primary_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    AND NOT (merged_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_operation_tasks;
CREATE POLICY protected_customer_select_guard ON public.customer_operation_tasks AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_portal_accounts;
CREATE POLICY protected_customer_select_guard ON public.customer_portal_accounts AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_portal_api_access_logs;
CREATE POLICY protected_customer_select_guard ON public.customer_portal_api_access_logs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (portal_identity_id IS NULL OR NOT (portal_identity_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_portal_claims;
CREATE POLICY protected_customer_select_guard ON public.customer_portal_claims AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (matched_site_id IS NULL OR NOT (matched_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (matched_metering_point_id IS NULL OR NOT (matched_metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_portal_events;
CREATE POLICY protected_customer_select_guard ON public.customer_portal_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_portal_identities;
CREATE POLICY protected_customer_select_guard ON public.customer_portal_identities AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_portal_requests;
CREATE POLICY protected_customer_select_guard ON public.customer_portal_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_site_resolution;
CREATE POLICY protected_customer_select_guard ON public.customer_site_resolution AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_application_id IS NULL OR NOT (customer_application_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_sites;
CREATE POLICY protected_customer_select_guard ON public.customer_sites AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.document_ai_extractions;
CREATE POLICY protected_customer_select_guard ON public.document_ai_extractions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (source_document_id IS NULL OR NOT (source_document_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.domain_events;
CREATE POLICY protected_customer_select_guard ON public.domain_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((subject_customer_id IS NULL OR NOT (subject_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_business_errors;
CREATE POLICY protected_customer_select_guard ON public.ediel_business_errors AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_application_id IS NULL OR NOT (customer_application_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (related_message_id IS NULL OR NOT (related_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_business_references;
CREATE POLICY protected_customer_select_guard ON public.ediel_business_references AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (source_message_id IS NULL OR NOT (source_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_inbound_business_decisions;
CREATE POLICY protected_customer_select_guard ON public.ediel_inbound_business_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((matched_customer_id IS NULL OR NOT (matched_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (matched_customer_id IS NOT NULL OR ((matched_customer_site_id IS NULL OR NOT (matched_customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (matched_metering_point_id IS NULL OR NOT (matched_metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_inbound_cases;
CREATE POLICY protected_customer_select_guard ON public.ediel_inbound_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (switch_request_id IS NULL OR NOT (switch_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_inbound_request_decisions;
CREATE POLICY protected_customer_select_guard ON public.ediel_inbound_request_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((matched_customer_id IS NULL OR NOT (matched_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (matched_customer_id IS NOT NULL OR ((matched_customer_site_id IS NULL OR NOT (matched_customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (matched_metering_point_id IS NULL OR NOT (matched_metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_masterdata_reconciliation_items;
CREATE POLICY protected_customer_select_guard ON public.ediel_masterdata_reconciliation_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_message_intents;
CREATE POLICY protected_customer_select_guard ON public.ediel_message_intents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (grid_owner_information_request_id IS NULL OR NOT (grid_owner_information_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (supplier_switch_request_id IS NULL OR NOT (supplier_switch_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (customer_info_request_id IS NULL OR NOT (customer_info_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (outbound_request_id IS NULL OR NOT (outbound_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(true)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_messages;
CREATE POLICY protected_customer_select_guard ON public.ediel_messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE (outbound_request_id IS NULL OR NOT (outbound_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (switch_request_id IS NULL OR NOT (switch_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (grid_owner_data_request_id IS NULL OR NOT (grid_owner_data_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (partner_export_id IS NULL OR NOT (partner_export_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (grid_owner_information_request_id IS NULL OR NOT (grid_owner_information_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (related_message_id IS NULL OR NOT (related_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(true))))
      AND (requeue_of_message_id IS NULL OR NOT (requeue_of_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(true)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_permission_cases;
CREATE POLICY protected_customer_select_guard ON public.ediel_permission_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_producer_mandates;
CREATE POLICY protected_customer_select_guard ON public.ediel_producer_mandates AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (producer_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_test_runs;
CREATE POLICY protected_customer_select_guard ON public.ediel_test_runs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.energy_service_permissions;
CREATE POLICY protected_customer_select_guard ON public.energy_service_permissions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (z13_message_id IS NULL OR NOT (z13_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (z14_message_id IS NULL OR NOT (z14_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (z15_message_id IS NULL OR NOT (z15_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (z18_message_id IS NULL OR NOT (z18_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.energy_sharing_cases;
CREATE POLICY protected_customer_select_guard ON public.energy_sharing_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.external_contract_intakes;
CREATE POLICY protected_customer_select_guard ON public.external_contract_intakes AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((created_customer_id IS NULL OR NOT (created_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (created_customer_id IS NOT NULL OR ((created_site_id IS NULL OR NOT (created_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (created_metering_point_id IS NULL OR NOT (created_metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (created_contract_id IS NULL OR NOT (created_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (created_case_id IS NULL OR NOT (created_case_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (created_info_request_id IS NULL OR NOT (created_info_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (intake_id IS NULL OR NOT (intake_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.facility_data_quality_issues;
CREATE POLICY protected_customer_select_guard ON public.facility_data_quality_issues AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_application_id IS NULL OR NOT (customer_application_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.forecast_run_items;
CREATE POLICY protected_customer_select_guard ON public.forecast_run_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.grid_owner_data_requests;
CREATE POLICY protected_customer_select_guard ON public.grid_owner_data_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (authorization_document_id IS NULL OR NOT (authorization_document_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.grid_owner_information_requests;
CREATE POLICY protected_customer_select_guard ON public.grid_owner_information_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_application_id IS NULL OR NOT (customer_application_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (poa_id IS NULL OR NOT (poa_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (outbound_request_id IS NULL OR NOT (outbound_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.invoice_export_items;
CREATE POLICY protected_customer_select_guard ON public.invoice_export_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (billing_underlay_id IS NULL OR NOT (billing_underlay_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (pricing_run_id IS NULL OR NOT (pricing_run_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.manual_inbound_attachment_decisions;
CREATE POLICY protected_customer_select_guard ON public.manual_inbound_attachment_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.manual_inbound_messages;
CREATE POLICY protected_customer_select_guard ON public.manual_inbound_messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE (request_id IS NULL OR NOT (request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.metering_points;
CREATE POLICY protected_customer_select_guard ON public.metering_points AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.metering_values;
CREATE POLICY protected_customer_select_guard ON public.metering_values AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (source_request_id IS NULL OR NOT (source_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (permission_id IS NULL OR NOT (permission_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (supply_period_id IS NULL OR NOT (supply_period_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (source_ediel_message_id IS NULL OR NOT (source_ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (source_message_id IS NULL OR NOT (source_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (utilts_message_id IS NULL OR NOT (utilts_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.normalized_metering_values;
CREATE POLICY protected_customer_select_guard ON public.normalized_metering_values AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))
      AND (supply_period_id IS NULL OR NOT (supply_period_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (source_message_id IS NULL OR NOT (source_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.outbound_requests;
CREATE POLICY protected_customer_select_guard ON public.outbound_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (authorization_document_id IS NULL OR NOT (authorization_document_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (source_id IS NULL OR NOT (source_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (grid_owner_information_request_id IS NULL OR NOT (grid_owner_information_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (customer_case_id IS NULL OR NOT (customer_case_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (agreement_id IS NULL OR NOT (agreement_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.partner_exports;
CREATE POLICY protected_customer_select_guard ON public.partner_exports AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (billing_underlay_id IS NULL OR NOT (billing_underlay_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_case_id IS NULL OR NOT (customer_case_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.platform_customer_relationship_observations;
CREATE POLICY protected_customer_select_guard ON public.platform_customer_relationship_observations AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((source_customer_id IS NULL OR NOT (source_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (target_customer_id IS NULL OR NOT (target_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.power_of_attorney_scopes;
CREATE POLICY protected_customer_select_guard ON public.power_of_attorney_scopes AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (power_of_attorney_id IS NULL OR NOT (power_of_attorney_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.powers_of_attorney;
CREATE POLICY protected_customer_select_guard ON public.powers_of_attorney AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (document_id IS NULL OR NOT (document_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.pricing_runs;
CREATE POLICY protected_customer_select_guard ON public.pricing_runs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (billing_underlay_id IS NULL OR NOT (billing_underlay_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.route_decision_logs;
CREATE POLICY protected_customer_select_guard ON public.route_decision_logs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.supplier_switch_requests;
CREATE POLICY protected_customer_select_guard ON public.supplier_switch_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (power_of_attorney_id IS NULL OR NOT (power_of_attorney_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (authorization_document_id IS NULL OR NOT (authorization_document_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_contract_id IS NULL OR NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (outbound_z03_message_id IS NULL OR NOT (outbound_z03_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (inbound_z04_message_id IS NULL OR NOT (inbound_z04_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.tenant_customer_sync_requests;
CREATE POLICY protected_customer_select_guard ON public.tenant_customer_sync_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((matched_customer_id IS NULL OR NOT (matched_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.tenant_email_outbox;
CREATE POLICY protected_customer_select_guard ON public.tenant_email_outbox AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_case_id IS NULL OR NOT (customer_case_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (communication_log_id IS NULL OR NOT (communication_log_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.website_application_review_items;
CREATE POLICY protected_customer_select_guard ON public.website_application_review_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE NOT (application_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.website_customer_applications;
CREATE POLICY protected_customer_select_guard ON public.website_customer_applications AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_id IS NULL OR NOT (contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (grid_owner_information_request_id IS NULL OR NOT (grid_owner_information_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (contract_price_snapshot_id IS NULL OR NOT (contract_price_snapshot_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (intake_id IS NULL OR NOT (intake_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))) END);
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_brp_loss_notices;
CREATE POLICY protected_customer_select_guard ON public.ediel_brp_loss_notices AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_energy_sharing_s_inbound;
CREATE POLICY protected_customer_select_guard ON public.ediel_energy_sharing_s_inbound AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(true))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_energy_sharing_s_relations;
CREATE POLICY protected_customer_select_guard ON public.ediel_energy_sharing_s_relations AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))
    AND (end_outbox_message_id IS NULL OR NOT (end_outbox_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_rule_reviews;
CREATE POLICY protected_customer_select_guard ON public.ediel_rule_reviews AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.energy_sharing_case_points;
CREATE POLICY protected_customer_select_guard ON public.energy_sharing_case_points AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (case_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.last_resort_area_sources;
CREATE POLICY protected_customer_select_guard ON public.last_resort_area_sources AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.manual_email_outbox;
CREATE POLICY protected_customer_select_guard ON public.manual_email_outbox AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((request_id IS NULL OR NOT (request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.outbound_dispatch_events;
CREATE POLICY protected_customer_select_guard ON public.outbound_dispatch_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((outbound_request_id IS NULL OR NOT (outbound_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.supplier_switch_events;
CREATE POLICY protected_customer_select_guard ON public.supplier_switch_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((switch_request_id IS NULL OR NOT (switch_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_contract_documents;
CREATE POLICY protected_customer_select_guard ON public.customer_contract_documents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_contract_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.data_quality_issues;
CREATE POLICY protected_customer_select_guard ON public.data_quality_issues AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((entity_id IS NULL OR NOT (entity_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_monthly_metrics;
CREATE POLICY protected_customer_select_guard ON public.customer_monthly_metrics AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.metering_series_watch;
CREATE POLICY protected_customer_select_guard ON public.metering_series_watch AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))
    AND (supply_period_id IS NULL OR NOT (supply_period_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))));
DROP POLICY IF EXISTS protected_customer_select_guard ON public.website_contract_quotes;
CREATE POLICY protected_customer_select_guard ON public.website_contract_quotes AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((consumed_application_id IS NULL OR NOT (consumed_application_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))));

-- Oplösta meddelanden bär råtext utan känd kund. Appen visar dem bara för plattformens personal.
DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_unresolved_items;
CREATE POLICY protected_customer_select_guard ON public.ediel_unresolved_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.gridex_user_is_platform_admin()));

-- 4 ------------------------------------------------------------------------------------------
REVOKE SELECT ON TABLE public.actor_test_attempt_evidence FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ai_list_discrepancies FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ai_list_import_rows FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ai_list_imports FROM anon, authenticated;
REVOKE SELECT ON TABLE public.audit_logs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.backfill_run_items FROM anon, authenticated;
REVOKE SELECT ON TABLE public.backfill_runs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.base_price_components FROM anon, authenticated;
REVOKE SELECT ON TABLE public.billing_automation_runs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.billing_export_runs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.billing_import_batches FROM anon, authenticated;
REVOKE SELECT ON TABLE public.billing_import_rows FROM anon, authenticated;
REVOKE SELECT ON TABLE public.billing_underlay_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.canonical_audit_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.canonical_domain_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.canonical_energy_remediation_queue FROM anon, authenticated;
REVOKE SELECT ON TABLE public.canonical_provisioning_requests FROM anon, authenticated;
REVOKE SELECT ON TABLE public.canonical_readiness_shadow_comparisons FROM anon, authenticated;
REVOKE SELECT ON TABLE public.canonical_record_links FROM anon, authenticated;
REVOKE SELECT ON TABLE public.communication_log_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.company_actor_test_runs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.contract_charge_ledger FROM anon, authenticated;
REVOKE SELECT ON TABLE public.contract_pricing_migration_reviews FROM anon, authenticated;
REVOKE SELECT ON TABLE public.customer_application_provisioning_steps FROM anon, authenticated;
REVOKE SELECT ON TABLE public.customer_application_workflow_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.customer_communication_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.customer_contract_acceptances FROM anon, authenticated;
REVOKE SELECT ON TABLE public.customer_contract_evidence FROM anon, authenticated;
REVOKE SELECT ON TABLE public.customer_match_review_cases FROM anon, authenticated;
REVOKE SELECT ON TABLE public.customer_onboarding_operations FROM anon, authenticated;
REVOKE SELECT ON TABLE public.dashboard_alerts FROM anon, authenticated;
REVOKE SELECT ON TABLE public.data_attribution_anomalies FROM anon, authenticated;
REVOKE SELECT ON TABLE public.duplicate_group_members FROM anon, authenticated;
REVOKE SELECT ON TABLE public.duplicate_groups FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_ack_chains FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_ack_lifecycle FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_ack_sla_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_ai_list_discrepancies FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_ai_list_imports FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_ai_list_runs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_aperak_error_details FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_dead_letter_items FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_decision_traces FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_dedupe_keys FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_energy_sharing_s_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_exchange_logs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_high_risk_approvals FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_inbound_poll_runs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_match_candidates FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_message_correlations FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_message_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_message_payloads FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_message_splits FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_message_validation_issues FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_outbound_queue FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_outbound_requeues FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_outbox FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_packaging_contrl_releases FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_permission_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_portal_validation_feedback FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_process_links FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_processing_runs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_retest_invalidations FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_routing_decisions FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_rule_log_measurements FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_rule_review_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_send_locks FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_sla_timers FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_switch_t24_processes FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_switch_t24_steps FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_test_artifacts FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_test_run_messages FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_test_run_snapshots FROM anon, authenticated;
REVOKE SELECT ON TABLE public.ediel_test_run_steps FROM anon, authenticated;
REVOKE SELECT ON TABLE public.energy_service_permission_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.forecast_adjustments FROM anon, authenticated;
REVOKE SELECT ON TABLE public.inbound_processing_jobs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.integration_api_rate_limit_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.metering_value_batches FROM anon, authenticated;
REVOKE SELECT ON TABLE public.metering_value_errors FROM anon, authenticated;
REVOKE SELECT ON TABLE public.metering_value_report_times FROM anon, authenticated;
REVOKE SELECT ON TABLE public.operations_automation_runs FROM anon, authenticated;
REVOKE SELECT ON TABLE public.platform_address_lookup_cache FROM anon, authenticated;
REVOKE SELECT ON TABLE public.platform_data_quality_issues FROM anon, authenticated;
REVOKE SELECT ON TABLE public.platform_energy_lookup_cache FROM anon, authenticated;
REVOKE SELECT ON TABLE public.power_of_attorney_events FROM anon, authenticated;
REVOKE SELECT ON TABLE public.pricing_interval_evidence FROM anon, authenticated;
REVOKE SELECT ON TABLE public.pricing_preview_lines FROM anon, authenticated;
REVOKE SELECT ON TABLE public.pricing_run_items FROM anon, authenticated;
REVOKE SELECT ON TABLE public.webhook_deliveries FROM anon, authenticated;
REVOKE SELECT ON TABLE gridex_received_sources.sources FROM anon, authenticated;
REVOKE SELECT ON TABLE gridex_received_sources.snapshots FROM anon, authenticated;
REVOKE SELECT ON TABLE gridex_received_sources.discovery_attempts FROM anon, authenticated;
REVOKE SELECT ON TABLE gridex_received_sources.validation_assessments FROM anon, authenticated;
-- Antalet API-fel visas på bolagets startsida. Bara de kolumnerna är läsbara.
REVOKE SELECT ON TABLE public.integration_api_requests FROM anon, authenticated;
GRANT SELECT (id, company_id, api_client_id, method, route, status_code, duration_ms, error_code, created_at) ON TABLE public.integration_api_requests TO authenticated;

-- 5 ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gridex_customer_portfolio_expiring_poa(p_company_id uuid, p_days integer DEFAULT 30)
 RETURNS TABLE(power_of_attorney_id uuid, customer_id uuid, customer_name text, scope text, valid_to date, days_left integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
 SET "TimeZone" TO 'UTC'
AS $function$
declare
  v_today date := (now() at time zone 'UTC')::date;
begin
  perform public.gridex_customer_portfolio_assert_read(p_company_id);
  return query
  with expiring as (
    select x.*, (x.valid_to::timestamptz at time zone 'UTC')::date as expiry_date
    from public.powers_of_attorney x
    where x.company_id = p_company_id
      and x.status in ('signed', 'accepted', 'active', 'completed')
  )
  select x.id, x.customer_id,
         coalesce(nullif(trim(c.full_name), ''), nullif(trim(c.company_name), ''),
                  nullif(trim(concat_ws(' ', c.first_name, c.last_name)), ''), c.customer_number),
         x.scope, x.expiry_date, (x.expiry_date - v_today)::integer
  from expiring x
  left join public.customers c on c.id = x.customer_id and c.company_id = x.company_id
  where (x.customer_id is null or x.customer_id not in (select gridex_protected_customers.hidden_from_caller_v1()))
    and x.expiry_date between v_today and v_today + least(greatest(coalesce(p_days, 30), 1), 365)
  order by x.expiry_date, x.id
  limit 500;
end;
$function$;

CREATE OR REPLACE FUNCTION public.gridex_read_staff_e66_import_progress_v1(p_company uuid, p_request uuid DEFAULT NULL::uuid)
 RETURNS TABLE(company_id uuid, request_id uuid, customer_id uuid, customer_label text, started_at timestamp with time zone, environment text, retry_required boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid:=auth.uid();
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR actor IS NULL OR p_company IS NULL
    OR public.gridex_is_current_session_allowed() IS NOT TRUE
    OR NOT (
      coalesce(public.gridex_actor_has_company_permission(actor,p_company,'metering.read'),false)
      OR coalesce(public.gridex_actor_has_company_permission(actor,p_company,'switching.read'),false)
      OR coalesce(public.gridex_actor_has_company_permission(actor,p_company,'billing_underlay.read'),false)
      OR (p_request IS NOT NULL AND coalesce(public.gridex_actor_has_company_permission(actor,p_company,'communication.read'),false))
    ) THEN RAISE EXCEPTION 'e66_staff_import_progress_forbidden' USING ERRCODE='42501'; END IF;

  RETURN QUERY
  SELECT w.company_id,r.id,r.customer_id,
    coalesce(nullif(c.company_name,''),nullif(c.full_name,''),nullif(trim(concat_ws(' ',c.first_name,c.last_name)),''),'Kund'),
    min(w.created_at),w.environment,
    bool_or(EXISTS(
      SELECT FROM gridex_e66_intake.customer_import_failures f
      WHERE (f.source_id,f.company_id,f.environment,f.request_id,f.customer_id,f.site_id,f.metering_point_id,
        f.requested_period_start,f.requested_period_end,f.source_hash,f.transaction_id,f.contract_hash,f.stage)
        =(b.source_id,b.company_id,b.environment,b.request_id,b.customer_id,b.site_id,b.metering_point_id,
          b.requested_period_start,b.requested_period_end,b.source_hash,b.transaction_id,b.contract_hash,w.phase)
    ))
  FROM gridex_e66_intake.work w
  JOIN gridex_e66_intake.customer_import_binding b
    ON (b.company_id,b.environment,b.source_id,b.source_hash)=(w.company_id,w.environment,w.source_id,w.payload_sha256)
  JOIN gridex_ediel_inbound_receptions.receptions receipt
    ON (receipt.id,receipt.company_id,receipt.environment,receipt.source_message_id,receipt.canonical_payload_hash)
      =(w.reception_id,w.company_id,w.environment,w.source_id,w.payload_sha256)
    AND receipt.classification='first_reception'
  JOIN public.ediel_messages m
    ON (m.company_id,m.environment,m.id,m.immutable_payload_hash)=(w.company_id,w.environment,w.source_id,w.payload_sha256)
    AND m.direction='inbound' AND m.message_family='UTILTS' AND m.message_code='E66' AND m.raw_payload IS NOT NULL
  JOIN public.grid_owner_data_requests r ON (r.company_id,r.id)=(b.company_id,b.request_id)
  JOIN public.customers c ON (c.company_id,c.id)=(r.company_id,r.customer_id)
  WHERE w.company_id=p_company AND w.phase IN ('normalization','readiness')
    AND ((p_request IS NULL AND r.status='received') OR (r.id=p_request AND r.status IN ('pending','sent','received')))
    AND NOT (r.customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1()))
    AND coalesce(c.source,'')<>'ediel_portal_test'
    AND coalesce(c.status,'') NOT IN ('archived','deleted','deleted_test_only','pending_deletion')
    AND NOT EXISTS(SELECT FROM gridex_ediel_retention.blob_tombstones gone
      WHERE (gone.company_id,gone.message_id)=(w.company_id,w.source_id))
  GROUP BY w.company_id,r.id,r.customer_id,c.company_name,c.full_name,c.first_name,c.last_name,w.environment
  ORDER BY min(w.created_at),r.id,w.environment
  LIMIT 250;
END
$function$;

CREATE OR REPLACE FUNCTION public.gridex_list_legacy_facility_domain_events_v1(p_company_id uuid, p_customer_id uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, company_id uuid, subject_customer_id uuid, event_type text, event_version integer, source text, payload jsonb, occurred_at timestamp with time zone, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  BEGIN
    IF current_setting('role', true) IS DISTINCT FROM 'authenticated'
      OR auth.role() IS DISTINCT FROM 'authenticated'
      OR public.gridex_is_current_session_allowed() IS NOT TRUE THEN
      RAISE EXCEPTION 'legacy_facility_domain_diagnostics_session_required' USING ERRCODE='42501';
    END IF;
    IF p_company_id IS NULL OR p_customer_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
      RAISE EXCEPTION 'legacy_facility_domain_diagnostics_scope_invalid' USING ERRCODE='22023';
    END IF;
    IF public.gridex_user_is_platform_admin() IS NOT TRUE AND NOT EXISTS (
      SELECT FROM public.gridex_user_company_ids() AS scope(company_id)
      WHERE scope.company_id = p_company_id AND public.gridex_can_read_company(p_company_id)
    ) THEN
      RAISE EXCEPTION 'legacy_facility_domain_diagnostics_company_required' USING ERRCODE='42501';
    END IF;
    IF gridex_correction_process.customer_retention_tombstoned_v1(p_company_id,p_customer_id) OR p_customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1()) THEN
      RETURN;
    END IF;

    RETURN QUERY
    SELECT e.id,e.company_id,e.subject_customer_id,e.event_type,e.event_version,e.source,
      public.gridex_facility_domain_diagnostic_payload_v1(e.source,e.event_type,e.payload),e.occurred_at,e.created_at
    FROM public.domain_events e
    WHERE e.company_id = p_company_id AND e.subject_customer_id = p_customer_id
      AND e.source = 'facility_lookup_edifact_dispatch' AND e.event_type = 'facility_lookup.edifact_blocked'
      AND jsonb_typeof(e.payload) = 'object' AND e.payload ?| ARRAY['technicalMessage','details']
    ORDER BY e.occurred_at DESC,e.id DESC
    LIMIT p_limit;
  END
  $function$;

CREATE OR REPLACE FUNCTION public.ediel_list_contract_original_sources_v1(p_company_id uuid, p_actor_user_id uuid, p_contract_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE terminal_result jsonb;terminal_kind text;
BEGIN
 PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, (SELECT k.customer_id FROM public.customer_contracts k WHERE k.company_id = p_company_id AND k.id = p_contract_id));
 terminal_result:=gridex_contract_source_intake.terminal_list_body_v1(p_company_id,p_actor_user_id,p_contract_id);
 PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'read','masterdata_declaration');
 RETURN terminal_result;
END$function$;

CREATE OR REPLACE FUNCTION public.ediel_contract_intake_scope_v1(p_company_id uuid, p_actor_user_id uuid, p_contract_id uuid, p_environment text, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE terminal_result jsonb;terminal_kind text;
BEGIN
 PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, (SELECT k.customer_id FROM public.customer_contracts k WHERE k.company_id = p_company_id AND k.id = p_contract_id));
 terminal_result:=gridex_contract_source_intake.terminal_scope_body_v1(p_company_id,p_actor_user_id,p_contract_id,p_environment,p_kind);
 PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'archive',p_kind);
 RETURN terminal_result;
END$function$;

CREATE OR REPLACE FUNCTION public.ediel_read_contract_original_source_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE terminal_result jsonb;terminal_kind text;
BEGIN
 PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, (SELECT k.customer_id FROM public.customer_contracts k WHERE k.company_id = p_company_id AND k.id = (SELECT a.contract_id FROM gridex_contract_source_intake.artifacts a WHERE a.company_id = p_company_id AND a.id = p_artifact_id)));
 terminal_result:=gridex_contract_source_intake.terminal_read_body_v1(p_company_id,p_actor_user_id,p_artifact_id);
 SELECT kind INTO STRICT terminal_kind FROM gridex_contract_source_intake.artifacts WHERE id=p_artifact_id AND company_id=p_company_id;PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'read',terminal_kind);
 RETURN terminal_result;
END$function$;

CREATE OR REPLACE FUNCTION public.ediel_read_signed_brp_declaration_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid, p_include_bytes boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE terminal_result jsonb;terminal_kind text;
BEGIN
 PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, (SELECT k.customer_id FROM public.customer_contracts k WHERE k.company_id = p_company_id AND k.id = (SELECT a.contract_id FROM gridex_brp_declaration_intake.artifacts a WHERE a.company_id = p_company_id AND a.id = p_artifact_id)));
 terminal_result:=gridex_brp_declaration_intake.terminal_read_body_v1(p_company_id,p_actor_user_id,p_artifact_id,p_include_bytes);
 IF gridex_brp_declaration_intake.actor_v1(p_company_id,p_actor_user_id,'read') IS NOT TRUE THEN RAISE EXCEPTION 'signed_brp_terminal_actor_revoked' USING ERRCODE='42501';END IF;
 RETURN terminal_result;
END$function$;

CREATE OR REPLACE FUNCTION public.ediel_signed_brp_declaration_scope_v1(p_company_id uuid, p_actor_user_id uuid, p_selector jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE terminal_result jsonb;terminal_kind text;
BEGIN
 PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, (SELECT k.customer_id FROM public.customer_contracts k WHERE k.company_id = p_company_id AND k.id = (p_selector->>'contractId')::uuid));
 terminal_result:=gridex_brp_declaration_intake.terminal_scope_body_v1(p_company_id,p_actor_user_id,p_selector);
 IF gridex_brp_declaration_intake.actor_v1(p_company_id,p_actor_user_id,'read') IS NOT TRUE THEN RAISE EXCEPTION 'signed_brp_terminal_actor_revoked' USING ERRCODE='42501';END IF;
 RETURN terminal_result;
END$function$;

CREATE OR REPLACE FUNCTION public.ediel_read_supply_rescission_artifact_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid, p_include_bytes boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE gridex_intake_session_result_v1 jsonb; a gridex_supply_rescission.artifacts%rowtype;m gridex_supply_rescission.mandates%rowtype;r gridex_supply_rescission.reviews%rowtype;current boolean;out jsonb;BEGIN PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, (SELECT s.customer_id FROM public.customer_supply_periods s WHERE s.company_id = p_company_id AND s.id = (SELECT (a0.selector->>'supplyPeriodId')::uuid FROM gridex_supply_rescission.artifacts a0 WHERE a0.company_id = p_company_id AND a0.id = p_artifact_id))); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'read');
 IF gridex_supply_rescission.actor_v1(p_company_id,p_actor_user_id,'read') IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_actor_forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM gridex_supply_rescission.artifacts WHERE id=p_artifact_id AND company_id=p_company_id;IF a.id IS NULL THEN RAISE EXCEPTION 'supply_rescission_artifact_unavailable';END IF;
 SELECT * INTO m FROM gridex_supply_rescission.mandates WHERE artifact_id=a.id AND company_id=p_company_id;
 SELECT * INTO r FROM gridex_supply_rescission.reviews WHERE artifact_id=a.id AND company_id=p_company_id ORDER BY reviewed_at DESC,id DESC LIMIT 1;
 current:=m.id IS NOT NULL AND gridex_supply_rescission.mandate_current_v1(p_company_id,m.id);
 out:=jsonb_build_object('status',CASE WHEN current THEN 'authorized' WHEN m.id IS NOT NULL THEN 'held' WHEN r.decision='rejected' THEN 'rejected' WHEN r.id IS NOT NULL THEN 'held' ELSE 'archived' END,'companyId',p_company_id,'artifactId',a.id,'mandateId',m.id,'sourceHash',a.source_hash,'scopeHash',a.scope_hash,'scope',a.scope,'sourceReference',a.source_reference,'sourceVersion',a.source_version,'mimeType',a.mime_type,'byteLength',octet_length(a.source_bytes),'missing',CASE WHEN current THEN '[]'::jsonb WHEN m.id IS NOT NULL THEN '["current_legal_source_or_scope_held"]'::jsonb ELSE coalesce(r.missing,'["authentic_legal_rescission_issuer_and_separate_qualified_review"]'::jsonb) END);
 IF p_include_bytes THEN IF a.source_bytes IS NULL OR encode(sha256(a.source_bytes),'hex') IS DISTINCT FROM a.source_hash THEN RAISE EXCEPTION 'supply_rescission_original_bytes_unavailable';END IF;out:=out||jsonb_build_object('bytesBase64',encode(a.source_bytes,'base64'));END IF;gridex_intake_session_result_v1 := out; PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'read'); RETURN gridex_intake_session_result_v1;
END$function$;

CREATE OR REPLACE FUNCTION public.ediel_supply_rescission_scope_v1(p_company_id uuid, p_actor_user_id uuid, p_selector jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$DECLARE gridex_intake_session_result_v1 jsonb; scope jsonb;BEGIN PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, (SELECT s.customer_id FROM public.customer_supply_periods s WHERE s.company_id = p_company_id AND s.id = (p_selector->>'supplyPeriodId')::uuid)); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'read');
 IF gridex_supply_rescission.actor_v1(p_company_id,p_actor_user_id,'read') IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_actor_forbidden' USING ERRCODE='42501';END IF;
 scope:=gridex_supply_rescission.scope_v1(p_company_id,p_selector);IF scope IS NULL THEN gridex_intake_session_result_v1 := jsonb_build_object('status','held','companyId',p_company_id,'missing',ARRAY['actual_current_own_supply_signed_contract_and_national_source_grammar']); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'read'); RETURN gridex_intake_session_result_v1;END IF;
 gridex_intake_session_result_v1 := jsonb_build_object('status','scoped','companyId',p_company_id,'scope',scope,'scopeHash',encode(sha256(convert_to(scope::text,'UTF8')),'hex'),'missing','[]'::jsonb); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'read'); RETURN gridex_intake_session_result_v1;
END$function$;

CREATE OR REPLACE FUNCTION public.gridex_create_supplier_switch_v1(p_company_id uuid, p_request jsonb, p_event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_row public.supplier_switch_requests%rowtype;
  v_existing public.supplier_switch_requests%rowtype;
  v_key text := nullif(p_request->>'automation_key', '');
  v_payload jsonb;
  v_columns text;
begin
  perform public.gridex_assert_switch_writer_v1(p_company_id);
  perform gridex_protected_customers.assert_caller_v1(p_company_id, (p_request->>'customer_id')::uuid);

  if v_key is not null then
    select * into v_existing
    from public.supplier_switch_requests
    where company_id = p_company_id
      and automation_key = v_key
      and status in ('draft', 'queued', 'submitted', 'accepted', 'cancellation_requested',
        'cancellation_sent', 'manual_followup_required', 'pending', 'ready', 'prepared',
        'in_progress', 'sent', 'waiting_response', 'awaiting_confirmation', 'confirmed')
    limit 1;
    if found then
      return jsonb_build_object('request', to_jsonb(v_existing), 'existing', true);
    end if;
  end if;

  -- Insert only the columns the caller sent so table defaults still apply;
  -- the tenant always comes from p_company_id.
  v_payload := (p_request - 'company_id') || jsonb_build_object('company_id', p_company_id);
  select string_agg(quote_ident(key), ', ' order by key) into v_columns
  from jsonb_object_keys(v_payload) as key
  where key in (
    select attname from pg_attribute
    where attrelid = 'public.supplier_switch_requests'::regclass and attnum > 0 and not attisdropped
  );
  execute format(
    'insert into public.supplier_switch_requests (%1$s) select %1$s from jsonb_populate_record(null::public.supplier_switch_requests, $1) returning *',
    v_columns
  ) into v_row using v_payload;

  insert into public.supplier_switch_events (
    switch_request_id, event_type, event_status, message, payload, company_id, created_by
  ) values (
    v_row.id,
    coalesce(p_event->>'event_type', 'created'),
    coalesce(p_event->>'event_status', 'success'),
    p_event->>'message',
    coalesce(p_event->'payload', '{}'::jsonb),
    p_company_id,
    nullif(p_event->>'created_by', '')::uuid
  );

  return jsonb_build_object('request', to_jsonb(v_row), 'existing', false);
end
$function$;

CREATE OR REPLACE FUNCTION public.gridex_transition_supplier_switch_v1(p_company_id uuid, p_request_id uuid, p_patch jsonb, p_event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_before public.supplier_switch_requests%rowtype;
  v_after public.supplier_switch_requests%rowtype;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb) - 'updated_at';
  v_key text;
  v_set text;
  v_allowed constant text[] := array[
    'status', 'requested_start_date', 'confirmed_start_date', 'submitted_at', 'completed_at',
    'failed_at', 'failure_reason', 'external_reference', 'validation_snapshot', 'metadata',
    'lifecycle_blocked', 'lifecycle_block_source', 'lifecycle_block_id', 'pause_reason',
    'paused_at', 'paused_by', 'inbound_z04_message_id', 'updated_by',
    'authorization_document_id', 'power_of_attorney_id', 'operation_id'
  ];
begin
  perform public.gridex_assert_switch_writer_v1(p_company_id);
  perform gridex_protected_customers.assert_caller_v1(p_company_id, (select r.customer_id from public.supplier_switch_requests r where r.company_id = p_company_id and r.id = p_request_id));

  select * into v_before
  from public.supplier_switch_requests
  where id = p_request_id and company_id = p_company_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'supplier_switch_not_found_for_tenant';
  end if;

  for v_key in select jsonb_object_keys(v_patch) loop
    if not v_key = any (v_allowed) then
      raise exception using errcode = '22023', message = 'supplier_switch_patch_column_not_allowed', detail = v_key;
    end if;
  end loop;

  -- Only the keys the caller sent are written; identity and tenant columns never move.
  select string_agg(format('%1$I = patch.%1$I', key), ', ')
  into v_set
  from jsonb_object_keys(v_patch) as key;
  v_set := concat_ws(', ', v_set, 'updated_at = now()');

  execute format(
    'update public.supplier_switch_requests target set %s
       from jsonb_populate_record(null::public.supplier_switch_requests, $3) as patch
      where target.id = $1 and target.company_id = $2
      returning target.*',
    v_set
  ) into v_after using p_request_id, p_company_id, v_patch;

  if p_event is not null then
    insert into public.supplier_switch_events (
      switch_request_id, event_type, event_status, message, payload, company_id, created_by
    ) values (
      p_request_id,
      coalesce(p_event->>'event_type', 'status_changed'),
      coalesce(p_event->>'event_status', 'success'),
      p_event->>'message',
      coalesce(p_event->'payload', '{}'::jsonb)
        || jsonb_build_object('previous_status', v_before.status, 'new_status', v_after.status),
      p_company_id,
      nullif(p_event->>'created_by', '')::uuid
    );
  end if;

  return jsonb_build_object('before', to_jsonb(v_before), 'request', to_jsonb(v_after));
end
$function$;

CREATE OR REPLACE FUNCTION public.gridex_finalize_supplier_switch_v1(p_company_id uuid, p_request_id uuid, p_actor_user_id uuid, p_event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
 SET "TimeZone" TO 'UTC'
AS $function$
declare
  v_request public.supplier_switch_requests%rowtype;
  v_site_before public.customer_sites%rowtype;
  v_site_after public.customer_sites%rowtype;
  v_point_before public.metering_points%rowtype;
  v_point_after public.metering_points%rowtype;
  v_canonical_count integer;
  v_canonical_rows jsonb;
begin
  perform public.gridex_assert_switch_writer_v1(p_company_id);
  perform gridex_protected_customers.assert_caller_v1(p_company_id, (select r.customer_id from public.supplier_switch_requests r where r.company_id = p_company_id and r.id = p_request_id));

  perform gridex_bilateral_prodat.lock_supply_v1();

  select * into v_request
  from public.supplier_switch_requests
  where id = p_request_id and company_id = p_company_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'supplier_switch_not_found_for_tenant';
  end if;
  if v_request.status = 'completed' then
    return jsonb_build_object('already_completed', true, 'request', to_jsonb(v_request));
  end if;
  -- Delegated actors are service-only; authenticated completion uses its signed JWT subject.
  if auth.role() is distinct from 'service_role'
     and (auth.uid() is null or p_actor_user_id is distinct from auth.uid()) then
    raise exception using errcode='42501',message='supplier_switch_actor_binding_required';
  end if;
  if v_request.status <> 'accepted' or v_request.inbound_z04_message_id is null then
    raise exception using errcode = '23514', message = 'supplier_switch_finalize_requires_accepted_z04';
  end if;

  select * into v_site_before
  from public.customer_sites
  where id = v_request.site_id and company_id = p_company_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'supplier_switch_site_not_found_for_tenant';
  end if;

  select count(*), jsonb_agg(to_jsonb(effect))
  into v_canonical_count, v_canonical_rows
  from public.activate_customer_supply_v1(
    p_company_id, v_request.id, v_request.inbound_z04_message_id,
    null, p_actor_user_id, null
  ) effect;

  if v_canonical_count <> 1
     or v_canonical_rows #>> '{0,supplier_switch_request_id}' is distinct from v_request.id::text
     or not exists (
       select 1
       from gridex_received_sources.normal_switch_confirmations confirmation
       join gridex_received_sources.normal_supply_activations activation
         on activation.period_id = confirmation.period_id
        and activation.company_id = confirmation.company_id
        and activation.source_message_id = confirmation.source_message_id
       join public.customer_supply_periods current_period
         on current_period.id = activation.period_id
        and current_period.company_id = activation.company_id
       where confirmation.company_id = p_company_id
         and confirmation.switch_id = v_request.id
         and confirmation.source_message_id = v_request.inbound_z04_message_id
         and activation.actor_user_id = p_actor_user_id
         and activation.result is not distinct from v_canonical_rows -> 0
         and activation.resulting_period is not distinct from to_jsonb(current_period)
         and current_period.status = 'active'
         and current_period.source_switch_request_id = v_request.id
         and current_period.source_message_id = v_request.inbound_z04_message_id
         and current_period.id::text = v_canonical_rows #>> '{0,supply_period_id}'
     ) then
    raise exception 'supplier_switch_activation_canonical_receipt_required';
  end if;

  update public.customer_sites
  set current_supplier_name = v_request.incoming_supplier_name,
      current_supplier_org_number = v_request.incoming_supplier_org_number,
      status = case when status = 'closed' then 'closed' else 'active' end,
      grid_owner_id = coalesce(grid_owner_id, v_request.grid_owner_id),
      price_area_code = coalesce(price_area_code, v_request.price_area_code),
      updated_by = p_actor_user_id
  where id = v_site_before.id
  returning * into v_site_after;

  if v_request.metering_point_id is not null then
    select * into v_point_before
    from public.metering_points
    where id = v_request.metering_point_id and company_id = p_company_id
    for update;
    if found then
      update public.metering_points
      set status = case when status = 'closed' then 'closed' else 'active' end,
          grid_owner_id = coalesce(grid_owner_id, v_request.grid_owner_id),
          price_area_code = coalesce(price_area_code, v_request.price_area_code),
          updated_by = p_actor_user_id
      where id = v_point_before.id
      returning * into v_point_after;
    end if;
  end if;

  update public.supplier_switch_requests
  set updated_by = p_actor_user_id
  where id = p_request_id and company_id = p_company_id and status = 'completed'
  returning * into v_request;
  if not found then
    raise exception 'supplier_switch_activation_state_changed';
  end if;

  insert into public.supplier_switch_events (
    switch_request_id, event_type, event_status, message, payload, company_id, created_by
  ) values (
    p_request_id,
    coalesce(p_event->>'event_type', 'execution_completed'),
    coalesce(p_event->>'event_status', 'completed'),
    p_event->>'message',
    coalesce(p_event->'payload', '{}'::jsonb) || jsonb_build_object(
      'siteStatusBefore', v_site_before.status,
      'siteStatusAfter', v_site_after.status,
      'meteringPointStatusBefore', v_point_before.status,
      'meteringPointStatusAfter', v_point_after.status
    ),
    p_company_id,
    p_actor_user_id
  );

  return jsonb_build_object(
    'already_completed', false,
    'request', to_jsonb(v_request),
    'site_before', to_jsonb(v_site_before),
    'site_after', to_jsonb(v_site_after),
    'metering_point_before', case when v_point_before.id is null then null else to_jsonb(v_point_before) end,
    'metering_point_after', case when v_point_after.id is null then null else to_jsonb(v_point_after) end
  );
end
$function$;

-- Fritext om en skyddad kund ersätts med händelsens typ.
CREATE OR REPLACE FUNCTION public.gridex_customer_portfolio_churn_reasons(p_company_id uuid, p_from date, p_to date)
 RETURNS TABLE(month date, reason text, customers integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
begin
  perform public.gridex_customer_portfolio_assert_read(p_company_id);
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 3700 then
    raise exception 'Invalid period' using errcode = '22023';
  end if;

  return query
  with spans as (
    select sp.customer_id,
           case when bool_or(sp.end_date is null) then null else max(sp.end_date) end as last_end
    from public.customer_supply_periods sp
    where sp.company_id = p_company_id and sp.status <> 'cancelled'
    group by sp.customer_id
  ),
  churned as (
    select s.customer_id, s.last_end
    from spans s
    where s.last_end between date_trunc('month', p_from)::date
                         and (date_trunc('month', p_to) + interval '1 month' - interval '1 day')::date
  )
  select date_trunc('month', ch.last_end)::date,
         coalesce(
           (select nullif(trim(cc.termination_reason), '') from public.customer_contracts cc
             where cc.company_id = p_company_id and cc.customer_id = ch.customer_id
               and cc.termination_reason is not null
             order by cc.ends_at desc nulls last limit 1),
           (select case when ch.customer_id in (select gridex_protected_customers.hidden_from_caller_v1()) then e.event_type
             else coalesce(nullif(trim(e.reason), ''), e.event_type) end from public.customer_lifecycle_events e
             where e.company_id = p_company_id and e.customer_id = ch.customer_id
               and e.event_status = 'completed' and e.event_type in ('move_out', 'terminate')
             order by e.effective_date desc nulls last, e.created_at desc limit 1),
           'unknown'
         ) as reason,
         count(*)::integer
  from churned ch
  group by 1, 2
  order by 1, 3 desc;
end;
$function$;

-- Filen i lagringen, som annars kan hämtas med egen session och känd sökväg. Funktionen svarar nej på varje fel.
CREATE OR REPLACE FUNCTION gridex_private.customer_document_path_allows(p_object_name text, p_access text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'storage', 'auth', 'gridex_private', 'pg_temp'
AS $function$
declare
  v_parts text[];
  v_company_id uuid;
  v_customer_id uuid;
  v_site_id uuid;
  v_scope text;
  v_document_type text;
  v_file_name text;
  v_has_permission boolean;
begin
  if p_object_name is null
     or p_access not in ('read', 'write')
     or p_object_name <> btrim(p_object_name, '/')
     or p_object_name like '%//%'
  then
    return false;
  end if;

  v_parts := string_to_array(p_object_name, '/');

  if coalesce(array_length(v_parts, 1), 0) <> 7
     or v_parts[1] <> 'companies'
     or v_parts[3] <> 'customers'
  then
    return false;
  end if;

  if v_parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or v_parts[4] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  then
    return false;
  end if;

  v_company_id := v_parts[2]::uuid;
  v_customer_id := v_parts[4]::uuid;
  v_scope := v_parts[5];
  v_document_type := v_parts[6];
  v_file_name := v_parts[7];

  if v_document_type not in (
    'power_of_attorney',
    'complete_agreement',
    'grid_invoice_suggested'
  ) then
    return false;
  end if;

  if v_file_name in ('', '.', '..')
     or char_length(v_file_name) > 255
     or v_file_name !~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
  then
    return false;
  end if;

  if not exists (
    select 1
    from public.customers c
    where c.id = v_customer_id
      and c.company_id = v_company_id
  ) then
    return false;
  end if;

  if p_access = 'read' then
    perform gridex_protected_customers.assert_caller_v1(v_company_id, v_customer_id);
  end if;

  if v_scope = 'customer' then
    null;
  elsif v_scope ~* '^site-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    v_site_id := substring(v_scope from 6)::uuid;

    if not exists (
      select 1
      from public.customer_sites cs
      where cs.id = v_site_id
        and cs.customer_id = v_customer_id
        and cs.company_id = v_company_id
    ) then
      return false;
    end if;
  else
    return false;
  end if;

  if p_access = 'read' then
    v_has_permission :=
      public.gridex_actor_has_company_permission(
        auth.uid(),
        v_company_id,
        'masterdata.read'
      )
      or public.gridex_actor_has_company_permission(
        auth.uid(),
        v_company_id,
        'switching.read'
      );
  else
    v_has_permission :=
      public.gridex_actor_has_company_permission(
        auth.uid(),
        v_company_id,
        'masterdata.write'
      )
      or public.gridex_actor_has_company_permission(
        auth.uid(),
        v_company_id,
        'switching.write'
      );
  end if;

  return coalesce(v_has_permission, false);
exception
  when others then
    return false;
end;
$function$;
