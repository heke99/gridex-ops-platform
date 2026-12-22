-- R19 / G2-SKYDDAD-ID. Villkoret innan den första skyddade kunden registreras, och fyra mindre punkter.
--
-- 1. Ett meddelande utan koppling till kund, anläggning, begäran eller ärende kan gälla en skyddad
--    kund. I ett bolag med minst en registrerad skyddad kund är det dolt för den som saknar
--    customers.protected_identity.manage tills kopplingen är avgjord. Tid och referens lämnas av
--    gridex_protected_customer_undecided_v1. Andra bolag påverkas inte. En kvittens följer
--    meddelandet den svarar på.
-- 2. Handlingar i gallringsarkivet prövas mot kunden de gäller.
-- 3. Importens filnamn kan innehålla ett namn. Raden läses av den som får importera; övriga får
--    listan utan filnamn av gridex_customer_import_batches_v1.
-- 4. Funktioner som ändrar en skyddad kunds fullmakt, mätpunkt eller energidelning kräver behörigheten.
-- Mängden dolda meddelanden läses en gång per sats, genom ett eget index. Migreringen kan köras om.
SET LOCAL lock_timeout = '5s';

-- 1 ------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ediel_messages_undecided_idx ON public.ediel_messages (company_id, id) INCLUDE (related_message_id, requeue_of_message_id)
  WHERE customer_id IS NULL AND site_id IS NULL AND metering_point_id IS NULL AND switch_request_id IS NULL AND grid_owner_data_request_id IS NULL AND grid_owner_information_request_id IS NULL AND outbound_request_id IS NULL AND partner_export_id IS NULL;

-- Bolagen med en registrerad skyddad kund där personen saknar behörigheten.
CREATE OR REPLACE FUNCTION gridex_protected_customers.closed_companies_for_v1(p_actor uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.company_id FROM (SELECT DISTINCT p.company_id FROM gridex_protected_customers.person_v1(false) p) c
  WHERE public.gridex_actor_has_company_permission(p_actor, c.company_id, 'customers.protected_identity.manage') IS NOT TRUE
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.closed_companies_for_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Meddelanden utan egen koppling. Kopplingen är avgjord när ett ärende, ett beslut eller en avsikt
-- anger kunden och kunden inte är skyddad. En kvittens är avgjord när meddelandet den svarar på är det.
CREATE OR REPLACE FUNCTION gridex_protected_customers.undecided_messages_v1(p_actor uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET jit = off AS $$
  WITH RECURSIVE closed AS MATERIALIZED (SELECT x.id FROM gridex_protected_customers.closed_companies_for_v1(p_actor) AS x(id)),
  own AS MATERIALIZED (SELECT l.id FROM gridex_protected_customers.links_v1(false) l WHERE l.company_id IN (SELECT closed.id FROM closed)),
  loose AS MATERIALIZED (
    SELECT m.id, coalesce(m.related_message_id, m.requeue_of_message_id) AS parent FROM closed c JOIN public.ediel_messages m ON m.company_id = c.id
    WHERE m.customer_id IS NULL AND m.site_id IS NULL AND m.metering_point_id IS NULL AND m.switch_request_id IS NULL AND m.grid_owner_data_request_id IS NULL AND m.grid_owner_information_request_id IS NULL AND m.outbound_request_id IS NULL AND m.partner_export_id IS NULL
  ), named AS (
    SELECT x.ediel_message_id AS id, coalesce(x.customer_id, x.site_id, x.metering_point_id, x.switch_request_id) AS target FROM closed c JOIN public.ediel_inbound_cases x ON x.company_id = c.id
    UNION ALL SELECT x.ediel_message_id, coalesce(x.matched_customer_id, x.matched_customer_site_id, x.matched_metering_point_id) FROM closed c JOIN public.ediel_inbound_business_decisions x ON x.company_id = c.id
    UNION ALL SELECT x.ediel_message_id, coalesce(x.matched_customer_id, x.matched_customer_site_id, x.matched_metering_point_id) FROM closed c JOIN public.ediel_inbound_request_decisions x ON x.company_id = c.id
    UNION ALL SELECT x.ediel_message_id, coalesce(x.customer_id, x.customer_site_id, x.supplier_switch_request_id, x.outbound_request_id) FROM closed c JOIN public.ediel_message_intents x ON x.company_id = c.id
  ), decided AS MATERIALIZED (
    SELECT n.id FROM named n WHERE n.id IS NOT NULL AND n.target IS NOT NULL GROUP BY n.id HAVING NOT bool_or(n.target IN (SELECT own.id FROM own))
  ), open AS MATERIALIZED (SELECT l.id, l.parent FROM loose l WHERE NOT (l.id IN (SELECT decided.id FROM decided))),
  hidden(id) AS (
    (SELECT o.id FROM open o WHERE o.parent IS NULL
    UNION ALL
    SELECT o.id FROM open o LEFT JOIN LATERAL (SELECT p.id, coalesce(p.customer_id, p.site_id, p.metering_point_id, p.switch_request_id, p.grid_owner_data_request_id, p.grid_owner_information_request_id, p.outbound_request_id) AS target
        FROM public.ediel_messages p WHERE p.id = o.parent LIMIT 1) m ON true
      WHERE o.parent IS NOT NULL AND (m.id IS NULL OR m.target IN (SELECT own.id FROM own)))
    UNION
    SELECT o.id FROM hidden h JOIN open o ON o.parent = h.id
  )
  SELECT hidden.id FROM hidden
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.undecided_messages_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION gridex_protected_customers.closed_from_caller_v1() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT gridex_protected_customers.closed_companies_for_v1(auth.uid()) $$;
REVOKE ALL ON FUNCTION gridex_protected_customers.closed_from_caller_v1() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION gridex_protected_customers.closed_from_caller_v1() TO authenticated;
CREATE OR REPLACE FUNCTION gridex_protected_customers.hidden_undecided_from_caller_v1() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT gridex_protected_customers.undecided_messages_v1(auth.uid()) $$;
REVOKE ALL ON FUNCTION gridex_protected_customers.hidden_undecided_from_caller_v1() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION gridex_protected_customers.hidden_undecided_from_caller_v1() TO authenticated;

-- Ett enskilt meddelande eller mejl, för nedladdning av originalet.
CREATE OR REPLACE FUNCTION gridex_protected_customers.message_undecided_v1(p_company_id uuid, p_actor uuid, p_message_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_message_id IN (SELECT gridex_protected_customers.undecided_messages_v1(p_actor))
    OR EXISTS (SELECT 1 FROM public.manual_inbound_messages m WHERE m.id = p_message_id AND m.company_id = p_company_id AND m.customer_id IS NULL AND m.request_id IS NULL
      AND m.company_id IN (SELECT gridex_protected_customers.closed_companies_for_v1(p_actor)))
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.message_undecided_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- För den gemensamma maskningen: vilka av raderna är dolda för den inloggade. Utan inloggning är alla i ett
-- stängt bolag dolda, eftersom ingen behörighet finns att pröva.
CREATE OR REPLACE FUNCTION public.gridex_protected_customer_hidden_rows_v1(p_table text, p_ids uuid[]) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' SET jit = off AS $$
  WITH closed AS MATERIALIZED (SELECT x.id FROM gridex_protected_customers.closed_companies_for_v1(auth.uid()) AS x(id)),
  undecided AS MATERIALIZED (SELECT x.id FROM gridex_protected_customers.undecided_messages_v1(auth.uid()) AS x(id)),
  own AS MATERIALIZED (SELECT l.id FROM gridex_protected_customers.links_v1(false) l WHERE l.company_id IN (SELECT closed.id FROM closed)),
  asked AS MATERIALIZED (
    SELECT p_table AS source, r.id, r.id AS message_id FROM unnest(p_ids) AS r(id) WHERE p_table = 'ediel_messages'
    UNION ALL SELECT p_table, u.id, u.ediel_message_id FROM public.ediel_unresolved_items u WHERE p_table = 'ediel_unresolved_items' AND u.id = ANY (p_ids) AND u.company_id IN (SELECT closed.id FROM closed)
    UNION ALL SELECT p_table, i.id, m.id FROM public.inbound_email_messages i LEFT JOIN public.ediel_messages m ON m.company_id = i.company_id AND m.inbound_email_message_id = i.id
      WHERE p_table = 'inbound_email_messages' AND i.id = ANY (p_ids) AND i.company_id IN (SELECT closed.id FROM closed)
  )
  SELECT DISTINCT a.id FROM asked a LEFT JOIN public.ediel_messages m ON m.id = a.message_id
  WHERE a.message_id IN (SELECT undecided.id FROM undecided)
    OR (a.source <> 'ediel_messages' AND (a.message_id IS NULL
      OR coalesce(m.customer_id, m.site_id, m.metering_point_id, m.switch_request_id, m.grid_owner_data_request_id, m.grid_owner_information_request_id, m.outbound_request_id) IN (SELECT own.id FROM own)))
  UNION
  SELECT m.id FROM public.manual_inbound_messages m WHERE p_table = 'manual_inbound_messages' AND m.id = ANY (p_ids) AND m.customer_id IS NULL AND m.request_id IS NULL
    AND m.company_id IN (SELECT closed.id FROM closed)
$$;
REVOKE ALL ON FUNCTION public.gridex_protected_customer_hidden_rows_v1(text,uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_protected_customer_hidden_rows_v1(text,uuid[]) TO authenticated, service_role;

-- Tid och referens för meddelandena som är dolda för den inloggade, i bolag personen får läsa.
CREATE OR REPLACE FUNCTION public.gridex_protected_customer_undecided_v1(p_table text, p_company_id uuid DEFAULT NULL, p_message_family text DEFAULT NULL, p_limit integer DEFAULT 100)
RETURNS TABLE (id uuid, company_id uuid, received_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT x.id, x.company_id, x.received_at FROM (
    SELECT m.id, m.company_id, coalesce(m.message_received_at, m.created_at) AS received_at FROM public.ediel_messages m
      WHERE p_table = 'ediel_messages' AND m.id IN (SELECT gridex_protected_customers.undecided_messages_v1(auth.uid())) AND (p_message_family IS NULL OR m.message_family = p_message_family)
    UNION ALL
    SELECT m.id, m.company_id, coalesce(m.received_at, m.created_at) FROM public.manual_inbound_messages m
      WHERE p_table = 'manual_inbound_messages' AND m.customer_id IS NULL AND m.request_id IS NULL AND m.company_id IN (SELECT gridex_protected_customers.closed_companies_for_v1(auth.uid()))
  ) x WHERE public.gridex_is_current_session_allowed() AND (p_company_id IS NULL OR x.company_id = p_company_id)
    AND (public.gridex_user_is_platform_admin() OR (x.company_id IN (SELECT public.gridex_user_company_ids()) AND public.gridex_can_read_company(x.company_id)))
  ORDER BY x.received_at DESC NULLS LAST, x.id LIMIT least(greatest(coalesce(p_limit, 100), 1), 200)
$$;
REVOKE ALL ON FUNCTION public.gridex_protected_customer_undecided_v1(text,uuid,text,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_protected_customer_undecided_v1(text,uuid,text,integer) TO authenticated;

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
      AND (requeue_of_message_id IS NULL OR NOT (requeue_of_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(true))))
      AND NOT (id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())) END);

DROP POLICY IF EXISTS protected_customer_select_guard ON public.manual_inbound_messages;
CREATE POLICY protected_customer_select_guard ON public.manual_inbound_messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE (request_id IS NULL OR NOT (request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (request_id IS NOT NULL OR company_id IS NULL OR NOT (company_id IN (SELECT gridex_protected_customers.closed_from_caller_v1()))) END);

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_business_errors;
CREATE POLICY protected_customer_select_guard ON public.ediel_business_errors AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (customer_application_id IS NULL OR NOT (customer_application_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (related_message_id IS NULL OR NOT (related_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (coalesce(customer_site_id, metering_point_id, customer_application_id) IS NOT NULL OR ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1()))) END);

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_business_references;
CREATE POLICY protected_customer_select_guard ON public.ediel_business_references AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (source_message_id IS NULL OR NOT (source_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (coalesce(customer_site_id, metering_point_id) IS NOT NULL OR source_message_id IS NULL OR NOT (source_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1()))) END);

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_inbound_business_decisions;
CREATE POLICY protected_customer_select_guard ON public.ediel_inbound_business_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((matched_customer_id IS NULL OR NOT (matched_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (matched_customer_id IS NOT NULL OR ((matched_customer_site_id IS NULL OR NOT (matched_customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (matched_metering_point_id IS NULL OR NOT (matched_metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)))))
      AND (coalesce(matched_customer_site_id, matched_metering_point_id) IS NOT NULL OR ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())))));

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_inbound_cases;
CREATE POLICY protected_customer_select_guard ON public.ediel_inbound_cases AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (switch_request_id IS NULL OR NOT (switch_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (coalesce(site_id, metering_point_id, switch_request_id) IS NOT NULL OR ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1()))) END);

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_inbound_request_decisions;
CREATE POLICY protected_customer_select_guard ON public.ediel_inbound_request_decisions AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((matched_customer_id IS NULL OR NOT (matched_customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false))))
    AND (matched_customer_id IS NOT NULL OR ((matched_customer_site_id IS NULL OR NOT (matched_customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (matched_metering_point_id IS NULL OR NOT (matched_metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (coalesce(matched_customer_site_id, matched_metering_point_id) IS NOT NULL OR ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())))));

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_masterdata_reconciliation_items;
CREATE POLICY protected_customer_select_guard ON public.ediel_masterdata_reconciliation_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(false)))
    ELSE (site_id IS NULL OR NOT (site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (metering_point_id IS NULL OR NOT (metering_point_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false))))
      AND (coalesce(site_id, metering_point_id) IS NOT NULL OR ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1()))) END);

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_message_intents;
CREATE POLICY protected_customer_select_guard ON public.ediel_message_intents AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN customer_id IS NOT NULL THEN NOT (customer_id IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true)))
    ELSE (customer_site_id IS NULL OR NOT (customer_site_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (grid_owner_information_request_id IS NULL OR NOT (grid_owner_information_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (supplier_switch_request_id IS NULL OR NOT (supplier_switch_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (customer_info_request_id IS NULL OR NOT (customer_info_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (outbound_request_id IS NULL OR NOT (outbound_request_id IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(true))))
      AND (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(true))))
      AND (coalesce(customer_site_id, grid_owner_information_request_id, supplier_switch_request_id, customer_info_request_id, outbound_request_id) IS NOT NULL OR ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1()))) END);

-- Kopplingen avgör om meddelandet syns. Den som inte får se meddelandet får därför inte heller koppla det
-- eller ändra det med sin egen session. Tjänstekontots flöden påverkas inte.
DROP POLICY IF EXISTS protected_customer_undecided_insert_guard ON public.ediel_inbound_cases;
CREATE POLICY protected_customer_undecided_insert_guard ON public.ediel_inbound_cases AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())));
DROP POLICY IF EXISTS protected_customer_undecided_update_guard ON public.ediel_inbound_cases;
CREATE POLICY protected_customer_undecided_update_guard ON public.ediel_inbound_cases AS RESTRICTIVE FOR UPDATE TO authenticated USING (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1()))) WITH CHECK (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())));
DROP POLICY IF EXISTS protected_customer_undecided_insert_guard ON public.ediel_message_intents;
CREATE POLICY protected_customer_undecided_insert_guard ON public.ediel_message_intents AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())));
DROP POLICY IF EXISTS protected_customer_undecided_update_guard ON public.ediel_message_intents;
CREATE POLICY protected_customer_undecided_update_guard ON public.ediel_message_intents AS RESTRICTIVE FOR UPDATE TO authenticated USING (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1()))) WITH CHECK (ediel_message_id IS NULL OR NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())));

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_energy_sharing_s_inbound;
CREATE POLICY protected_customer_select_guard ON public.ediel_energy_sharing_s_inbound AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(true)))
    AND NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())));

DROP POLICY IF EXISTS protected_customer_select_guard ON public.ediel_unresolved_items;
CREATE POLICY protected_customer_select_guard ON public.ediel_unresolved_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.gridex_user_is_platform_admin()) AND (company_id IS NULL OR NOT (company_id IN (SELECT gridex_protected_customers.closed_from_caller_v1()))
    OR (ediel_message_id IS NOT NULL AND NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_messages_from_caller_v1(true))) AND NOT (ediel_message_id IN (SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())))));

-- 2 ------------------------------------------------------------------------------------------
-- Uppgifterna om handlingen nämner kunden, avtalet, anläggningen, leveransen eller meddelandet den gäller.
CREATE OR REPLACE FUNCTION gridex_protected_customers.assert_document_v1(p_company_id uuid, p_document jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.role() IS NOT DISTINCT FROM 'service_role' OR p_document IS NULL
     OR NOT (p_company_id IN (SELECT gridex_protected_customers.closed_companies_for_v1(auth.uid()))) THEN RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_document) field, regexp_matches(field.value, '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}', 'gi') AS mention(ids)
    WHERE field.key <> 'document_bytes' AND left(field.value, 2) <> '\x' AND mention.ids[1]::uuid IN (
      SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)
      UNION ALL SELECT gridex_protected_customers.hidden_messages_from_caller_v1(false)
      UNION ALL SELECT gridex_protected_customers.hidden_undecided_from_caller_v1())
  ) THEN RAISE EXCEPTION 'protected_customer_handler_required' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_protected_customers.assert_document_v1(uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Funktionen ägs av retentionsrollen i databasen och körs som den (SECURITY DEFINER). Den
-- ersätts därför som sin ägare, som 20261124015100, och ägaren får anropa kontrollen ovan.
-- CREATE på public behövs bara medan funktionen ersätts.
DO $replace_as_owner$
DECLARE
  migration_role constant name := current_user;
  v_owner name;
  v_had_create boolean;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc p
    WHERE p.oid = 'public.ediel_read_retention_decision_original_v1(uuid,uuid,text,uuid,boolean)'::regprocedure;
  v_had_create := pg_catalog.has_schema_privilege(v_owner, 'public', 'CREATE');
  IF v_owner <> migration_role THEN
    EXECUTE format('GRANT USAGE ON SCHEMA gridex_protected_customers TO %I', v_owner);
    EXECUTE format('GRANT EXECUTE ON FUNCTION gridex_protected_customers.assert_document_v1(uuid,jsonb) TO %I', v_owner);
    IF NOT v_had_create THEN EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', v_owner); END IF;
    EXECUTE format('SET LOCAL ROLE %I', v_owner);
  END IF;
  EXECUTE $ddl$CREATE OR REPLACE FUNCTION public.ediel_read_retention_decision_original_v1(p_company_id uuid, p_actor_user_id uuid, p_retention_class text, p_target_id uuid, p_include_document boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$DECLARE tab text;r jsonb;b bytea;t gridex_ediel_retention.decision_evidence_tombstones%rowtype;BEGIN PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 PERFORM gridex_ediel_retention.decision_evidence_lock_v1(p_company_id);
 PERFORM gridex_ediel_retention.decision_evidence_read_actor_v1(p_company_id,p_actor_user_id,p_retention_class);IF p_include_document THEN PERFORM gridex_ediel_retention.decision_evidence_actor_v1(p_company_id,p_actor_user_id,p_retention_class,'ediel.retention.review');END IF;
 IF p_retention_class='completed_decision_review_reason' THEN
  SELECT to_jsonb(p) INTO r FROM gridex_ediel_retention.decision_evidence_reviews v JOIN gridex_ediel_retention.decision_evidence_policies p ON p.id=v.policy_id WHERE v.id=p_target_id AND p.company_id=p_company_id;PERFORM gridex_protected_customers.assert_document_v1(p_company_id,r);
  r:=gridex_ediel_retention.completed_review_reason_read_v1(p_company_id,p_target_id,p_include_document);
  PERFORM gridex_ediel_retention.decision_evidence_read_actor_v1(p_company_id,p_actor_user_id,p_retention_class);IF p_include_document THEN PERFORM gridex_ediel_retention.decision_evidence_actor_v1(p_company_id,p_actor_user_id,p_retention_class,'ediel.retention.review');END IF;
  RETURN r;
 END IF;
 IF p_retention_class IN('life_event_classification_source_original_bytes','life_event_classification_receipt_original_bytes','life_event_classification_revocation_original_bytes') THEN r:=gridex_ediel_retention.classification_copy_row_v1(p_company_id,p_retention_class,p_target_id);PERFORM gridex_protected_customers.assert_document_v1(p_company_id,r);b:=decode(substr(r->>'document_bytes',3),'hex'); SELECT * INTO t FROM gridex_ediel_retention.decision_evidence_tombstones WHERE retention_class=p_retention_class AND target_id=p_target_id AND company_id=p_company_id; RETURN jsonb_build_object('companyId',p_company_id,'retentionClass',p_retention_class,'targetId',p_target_id,'documentHash',r->>'document_hash','targetMetadataHash',encode(sha256(convert_to((r-ARRAY['document_bytes','document_byte_length','document_purged_at'])::text,'UTF8')),'hex'),'documentByteLength',coalesce(octet_length(b),t.byte_length),'bytesAvailable',b IS NOT NULL,'documentBase64',CASE WHEN p_include_document AND b IS NOT NULL THEN replace(encode(b,'base64'),E'\n','') ELSE NULL END,'purgedAt',t.created_at,'authority','none');END IF; IF p_retention_class IN('masterdata_declaration_agreement_original_bytes','masterdata_declaration_source_original_bytes','masterdata_preparation_agreement_original_bytes','masterdata_preparation_source_original_bytes','metering_contract_request_agreement_original_bytes','metering_contract_request_source_original_bytes','metering_method_event_agreement_original_bytes','metering_method_event_source_original_bytes') THEN r:=gridex_ediel_retention.contract_copy_row_v1(p_company_id,p_retention_class,p_target_id);PERFORM gridex_protected_customers.assert_document_v1(p_company_id,r);b:=decode(substr(r->>'document_bytes',3),'hex');SELECT * INTO t FROM gridex_ediel_retention.decision_evidence_tombstones WHERE retention_class=p_retention_class AND target_id=p_target_id AND company_id=p_company_id;RETURN jsonb_build_object('companyId',p_company_id,'retentionClass',p_retention_class,'targetId',p_target_id,'documentHash',r->>'document_hash','targetMetadataHash',encode(sha256(convert_to((r-ARRAY['document_bytes','document_byte_length','document_purged_at'])::text,'UTF8')),'hex'),'documentByteLength',coalesce(octet_length(b),t.byte_length),'bytesAvailable',b IS NOT NULL,'documentBase64',CASE WHEN p_include_document AND b IS NOT NULL THEN replace(encode(b,'base64'),E'\n','') ELSE NULL END,'purgedAt',t.created_at,'authority','none');END IF; IF EXISTS(SELECT FROM gridex_ediel_retention.protected_copy_specs WHERE retention_class=p_retention_class) THEN r:=gridex_ediel_retention.protected_copy_row_v1(p_company_id,p_retention_class,p_target_id);PERFORM gridex_protected_customers.assert_document_v1(p_company_id,r);b:=decode(substr(r->>'document_bytes',3),'hex');SELECT * INTO t FROM gridex_ediel_retention.decision_evidence_tombstones WHERE retention_class=p_retention_class AND target_id=p_target_id AND company_id=p_company_id;RETURN jsonb_build_object('companyId',p_company_id,'retentionClass',p_retention_class,'targetId',p_target_id,'documentHash',r->>'document_hash','targetMetadataHash',encode(sha256(convert_to((r-ARRAY['document_bytes','document_byte_length','document_purged_at'])::text,'UTF8')),'hex'),'documentByteLength',coalesce(octet_length(b),t.byte_length),'bytesAvailable',b IS NOT NULL,'documentBase64',CASE WHEN p_include_document AND b IS NOT NULL THEN replace(encode(b,'base64'),E'
','') ELSE NULL END,'purgedAt',t.created_at,'authority','none');END IF; SELECT source_table INTO STRICT tab FROM gridex_ediel_retention.decision_evidence_catalog WHERE retention_class=p_retention_class;EXECUTE format('SELECT to_jsonb(d),d.document_bytes FROM gridex_ediel_retention.%I d WHERE id=$1 AND company_id=$2 FOR SHARE',tab) INTO r,b USING p_target_id,p_company_id;IF r IS NULL THEN RAISE EXCEPTION 'decision_evidence_original_scope_required';END IF;PERFORM gridex_protected_customers.assert_document_v1(p_company_id,r);
 SELECT * INTO t FROM gridex_ediel_retention.decision_evidence_tombstones WHERE retention_class=p_retention_class AND target_id=p_target_id AND company_id=p_company_id;
 IF b IS NULL AND (t.target_id IS NULL OR r->>'document_hash' IS DISTINCT FROM t.source_hash) OR b IS NOT NULL AND encode(sha256(b),'hex') IS DISTINCT FROM r->>'document_hash' THEN RAISE EXCEPTION 'decision_evidence_original_custody_mismatch';END IF;
 IF p_retention_class='decision_evidence_policy_original_bytes' THEN PERFORM gridex_ediel_retention.require_completed_parent_purpose_disclosure_v1(p_company_id,p_target_id);END IF;
 IF p_retention_class='decision_evidence_policy_original_bytes' THEN PERFORM gridex_ediel_retention.require_completed_review_witness_disclosure_v1(p_company_id,p_actor_user_id,p_target_id,p_retention_class,p_include_document);END IF;
 RETURN jsonb_build_object('companyId',p_company_id,'retentionClass',p_retention_class,'targetId',p_target_id,'documentHash',r->>'document_hash','targetMetadataHash',encode(sha256(convert_to((r-ARRAY['document_bytes','document_byte_length','document_purged_at'])::text,'UTF8')),'hex'),'documentByteLength',coalesce(octet_length(b),t.byte_length),'bytesAvailable',b IS NOT NULL,'documentBase64',CASE WHEN p_include_document AND b IS NOT NULL THEN replace(encode(b,'base64'),E'\n','') ELSE NULL END,'purgedAt',t.created_at,'authority','none');
END$function$$ddl$;
  IF v_owner <> migration_role THEN
    EXECUTE format('SET LOCAL ROLE %I', migration_role);
    IF NOT v_had_create THEN EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', v_owner); END IF;
  END IF;
END
$replace_as_owner$;

-- 3 ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION gridex_protected_customers.import_companies_v1() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.id FROM public.gridex_user_company_ids() AS c(id) WHERE public.gridex_actor_has_company_permission(auth.uid(), c.id, 'customers.write')
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.import_companies_v1() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION gridex_protected_customers.import_companies_v1() TO authenticated;
DROP POLICY IF EXISTS protected_customer_select_guard ON public.customer_import_batches;
CREATE POLICY protected_customer_select_guard ON public.customer_import_batches AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.gridex_user_is_platform_admin()) OR company_id IN (SELECT gridex_protected_customers.import_companies_v1()));

-- Importlistan för den som får läsa men inte importera: utan filnamn, varningar och metadata.
CREATE OR REPLACE FUNCTION public.gridex_customer_import_batches_v1(p_company_id uuid)
RETURNS TABLE (id uuid, company_id uuid, source_kind text, source_type text, status text, total_rows integer, rows_total integer, created_rows integer, rows_created integer,
  failed_rows integer, rows_failed integer, created_at timestamptz, imported_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT b.id, b.company_id, b.source_kind, b.source_type, b.status, b.total_rows, b.rows_total, b.created_rows, b.rows_created, b.failed_rows, b.rows_failed, b.created_at, b.imported_at
  FROM public.customer_import_batches b WHERE b.company_id = p_company_id AND public.gridex_is_current_session_allowed() AND public.gridex_can_read_company(p_company_id)
  ORDER BY b.created_at DESC, b.id LIMIT 25
$$;
REVOKE ALL ON FUNCTION public.gridex_customer_import_batches_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_customer_import_batches_v1(uuid) TO authenticated;

-- 4 ------------------------------------------------------------------------------------------
-- Som i dag, med prövningen av kunden. Två funktioner för energidelning till hade samma brist.
CREATE OR REPLACE FUNCTION public.gridex_verify_power_of_attorney_v1(p_power_of_attorney_id uuid, p_decision_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_poa public.powers_of_attorney%rowtype;
  v_actor uuid := auth.uid();
  v_reasons jsonb;
  v_decision text := nullif(btrim(coalesce(p_decision_reason, '')), '');
  v_override boolean;
  v_verification jsonb;
begin
  -- Access is checked in the same query that locks the row, and a missing
  -- fullmakt and one in a company the caller may not write give the same
  -- error, so the RPC never reveals whether an id exists elsewhere.
  select * into v_poa from public.powers_of_attorney
   where id = p_power_of_attorney_id
     and v_actor is not null
     and public.gridex_can_write_company(company_id) is true
   for update;
  if not found then
    raise exception using errcode = '42501', message = 'power_of_attorney_not_found_or_forbidden';
  end if;
  perform gridex_protected_customers.assert_caller_v1(v_poa.company_id, v_poa.customer_id);
  if v_poa.status is distinct from 'pending_verification' then
    raise exception using errcode = '23514', message = 'power_of_attorney_not_pending_verification';
  end if;
  -- The reasons come from the stored assessment, never from the caller.
  v_reasons := case when jsonb_typeof(v_poa.metadata #> '{poa_verification,reasons}') = 'array'
                    then v_poa.metadata #> '{poa_verification,reasons}' else '[]'::jsonb end;
  v_override := v_reasons ?| array['signer_identity_mismatch', 'signer_identity_invalid', 'customer_identity_unverified'];
  if v_override and length(coalesce(v_decision, '')) < 20 then
    raise exception using errcode = '23514', message = 'power_of_attorney_verification_override_required',
      detail = 'The signer is not shown to be the customer; a reasoned decision of at least 20 characters is required.';
  end if;
  v_verification := coalesce(v_poa.metadata -> 'poa_verification', '{}'::jsonb) || jsonb_build_object(
    'status', 'verified', 'verified_by', v_actor, 'verified_at', now(), 'decision_reason', v_decision, 'reasons', v_reasons);

  perform set_config('gridex.poa_verification_rpc', 'on', true);
  update public.powers_of_attorney
     set status = 'signed',
         signed_at = coalesce(signed_at, now()),
         metadata = jsonb_set(coalesce(metadata, '{}'::jsonb), '{poa_verification}', v_verification),
         notes = case when nullif(btrim(coalesce(notes, '')), '') is null then 'Verifierad manuellt från kundkortet.'
                      else notes || E'\n\nVerifierad manuellt från kundkortet.' end,
         updated_by = v_actor
   where id = v_poa.id and company_id = v_poa.company_id;
  perform set_config('gridex.poa_verification_rpc', '', true);

  insert into public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  values (v_poa.company_id, v_actor, 'power_of_attorney', v_poa.id::text,
          case when v_override then 'power_of_attorney.verification_override' else 'power_of_attorney.verified' end,
          jsonb_build_object('status', 'pending_verification'), jsonb_build_object('status', 'signed'),
          jsonb_build_object('customer_id', v_poa.customer_id, 'reasons', v_reasons, 'decision_reason', v_decision));

  return jsonb_build_object('power_of_attorney_id', v_poa.id, 'status', 'signed', 'reasons', v_reasons,
                            'override', v_override, 'decision_reason', v_decision);
end;
$function$;

CREATE OR REPLACE FUNCTION public.gridex_transfer_metering_point_customer_v1(p_company_id uuid, p_metering_point_id uuid, p_new_customer_id uuid, p_new_customer_site_id uuid, p_effective_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_point record;
BEGIN
  IF p_company_id IS NULL OR p_metering_point_id IS NULL OR p_new_customer_id IS NULL OR p_effective_date IS NULL THEN
    RAISE EXCEPTION 'metering_point_transfer_arguments_required' USING ERRCODE = '22004';
  END IF;
  IF coalesce(current_setting('role', true), '') <> 'service_role' AND current_user <> 'service_role'
     AND NOT public.gridex_can_write_company(p_company_id) THEN
    RAISE EXCEPTION 'metering_point_transfer_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_point FROM public.metering_points
   WHERE id = p_metering_point_id AND company_id = p_company_id FOR UPDATE;
  IF v_point.id IS NULL THEN
    RAISE EXCEPTION 'metering_point_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, v_point.customer_id);
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, p_new_customer_id);
  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_new_customer_id AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'customer_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF p_new_customer_site_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.customer_sites
        WHERE id = p_new_customer_site_id AND company_id = p_company_id AND customer_id = p_new_customer_id) THEN
    RAISE EXCEPTION 'customer_site_not_owned_by_customer' USING ERRCODE = '42501';
  END IF;
  IF v_point.customer_id IS NOT DISTINCT FROM p_new_customer_id THEN
    RETURN jsonb_build_object('transferred', false, 'reason', 'already_owner');
  END IF;
  -- Automatisk flytt bara när värdena stämplas om efter period (läget 'aktiv').
  -- I läget 'logg' skulle sena värden och rättelser för den tidigare kundens
  -- period annars hamna på den nya kunden.
  IF public.gridex_metering_period_attribution_mode_v1(p_company_id) IS DISTINCT FROM 'aktiv' THEN
    RAISE EXCEPTION 'metering_point_transfer_requires_active_mode' USING ERRCODE = '23514';
  END IF;
  -- Bytesdagen får inte ligga i framtiden (svensk kalender).
  IF p_effective_date > (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'metering_point_transfer_effective_date_in_future' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.customer_supply_periods sp
        WHERE sp.company_id = p_company_id AND sp.metering_point_id = p_metering_point_id
          AND sp.customer_id IS DISTINCT FROM p_new_customer_id
          AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'planned', 'pending')
          AND coalesce(sp.actual_end_date, sp.end_date, 'infinity'::date) >= p_effective_date) THEN
    RAISE EXCEPTION 'previous_supply_period_not_ended' USING ERRCODE = '23514';
  END IF;
  -- Den tidigare ägaren måste ha en leverans på punkten som slutat före
  -- bytesdagen. Utan sådan (t.ex. en kund som fortfarande är i onboarding)
  -- flyttas punkten inte automatiskt; en handläggare avgör.
  IF v_point.customer_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.customer_supply_periods sp
        WHERE sp.company_id = p_company_id AND sp.metering_point_id = p_metering_point_id
          AND sp.customer_id = v_point.customer_id
          AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
          AND coalesce(sp.actual_end_date, sp.end_date) < p_effective_date) THEN
    RAISE EXCEPTION 'previous_supply_period_not_ended' USING ERRCODE = '23514';
  END IF;
  UPDATE public.metering_points
     SET customer_id = p_new_customer_id,
         customer_site_id = coalesce(p_new_customer_site_id, customer_site_id),
         site_id = coalesce(p_new_customer_site_id, site_id),
         updated_at = statement_timestamp()
   WHERE id = p_metering_point_id AND company_id = p_company_id;
  RETURN jsonb_build_object('transferred', true, 'previousCustomerId', v_point.customer_id, 'customerId', p_new_customer_id,
                            'effectiveDate', p_effective_date);
END
$function$;

CREATE OR REPLACE FUNCTION public.gridex_energy_sharing_transition_v1(p_company_id uuid, p_case_id uuid, p_to_status text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_case public.energy_sharing_cases%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_allowed boolean;
BEGIN
  IF p_company_id IS NULL OR p_case_id IS NULL OR p_to_status IS NULL OR length(coalesce(v_note, '')) > 1000 THEN
    RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT public.gridex_actor_has_company_permission(v_actor, p_company_id, 'ediel.energy_sharing.manage') THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_case FROM public.energy_sharing_cases
  WHERE id = p_case_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_case_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, v_case.customer_id);
  -- Samma livscykel som lib/ediel/energySharing/manualCases.ts.
  v_allowed := (v_case.status, p_to_status) IN (
    ('anmald', 'granskning'),
    ('granskning', 'komplettering'), ('granskning', 'bekraftad'), ('granskning', 'avvisad'),
    ('komplettering', 'granskning'), ('komplettering', 'avvisad'),
    ('bekraftad', 'avslutad'));
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'energy_sharing_transition_invalid:%->%', v_case.status, p_to_status USING ERRCODE = '23514';
  END IF;
  IF p_to_status IN ('komplettering', 'avvisad') AND v_note IS NULL THEN
    RAISE EXCEPTION 'energy_sharing_note_required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.energy_sharing_cases SET
    status = p_to_status,
    handler_note = coalesce(v_note, handler_note),
    confirmed_at = CASE WHEN p_to_status = 'bekraftad' THEN now() ELSE confirmed_at END,
    closed_at = CASE WHEN p_to_status IN ('avvisad', 'avslutad') THEN now() ELSE closed_at END,
    retain_until = CASE WHEN p_to_status IN ('avvisad', 'avslutad') THEN now() + interval '36 months' ELSE retain_until END,
    updated_at = now()
  WHERE id = v_case.id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, v_actor, 'energy_sharing_case', v_case.id::text, 'energy_sharing.' || p_to_status,
    jsonb_build_object('status', v_case.status), jsonb_build_object('status', p_to_status),
    jsonb_build_object('finding', 'V2-ED-DDQ', 'manual', true, 'note_recorded', v_note IS NOT NULL));
  RETURN jsonb_build_object('caseId', v_case.id, 'from', v_case.status, 'to', p_to_status);
END
$function$;

CREATE OR REPLACE FUNCTION public.gridex_energy_sharing_add_point_v1(p_company_id uuid, p_case_id uuid, p_metering_point_id text, p_point_type text, p_share numeric, p_valid_from date, p_valid_to date, p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_case public.energy_sharing_cases%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_total numeric;
  v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_case_id IS NULL OR p_metering_point_id IS NULL
     OR p_metering_point_id !~ '^[0-9]{18}$' OR p_point_type IS NULL OR p_point_type NOT IN ('uttag', 'inmatning')
     OR p_share IS NULL OR p_share <= 0 OR p_share > 1 OR p_valid_from IS NULL
     OR (p_valid_to IS NOT NULL AND p_valid_to < p_valid_from) OR length(coalesce(v_note, '')) > 1000 THEN
    RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT public.gridex_actor_has_company_permission(v_actor, p_company_id, 'ediel.energy_sharing.manage') THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_case FROM public.energy_sharing_cases
  WHERE id = p_case_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_case_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, v_case.customer_id);
  IF v_case.status IN ('avvisad', 'avslutad') THEN
    RAISE EXCEPTION 'energy_sharing_case_closed' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT FROM public.metering_points mp
    WHERE mp.company_id = p_company_id AND mp.ediel_metering_point_id = p_metering_point_id) THEN
    RAISE EXCEPTION 'energy_sharing_point_not_in_company' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(sum(p.share), 0) INTO v_total FROM public.energy_sharing_case_points p
  WHERE p.company_id = p_company_id AND p.case_id = p_case_id AND p.point_type = p_point_type
    AND p.valid_from <= coalesce(p_valid_to, 'infinity'::date)
    AND coalesce(p.valid_to, 'infinity'::date) >= p_valid_from;
  IF v_total + p_share > 1 THEN
    RAISE EXCEPTION 'energy_sharing_share_total_exceeded' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.energy_sharing_case_points (company_id, case_id, metering_point_id, point_type, share,
    valid_from, valid_to, handler_note, created_by)
  VALUES (p_company_id, p_case_id, p_metering_point_id, p_point_type, p_share, p_valid_from, p_valid_to, v_note, v_actor)
  RETURNING id INTO v_id;
  UPDATE public.energy_sharing_cases SET updated_at = now() WHERE id = p_case_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, v_actor, 'energy_sharing_case', p_case_id::text, 'energy_sharing.point_added',
    jsonb_build_object('point_id', v_id, 'metering_point_id', p_metering_point_id, 'point_type', p_point_type,
      'share', p_share, 'valid_from', p_valid_from, 'valid_to', p_valid_to),
    jsonb_build_object('finding', 'V2-ED-DDQ', 'manual', true));
  RETURN v_id;
END
$function$;

CREATE OR REPLACE FUNCTION public.gridex_energy_sharing_register_v1(p_company_id uuid, p_customer_id uuid, p_metering_point_id text, p_notified_at timestamp with time zone, p_sharing_start_date date, p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_id uuid;
BEGIN
  IF p_company_id IS NULL OR p_notified_at IS NULL OR p_metering_point_id IS NULL
     OR p_metering_point_id !~ '^[0-9]{18}$' OR length(coalesce(p_note, '')) > 1000 THEN
    RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT public.gridex_actor_has_company_permission(v_actor, p_company_id, 'ediel.energy_sharing.manage') THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, p_customer_id);
  IF p_customer_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.customers c WHERE c.id = p_customer_id AND c.company_id = p_company_id
  ) THEN
    RAISE EXCEPTION 'energy_sharing_customer_not_in_company' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.energy_sharing_cases (company_id, customer_id, metering_point_id, notified_at,
    sharing_start_date, handler_note, created_by)
  VALUES (p_company_id, p_customer_id, p_metering_point_id, p_notified_at, p_sharing_start_date,
    nullif(btrim(p_note), ''), v_actor)
  RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, v_actor, 'energy_sharing_case', v_id::text, 'energy_sharing.registered',
    jsonb_build_object('status', 'anmald', 'metering_point_id', p_metering_point_id),
    jsonb_build_object('finding', 'V2-ED-DDQ', 'manual', true));
  RETURN v_id;
END
$function$;

-- Original till ett meddelande som inte är avgjort lämnas inte ut utan behörigheten.
CREATE OR REPLACE FUNCTION public.gridex_protected_file_access_v1(p_company_id uuid, p_actor_user_id uuid, p_file_id uuid, p_subject text DEFAULT 'document'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  IF v_customer IS NULL THEN
    RETURN jsonb_build_object('access', CASE WHEN gridex_protected_customers.message_undecided_v1(p_company_id, p_actor_user_id, p_file_id) THEN 'denied' ELSE 'none' END);
  END IF;
  RETURN jsonb_build_object('customerId', v_customer,
    'access', public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, v_customer, p_subject));
END $function$;

-- 5. En ändring utan sökvillkor prövas inte mot läsregeln. En rad om en skyddad kund kunde då få en annan
--    kund och bli synlig. Varje tabell med läsregeln får samma villkor för vilka rader som får ändras.
DO $guard$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.polrelid::regclass AS relation, pg_get_expr(p.polqual, p.polrelid) AS condition FROM pg_policy p
    WHERE p.polname = 'protected_customer_select_guard' ORDER BY p.polrelid::regclass::text LOOP
    EXECUTE format('DROP POLICY IF EXISTS protected_customer_update_guard ON %s', r.relation);
    EXECUTE format('CREATE POLICY protected_customer_update_guard ON %s AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (true)', r.relation, r.condition);
  END LOOP;
END $guard$;
