-- R44.3 sistahandsleverans (B05, J06–J08, PROV.A25, G19, R11, R23, R24, Sak.S06).
-- Elmarknadslagen (2026:1281) 11 kap. 26–32 §§ och 12 kap. 4–6 §§, i kraft 2027-07-01.
--
-- Beslutet fattas av lib/ediel/rulebook/lastResort.ts. Databasen sparar underlag,
-- utfall och regelutgåva och prövar att beslutet är bundet till bolagets egen punkt
-- och till exakt en granskad områdeskoppling och en granskad publicering som gällde
-- händelsedagen. Ingenting skickas härifrån.
--
-- Ärendet ligger i customer_cases (source_business_process = 'last_resort_supply'),
-- historiken i customer_case_events och uppgifterna i customer_operation_tasks.
-- Bara områdeskopplingen och publiceringen saknar hem i dag: nätområdet (F260) i
-- platform_grid_areas är inte intäktsramens område och säger inte vem som är
-- leveransskyldig. De får tabellen last_resort_area_sources.
--
-- Ingen rättsverkan före 2027-07-01: dagen i ärendet avgör, och en händelse kan inte
-- registreras med en dag som ännu inte har inträffat.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE public.last_resort_area_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  kind text NOT NULL CHECK (kind IN ('area_link', 'publication')),
  -- Området som omfattas av intäktsramen, och versionen av områdeskartan.
  area_code text NOT NULL CHECK (area_code = btrim(area_code) AND length(area_code) BETWEEN 1 AND 100),
  area_version text NOT NULL CHECK (area_version = btrim(area_version) AND length(area_version) BETWEEN 1 AND 100),
  -- Systemansvarig för distributionssystemet (operatör).
  grid_owner_id uuid NOT NULL REFERENCES public.grid_owners(id) ON DELETE RESTRICT,
  valid_from date NOT NULL,
  -- Första dagen då uppgiften inte längre gäller. NULL: källan anger att den gäller tills vidare.
  valid_until date,
  source_reference text NOT NULL CHECK (source_reference = btrim(source_reference) AND length(source_reference) BETWEEN 1 AND 500),
  publisher text NOT NULL CHECK (publisher = btrim(publisher) AND length(publisher) BETWEEN 1 AND 200),
  published_on date,
  retrieved_on date,
  metering_point_id uuid REFERENCES public.metering_points(id) ON DELETE CASCADE,
  grid_area_code text CHECK (grid_area_code IS NULL OR (grid_area_code = btrim(grid_area_code) AND length(grid_area_code) BETWEEN 1 AND 35)),
  supplier_name text CHECK (supplier_name IS NULL OR (supplier_name = btrim(supplier_name) AND length(supplier_name) BETWEEN 1 AND 200)),
  supplier_org_number text CHECK (supplier_org_number IS NULL OR supplier_org_number ~ '^[0-9]{10}$'),
  supplier_ediel_id text CHECK (supplier_ediel_id IS NULL OR supplier_ediel_id ~ '^[0-9]{5}$'),
  registered_by uuid NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text CHECK (length(review_note) <= 1000),
  withdrawn_by uuid,
  withdrawn_at timestamptz,
  withdrawn_reason text CHECK (length(withdrawn_reason) <= 1000),
  CONSTRAINT last_resort_area_sources_validity CHECK (valid_until IS NULL OR valid_until > valid_from),
  CONSTRAINT last_resort_area_sources_shape CHECK (CASE kind
    WHEN 'area_link' THEN metering_point_id IS NOT NULL AND grid_area_code IS NOT NULL
      AND supplier_name IS NULL AND supplier_org_number IS NULL AND supplier_ediel_id IS NULL
    ELSE metering_point_id IS NULL AND grid_area_code IS NULL
      AND supplier_name IS NOT NULL AND supplier_org_number IS NOT NULL AND supplier_ediel_id IS NOT NULL
      AND published_on IS NOT NULL AND retrieved_on IS NOT NULL AND published_on <= retrieved_on
    END),
  -- Fyra ögon: den som registrerar uppgiften granskar den inte.
  CONSTRAINT last_resort_area_sources_review CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL)
    AND (reviewed_by IS NULL OR (reviewed_by <> registered_by AND review_note IS NOT NULL))),
  CONSTRAINT last_resort_area_sources_withdrawal CHECK ((withdrawn_by IS NULL) = (withdrawn_at IS NULL)
    AND (withdrawn_by IS NULL OR withdrawn_reason IS NOT NULL))
);
CREATE INDEX last_resort_area_sources_company_kind_idx ON public.last_resort_area_sources (company_id, kind, registered_at DESC);
CREATE INDEX last_resort_area_sources_grid_owner_idx ON public.last_resort_area_sources (grid_owner_id);
CREATE INDEX last_resort_area_sources_point_idx ON public.last_resort_area_sources (metering_point_id) WHERE metering_point_id IS NOT NULL;
-- Dubbel inskickning av samma uppgift ger samma rad.
CREATE UNIQUE INDEX last_resort_area_sources_link_uidx ON public.last_resort_area_sources
  (company_id, environment, metering_point_id, area_code, area_version, grid_area_code, grid_owner_id, valid_from, source_reference)
  WHERE kind = 'area_link' AND withdrawn_at IS NULL;
CREATE UNIQUE INDEX last_resort_area_sources_publication_uidx ON public.last_resort_area_sources
  (company_id, environment, area_code, area_version, grid_owner_id, supplier_org_number, supplier_ediel_id, valid_from, source_reference)
  WHERE kind = 'publication' AND withdrawn_at IS NULL;

ALTER TABLE public.last_resort_area_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.last_resort_area_sources FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.last_resort_area_sources FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.last_resort_area_sources TO authenticated, service_role;
CREATE POLICY last_resort_area_sources_company_read ON public.last_resort_area_sources
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.gridex_can_read_company(company_id));
CREATE POLICY last_resort_area_sources_permission_fence ON public.last_resort_area_sources
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'switching.read'));
-- Restriktivt bolagsskydd för alla kommandon. Klienter har bara SELECT;
-- skrivningar sker endast i funktionerna nedan.
CREATE POLICY last_resort_area_sources_company_guard ON public.last_resort_area_sources
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id))
  WITH CHECK (public.gridex_can_read_company(company_id));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('last_resort_area_sources', 'tenant',
  'Områdeskopplingar och publicerade sistahandsleverantörer per bolag (R44.3 J08, Sak.S06); company_id NOT NULL, RLS per bolag och behörighet.',
  NULL, 'migration:20261223100000')
ON CONFLICT (table_name) DO NOTHING;

-- Ett ärende per händelse och punkt. Ett återtaget ärende hindrar inte en ny registrering.
CREATE UNIQUE INDEX customer_cases_last_resort_event_uidx ON public.customer_cases
  (company_id, ((metadata #>> '{lastResort,eventKey}')))
  WHERE source_business_process = 'last_resort_supply'
    AND (metadata #>> '{lastResort,close,outcome}') IS DISTINCT FROM 'withdrawn';
-- En uppgift per ärende och slag.
CREATE UNIQUE INDEX customer_operation_tasks_last_resort_uidx ON public.customer_operation_tasks
  (company_id, ((metadata ->> 'lastResortTaskKey')))
  WHERE (metadata ->> 'lastResortTaskKey') IS NOT NULL;

CREATE FUNCTION public.gridex_last_resort_assert_actor_v1(p_company_id uuid, p_actor_user_id uuid, p_write boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_permission text;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'last_resort_forbidden' USING ERRCODE = '42501';
  END IF;
  FOREACH v_permission IN ARRAY CASE WHEN p_write
    THEN ARRAY['switching.read', 'metering.read', 'customers.read', 'switching.write', 'metering.write']
    ELSE ARRAY['switching.read', 'metering.read', 'customers.read'] END LOOP
    IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, v_permission) IS NOT TRUE THEN
      RAISE EXCEPTION 'last_resort_forbidden' USING ERRCODE = '42501';
    END IF;
  END LOOP;
  IF p_write AND NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id AND c.status IN ('active', 'onboarding')) THEN
    RAISE EXCEPTION 'last_resort_company_not_operational' USING ERRCODE = '42501';
  END IF;
END
$$;

-- Ansvarig person: aktiv medlem i bolaget som själv får handlägga ärendet.
CREATE FUNCTION public.gridex_last_resort_may_be_responsible_v1(p_company_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT FROM public.company_memberships m
      WHERE m.company_id = p_company_id AND m.user_id = p_user_id AND m.status = 'active' AND m.is_active)
    AND public.gridex_actor_has_company_permission(p_user_id, p_company_id, 'switching.write') IS TRUE
    AND public.gridex_actor_has_company_permission(p_user_id, p_company_id, 'metering.write') IS TRUE
$$;

CREATE FUNCTION public.gridex_last_resort_source_json_v1(p_source public.last_resort_area_sources)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', p_source.id, 'environment', p_source.environment, 'kind', p_source.kind,
    'areaCode', p_source.area_code, 'areaVersion', p_source.area_version, 'gridOwnerId', p_source.grid_owner_id,
    'gridOwnerName', (SELECT g.name FROM public.grid_owners g WHERE g.id = p_source.grid_owner_id),
    'validFrom', p_source.valid_from, 'validUntil', p_source.valid_until, 'sourceReference', p_source.source_reference,
    'publisher', p_source.publisher, 'publishedOn', p_source.published_on, 'retrievedOn', p_source.retrieved_on,
    'meteringPointId', p_source.metering_point_id, 'gridAreaCode', p_source.grid_area_code,
    'supplierName', p_source.supplier_name, 'supplierOrgNumber', p_source.supplier_org_number,
    'supplierEdielId', p_source.supplier_ediel_id, 'registeredBy', p_source.registered_by,
    'reviewed', p_source.reviewed_at IS NOT NULL, 'reviewedBy', p_source.reviewed_by, 'reviewedAt', p_source.reviewed_at)
$$;

-- Ett enda sammanhängande underlag för prövningen: bolagets identitet, punkten, alla
-- områdeskopplingar och publiceringar som inte är återtagna, eget publicerat utbud och
-- ärendet med historik och uppgifter. Utan ärende och punkt lämnas bara valen.
CREATE FUNCTION public.gridex_last_resort_read_v1(
  p_company_id uuid, p_actor_user_id uuid, p_case_id uuid DEFAULT NULL, p_point_reference text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_company public.companies%rowtype;
  v_case public.customer_cases%rowtype;
  v_point public.metering_points%rowtype;
  v_customer uuid;
  v_ids uuid[];
  v_result jsonb;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id, p_actor_user_id, false);
  SELECT * INTO STRICT v_company FROM public.companies c WHERE c.id = p_company_id;
  v_result := jsonb_build_object(
    'company', jsonb_build_object('id', v_company.id, 'name', coalesce(v_company.legal_name, v_company.name),
      'orgNumber', coalesce(v_company.normalized_org_number, public.gridex_normalize_org_number(v_company.organization_number)),
      'environment', v_company.operating_environment,
      'productionEdielId', coalesce(nullif(btrim(v_company.production_ediel_id), ''), nullif(btrim(v_company.ediel_id), '')),
      'testEdielId', coalesce(nullif(btrim(v_company.test_ediel_id), ''), nullif(btrim(v_company.ediel_id), ''))),
    'responsibles', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.user_id, 'name', coalesce(nullif(btrim(u.full_name), ''), u.email, m.user_id::text))
        ORDER BY coalesce(nullif(btrim(u.full_name), ''), u.email), m.user_id), '[]'::jsonb)
      FROM public.company_memberships m LEFT JOIN public.user_profiles u ON u.id = m.user_id
      WHERE m.company_id = p_company_id AND m.status = 'active' AND m.is_active
        AND public.gridex_last_resort_may_be_responsible_v1(p_company_id, m.user_id)),
    'gridOwners', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'edielId', g.ediel_id) ORDER BY g.name, g.id), '[]'::jsonb)
      FROM public.grid_owners g WHERE (g.company_id = p_company_id OR g.company_id IS NULL) AND g.is_active));
  IF p_case_id IS NULL AND p_point_reference IS NULL THEN RETURN v_result; END IF;

  IF p_case_id IS NOT NULL THEN
    SELECT * INTO v_case FROM public.customer_cases c
      WHERE c.id = p_case_id AND c.company_id = p_company_id AND c.source_business_process = 'last_resort_supply';
    IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_case_not_found' USING ERRCODE = 'P0002'; END IF;
    SELECT * INTO v_point FROM public.metering_points mp WHERE mp.id = v_case.metering_point_id AND mp.company_id = p_company_id;
  ELSE
    SELECT array_agg(mp.id) INTO v_ids FROM public.metering_points mp
      WHERE mp.company_id = p_company_id AND mp.archived_at IS NULL
        AND p_point_reference IN (mp.ediel_metering_point_id, mp.metering_point_id, mp.meter_point_id);
    IF cardinality(v_ids) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'last_resort_point_not_found' USING ERRCODE = 'P0002';
    END IF;
    SELECT * INTO v_point FROM public.metering_points mp WHERE mp.id = v_ids[1];
  END IF;
  IF v_point.id IS NULL THEN RAISE EXCEPTION 'last_resort_point_not_found' USING ERRCODE = 'P0002'; END IF;
  -- Ärendet följer den kund det gäller, också om anläggningen senare får en ny kund.
  v_customer := coalesce(v_case.customer_id, v_point.customer_id);

  RETURN v_result || jsonb_build_object(
    'point', jsonb_build_object('id', v_point.id, 'customerId', v_customer,
      'siteId', coalesce(v_point.site_id, v_point.customer_site_id),
      'reference', coalesce(v_point.ediel_metering_point_id, v_point.metering_point_id, v_point.meter_point_id),
      'direction', CASE v_point.product_direction WHEN 'consumption' THEN 'withdrawal' WHEN 'production' THEN 'injection' END,
      'gridAreaCode', nullif(btrim(v_point.grid_area_code), ''), 'gridOwnerId', v_point.grid_owner_id),
    'links', (SELECT coalesce(jsonb_agg(public.gridex_last_resort_source_json_v1(s) ORDER BY s.valid_from, s.id), '[]'::jsonb)
      FROM public.last_resort_area_sources s
      WHERE s.company_id = p_company_id AND s.kind = 'area_link' AND s.withdrawn_at IS NULL AND s.metering_point_id = v_point.id),
    'publications', (SELECT coalesce(jsonb_agg(public.gridex_last_resort_source_json_v1(s) ORDER BY s.valid_from, s.id), '[]'::jsonb)
      FROM public.last_resort_area_sources s
      WHERE s.company_id = p_company_id AND s.kind = 'publication' AND s.withdrawn_at IS NULL
        AND s.area_code IN (SELECT l.area_code FROM public.last_resort_area_sources l
          WHERE l.company_id = p_company_id AND l.kind = 'area_link' AND l.withdrawn_at IS NULL AND l.metering_point_id = v_point.id)),
    -- Det utbud bolaget självt har publicerat för förbrukning. Avslutade erbjudanden följer med,
    -- eftersom valet prövas mot utbudet den dag det gjordes.
    'offers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'seriesId', o.version_series_id, 'version', o.version_number,
        'name', o.public_name, 'contractType', o.contract_type, 'noticeMonths', o.notice_months,
        'fixedWeightPercent', o.fixed_weight_percent, 'validFrom', o.valid_from, 'validTo', o.valid_to,
        'publishedAt', o.published_at, 'closedAt', o.closed_at, 'archivedAt', o.archived_at) ORDER BY o.public_name, o.version_number, o.id), '[]'::jsonb)
      FROM public.public_contract_offers o
      WHERE o.company_id = p_company_id AND o.energy_direction = 'consumption' AND o.is_public AND o.published_at IS NOT NULL),
    'contracts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'number', k.contract_number, 'status', k.status) ORDER BY k.created_at DESC, k.id), '[]'::jsonb)
      FROM public.customer_contracts k
      WHERE k.company_id = p_company_id AND k.customer_id = v_customer AND k.metering_point_id = v_point.id
        AND k.status IN ('signed', 'active')),
    'case', CASE WHEN v_case.id IS NULL THEN NULL ELSE jsonb_build_object('id', v_case.id, 'customerId', v_case.customer_id,
      'status', v_case.status, 'priority', v_case.priority, 'title', v_case.title, 'nextAction', v_case.next_action,
      'assignedTo', v_case.assigned_to, 'createdAt', v_case.created_at, 'updatedAt', v_case.updated_at,
      'state', v_case.metadata -> 'lastResort') END,
    'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'type', e.event_type, 'status', e.event_status,
        'message', e.message, 'payload', e.payload, 'createdBy', e.created_by, 'createdAt', e.created_at) ORDER BY e.created_at DESC, e.id), '[]'::jsonb)
      FROM public.customer_case_events e WHERE e.company_id = p_company_id AND e.customer_case_id = v_case.id),
    'tasks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'type', t.task_type, 'status', t.status, 'title', t.title,
        'description', t.description, 'dueAt', t.due_at, 'assignedTo', t.assigned_to, 'draft', t.metadata ->> 'draft') ORDER BY t.created_at, t.id), '[]'::jsonb)
      FROM public.customer_operation_tasks t
      WHERE t.company_id = p_company_id AND t.metadata ->> 'lastResortCaseId' = v_case.id::text));
END
$$;

CREATE FUNCTION public.gridex_last_resort_register_source_v1(p_company_id uuid, p_actor_user_id uuid, p_source jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_environment text;
  v_kind text := p_source ->> 'kind';
  v_owner uuid := (p_source ->> 'gridOwnerId')::uuid;
  v_point uuid := (p_source ->> 'meteringPointId')::uuid;
  v_id uuid;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id, p_actor_user_id, true);
  SELECT c.operating_environment INTO v_environment FROM public.companies c WHERE c.id = p_company_id;
  IF v_environment IS NULL OR v_environment NOT IN ('test', 'production') THEN
    RAISE EXCEPTION 'last_resort_environment_unknown' USING ERRCODE = '22023';
  END IF;
  IF v_kind IS NULL OR v_kind NOT IN ('area_link', 'publication') THEN
    RAISE EXCEPTION 'last_resort_source_invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.grid_owners g WHERE g.id = v_owner AND (g.company_id = p_company_id OR g.company_id IS NULL)) THEN
    RAISE EXCEPTION 'last_resort_grid_owner_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF v_kind = 'area_link' AND NOT EXISTS (SELECT FROM public.metering_points mp WHERE mp.id = v_point AND mp.company_id = p_company_id) THEN
    RAISE EXCEPTION 'last_resort_point_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF (p_source ->> 'retrievedOn')::date > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'last_resort_source_invalid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.last_resort_area_sources (company_id, environment, kind, area_code, area_version, grid_owner_id, valid_from,
    valid_until, source_reference, publisher, published_on, retrieved_on, metering_point_id, grid_area_code, supplier_name,
    supplier_org_number, supplier_ediel_id, registered_by)
  VALUES (p_company_id, v_environment, v_kind, p_source ->> 'areaCode', p_source ->> 'areaVersion', v_owner,
    (p_source ->> 'validFrom')::date, (p_source ->> 'validUntil')::date, p_source ->> 'sourceReference', p_source ->> 'publisher',
    (p_source ->> 'publishedOn')::date, (p_source ->> 'retrievedOn')::date, v_point, p_source ->> 'gridAreaCode',
    p_source ->> 'supplierName', p_source ->> 'supplierOrgNumber', p_source ->> 'supplierEdielId', p_actor_user_id)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('status', 'existing'); END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  SELECT p_company_id, p_actor_user_id, 'last_resort_area_source', v_id::text, 'last_resort.source_registered',
    public.gridex_last_resort_source_json_v1(s), jsonb_build_object('finding', 'R44.3 J08')
  FROM public.last_resort_area_sources s WHERE s.id = v_id;
  RETURN jsonb_build_object('status', 'created', 'sourceId', v_id);
END
$$;

-- Granskar eller återtar en uppgift. Svaret anger bolagets öppna ärenden som beror av den;
-- de ska prövas på nytt mot den koppling som gällde händelsedagen.
CREATE FUNCTION public.gridex_last_resort_review_source_v1(
  p_company_id uuid, p_actor_user_id uuid, p_source_id uuid, p_decision text, p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_source public.last_resort_area_sources%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_status text;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id, p_actor_user_id, true);
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'withdraw') OR v_note IS NULL OR length(v_note) > 1000 THEN
    RAISE EXCEPTION 'last_resort_source_review_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_source FROM public.last_resort_area_sources s
    WHERE s.id = p_source_id AND s.company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_source_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_source.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'last_resort_source_withdrawn' USING ERRCODE = '55000';
  END IF;
  IF p_decision = 'approve' THEN
    IF v_source.registered_by = p_actor_user_id THEN
      RAISE EXCEPTION 'last_resort_separate_reviewer_required' USING ERRCODE = '42501';
    END IF;
    v_status := CASE WHEN v_source.reviewed_at IS NULL THEN 'approved' ELSE 'existing' END;
    UPDATE public.last_resort_area_sources s SET reviewed_by = p_actor_user_id, reviewed_at = now(), review_note = v_note
      WHERE s.id = v_source.id AND s.reviewed_at IS NULL;
  ELSE
    -- Den som registrerade en ogranskad uppgift får rätta sitt eget fel. En granskad uppgift
    -- återtas av någon annan än den som registrerade den.
    IF v_source.reviewed_at IS NOT NULL AND v_source.registered_by = p_actor_user_id THEN
      RAISE EXCEPTION 'last_resort_separate_reviewer_required' USING ERRCODE = '42501';
    END IF;
    v_status := 'withdrawn';
    UPDATE public.last_resort_area_sources s SET withdrawn_by = p_actor_user_id, withdrawn_at = now(), withdrawn_reason = v_note
      WHERE s.id = v_source.id;
  END IF;
  IF v_status <> 'existing' THEN
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'last_resort_area_source', v_source.id::text, 'last_resort.source_' || v_status,
      jsonb_build_object('note', v_note), jsonb_build_object('finding', 'R44.3 J08'));
  END IF;
  RETURN jsonb_build_object('status', v_status, 'caseIds', (
    SELECT coalesce(jsonb_agg(c.id ORDER BY c.created_at, c.id), '[]'::jsonb) FROM public.customer_cases c
    WHERE c.company_id = p_company_id AND c.source_business_process = 'last_resort_supply'
      AND c.status NOT IN ('resolved', 'cancelled', 'closed') AND c.metadata #>> '{lastResort,environment}' = v_source.environment
      AND (c.metering_point_id = v_source.metering_point_id
        OR v_source.id::text IN (c.metadata #>> '{lastResort,review,linkSourceId}', c.metadata #>> '{lastResort,review,publicationSourceId}')
        OR (v_source.kind = 'publication' AND EXISTS (SELECT FROM public.last_resort_area_sources l
          WHERE l.company_id = p_company_id AND l.kind = 'area_link' AND l.withdrawn_at IS NULL
            AND l.environment = v_source.environment AND l.metering_point_id = c.metering_point_id AND l.area_code = v_source.area_code)))));
END
$$;

-- Prövar att det sparade utfallet hör till bolagets fakta. Funktionen väljer inget utfall.
CREATE FUNCTION public.gridex_last_resort_assert_state_v1(p_company_id uuid, p_point_id uuid, p_state jsonb, p_tasks jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Stockholm')::date;
  v_day date := (p_state ->> 'day')::date;
  v_kind text := p_state ->> 'kind';
  v_effect text := p_state #>> '{review,effect}';
  v_status text := p_state #>> '{review,decision,status}';
  v_forecast numeric := (p_state #>> '{forecast,kwh}')::numeric;
  v_link public.last_resort_area_sources%rowtype;
  v_publication public.last_resort_area_sources%rowtype;
BEGIN
  IF jsonb_typeof(p_state) IS DISTINCT FROM 'object' OR jsonb_typeof(p_tasks) IS DISTINCT FROM 'array'
     OR v_day IS NULL OR v_kind IS NULL OR v_kind NOT IN ('request', 'takeover')
     OR (v_kind = 'takeover') IS DISTINCT FROM ((p_state ->> 'section') IS NOT NULL AND p_state ->> 'section' IN ('26', '27'))
     OR coalesce(p_state ->> 'direction', '') NOT IN ('withdrawal', 'injection')
     OR coalesce(p_state ->> 'environment', '') NOT IN ('test', 'production')
     OR nullif(p_state #>> '{basis,source}', '') IS NULL OR nullif(p_state #>> '{basis,reference}', '') IS NULL
     OR (p_state ->> 'dueOn')::date IS NULL
     OR nullif(p_state #>> '{review,edition,id}', '') IS NULL OR coalesce(p_state #>> '{review,edition,decisionSha256}', '') !~ '^[0-9a-f]{64}$'
     OR (p_state #>> '{review,reviewedOn}')::date IS DISTINCT FROM v_today
     OR (p_state #>> '{forecast,kwh}' IS NOT NULL AND (v_forecast < 0
       OR nullif(p_state #>> '{forecast,source}', '') IS NULL OR nullif(p_state #>> '{forecast,reference}', '') IS NULL)) THEN
    RAISE EXCEPTION 'last_resort_state_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_day > v_today THEN RAISE EXCEPTION 'last_resort_day_in_future' USING ERRCODE = '22023'; END IF;
  IF v_kind = 'request' AND p_state ->> 'direction' <> 'withdrawal' THEN
    RAISE EXCEPTION 'last_resort_request_requires_consumption' USING ERRCODE = '22023';
  END IF;
  IF public.gridex_last_resort_may_be_responsible_v1(p_company_id, (p_state ->> 'responsibleUserId')::uuid) IS NOT TRUE THEN
    RAISE EXCEPTION 'last_resort_responsible_invalid' USING ERRCODE = '42501';
  END IF;

  -- Reglerna gäller från 2027-07-01. Ett tidigare ärende får inget utfall och ingen uppgift.
  IF v_day < DATE '2027-07-01' THEN
    IF v_effect IS DISTINCT FROM 'none' OR v_status IS DISTINCT FROM 'outside_period' OR jsonb_array_length(p_tasks) <> 0
       OR p_state #>> '{review,decision,supplier}' IS NOT NULL OR p_state -> 'steps' IS DISTINCT FROM '{}'::jsonb THEN
      RAISE EXCEPTION 'last_resort_before_effective_date' USING ERRCODE = '22023';
    END IF;
    RETURN;
  END IF;

  IF ((v_effect, v_status) IN (('urgent', 'urgent_review'), ('urgent', 'request_conditions_met'), ('urgent', 'takeover_review'),
      ('deliver_on_request', 'request_conditions_met'), ('other_supplier', 'request_conditions_met'),
      ('no_duty', 'outside_request_threshold'), ('takeover', 'takeover_review'))) IS NOT TRUE
     OR (v_status IN ('request_conditions_met', 'outside_request_threshold') AND v_kind <> 'request')
     OR (v_status = 'takeover_review' AND v_kind <> 'takeover')
     -- 12 kap. 4 §: skyldigheten gäller inte vid 100 000 kilowattimmar eller mer.
     OR (v_status = 'request_conditions_met' AND (v_forecast < 100000) IS NOT TRUE)
     OR (v_status = 'outside_request_threshold' AND (v_forecast >= 100000) IS NOT TRUE)
     OR (v_status = 'takeover_review' AND p_state #>> '{review,decision,balanceFrom}' IS DISTINCT FROM p_state ->> 'day') THEN
    RAISE EXCEPTION 'last_resort_outcome_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_effect = 'urgent' THEN RETURN; END IF;

  -- Punkt och nät binds till exakt en granskad områdesversion och en granskad publicering för dagen.
  SELECT * INTO v_link FROM public.last_resort_area_sources s
    WHERE s.id = (p_state #>> '{review,linkSourceId}')::uuid AND s.company_id = p_company_id AND s.kind = 'area_link' FOR SHARE;
  SELECT * INTO v_publication FROM public.last_resort_area_sources s
    WHERE s.id = (p_state #>> '{review,publicationSourceId}')::uuid AND s.company_id = p_company_id AND s.kind = 'publication' FOR SHARE;
  IF v_link.id IS NULL OR v_publication.id IS NULL
     OR v_link.withdrawn_at IS NOT NULL OR v_publication.withdrawn_at IS NOT NULL
     OR v_link.reviewed_at IS NULL OR v_publication.reviewed_at IS NULL
     OR v_link.environment <> p_state ->> 'environment' OR v_publication.environment <> v_link.environment
     OR v_link.metering_point_id <> p_point_id OR v_link.grid_area_code IS DISTINCT FROM p_state ->> 'gridAreaCode'
     OR v_publication.area_code <> v_link.area_code OR v_publication.area_version <> v_link.area_version
     OR v_publication.grid_owner_id <> v_link.grid_owner_id OR v_publication.published_on > v_day
     OR v_day < v_link.valid_from OR v_day >= coalesce(v_link.valid_until, 'infinity'::date)
     OR v_day < v_publication.valid_from OR v_day >= coalesce(v_publication.valid_until, 'infinity'::date)
     OR (SELECT count(*) FROM public.last_resort_area_sources s WHERE s.company_id = p_company_id AND s.kind = 'area_link'
       AND s.environment = v_link.environment AND s.withdrawn_at IS NULL AND s.metering_point_id = p_point_id
       AND v_day >= s.valid_from AND v_day < coalesce(s.valid_until, 'infinity'::date)) <> 1
     OR (SELECT count(*) FROM public.last_resort_area_sources s WHERE s.company_id = p_company_id AND s.kind = 'publication'
       AND s.environment = v_link.environment AND s.withdrawn_at IS NULL AND s.area_code = v_link.area_code
       AND v_day >= s.valid_from AND v_day < coalesce(s.valid_until, 'infinity'::date)) <> 1 THEN
    RAISE EXCEPTION 'last_resort_sources_changed' USING ERRCODE = '40001';
  END IF;
  -- Leverans och övertagande är bolagets skyldighet bara när bolaget självt är publicerat.
  IF v_effect IN ('deliver_on_request', 'takeover') AND NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id
    AND right(coalesce(c.normalized_org_number, public.gridex_normalize_org_number(c.organization_number)), 10) = v_publication.supplier_org_number) THEN
    RAISE EXCEPTION 'last_resort_supplier_not_company' USING ERRCODE = '22023';
  END IF;
  IF v_effect = 'takeover' AND p_state ->> 'notifyingGridOwnerId' IS DISTINCT FROM v_link.grid_owner_id::text THEN
    RAISE EXCEPTION 'last_resort_outcome_invalid' USING ERRCODE = '22023';
  END IF;
END
$$;

-- Håller uppgifterna i takt med ärendet: planerade uppgifter finns och är öppna hos
-- ansvarig, övriga avslutas. En uppgift som stängts vid sidan av ärendet öppnas igen
-- så länge ärendet saknar steget.
CREATE FUNCTION public.gridex_last_resort_sync_tasks_v1(p_case public.customer_cases, p_tasks jsonb, p_actor_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_state jsonb := p_case.metadata -> 'lastResort';
  v_outcome text := p_case.metadata #>> '{lastResort,close,outcome}';
  v_task jsonb;
BEGIN
  IF EXISTS (SELECT FROM jsonb_array_elements(p_tasks) t WHERE t ->> 'type' IS NULL
      OR t ->> 'type' NOT IN ('last_resort_urgent_review', 'last_resort_request', 'last_resort_takeover', 'last_resort_information', 'last_resort_contract_followup')
      OR nullif(t ->> 'title', '') IS NULL OR length(t ->> 'title') > 200 OR length(coalesce(t ->> 'description', '')) > 2000
      OR length(coalesce(t ->> 'draft', '')) > 4000 OR (t ->> 'dueOn')::date IS NULL
      -- Servern räknar ut dygnets slut (stockholmDayEndUtc). Här prövas bara att tiden ligger på måldagen.
      OR ((t ->> 'dueAt')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date IS DISTINCT FROM (t ->> 'dueOn')::date) THEN
    RAISE EXCEPTION 'last_resort_tasks_invalid' USING ERRCODE = '22023';
  END IF;
  UPDATE public.customer_operation_tasks t SET
    status = CASE WHEN CASE t.task_type
        WHEN 'last_resort_urgent_review' THEN v_state #>> '{review,effect}' <> 'urgent'
        WHEN 'last_resort_takeover' THEN v_state #> '{steps,takeover}' IS NOT NULL
        WHEN 'last_resort_information' THEN v_state #> '{steps,information}' IS NOT NULL
        WHEN 'last_resort_contract_followup' THEN v_state #> '{steps,contractFollowUp}' IS NOT NULL
        ELSE v_outcome IS NOT NULL AND v_outcome <> 'withdrawn' END THEN 'done' ELSE 'cancelled' END,
    resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id
  WHERE t.company_id = p_case.company_id AND t.metadata ->> 'lastResortCaseId' = p_case.id::text
    AND t.status IN ('open', 'in_progress', 'blocked')
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_tasks) planned WHERE planned ->> 'type' = t.task_type);
  FOR v_task IN SELECT value FROM jsonb_array_elements(p_tasks) LOOP
    INSERT INTO public.customer_operation_tasks AS task (company_id, customer_id, site_id, metering_point_id, task_type, status,
      priority, title, description, assigned_to, due_at, metadata, created_by, updated_by)
    VALUES (p_case.company_id, p_case.customer_id, p_case.site_id, p_case.metering_point_id, v_task ->> 'type', 'open',
      CASE v_task ->> 'type' WHEN 'last_resort_urgent_review' THEN 'critical' WHEN 'last_resort_request' THEN 'normal' ELSE 'high' END,
      v_task ->> 'title', v_task ->> 'description', p_case.assigned_to,
      (v_task ->> 'dueAt')::timestamptz,
      jsonb_strip_nulls(jsonb_build_object('createdBy', 'last_resort_supply', 'lastResortTaskKey', p_case.id::text || ':' || (v_task ->> 'type'),
        'lastResortCaseId', p_case.id, 'draft', v_task ->> 'draft', 'editionId', v_state #>> '{review,edition,id}')),
      p_actor_user_id, p_actor_user_id)
    ON CONFLICT (company_id, ((metadata ->> 'lastResortTaskKey'))) WHERE (metadata ->> 'lastResortTaskKey') IS NOT NULL DO UPDATE SET
      status = CASE WHEN task.status IN ('open', 'in_progress', 'blocked') THEN task.status ELSE 'open' END,
      resolved_at = NULL, title = excluded.title, description = excluded.description, assigned_to = excluded.assigned_to,
      due_at = excluded.due_at, metadata = task.metadata || excluded.metadata, updated_at = now(), updated_by = p_actor_user_id;
  END LOOP;
END
$$;

CREATE FUNCTION public.gridex_last_resort_event_v1(p_case public.customer_cases, p_event_type text, p_message text, p_actor_user_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  -- Ögonblicksbild: underlag, utfall, regelutgåva och de områdesuppgifter som användes.
  INSERT INTO public.customer_case_events (company_id, customer_case_id, customer_id, event_type, event_status, message, payload, created_by)
  SELECT p_case.company_id, p_case.id, p_case.customer_id, p_event_type,
    CASE p_case.metadata #>> '{lastResort,review,effect}' WHEN 'urgent' THEN 'warning' ELSE 'info' END, p_message,
    jsonb_build_object('state', p_case.metadata -> 'lastResort', 'sources', (
      SELECT coalesce(jsonb_agg(public.gridex_last_resort_source_json_v1(s) ORDER BY s.kind), '[]'::jsonb) FROM public.last_resort_area_sources s
      WHERE s.company_id = p_case.company_id AND s.id::text IN (p_case.metadata #>> '{lastResort,review,linkSourceId}',
        p_case.metadata #>> '{lastResort,review,publicationSourceId}'))),
    p_actor_user_id
$$;

-- Mottagen Z04A från 2027-07-01 är nätets anmälan till sistahandsleverantören (PRODAT 27.A §2.1).
-- Paragraf, dag och ansvarig framgår inte av meddelandet. En person registrerar därför ärendet.
CREATE FUNCTION public.gridex_last_resort_notice_task_v1(p_company_id uuid, p_message_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_message public.ediel_messages%rowtype;
  v_id uuid;
BEGIN
  SELECT * INTO v_message FROM public.ediel_messages m WHERE m.id = p_message_id AND m.company_id = p_company_id
    AND m.direction = 'inbound' AND m.message_family = 'PRODAT' AND m.message_code = 'Z04';
  IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_message_not_in_company' USING ERRCODE = '42501'; END IF;
  IF (coalesce(v_message.message_received_at, v_message.created_at) AT TIME ZONE 'Europe/Stockholm')::date < DATE '2027-07-01' THEN
    RETURN 'not_applicable';
  END IF;
  IF EXISTS (SELECT FROM public.customer_cases c WHERE c.company_id = p_company_id
    AND c.source_ediel_message_id = p_message_id AND c.source_business_process = 'last_resort_supply') THEN
    RETURN 'registered';
  END IF;
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, site_id, metering_point_id, task_type, status, priority, title, description, metadata)
  VALUES (p_company_id, v_message.customer_id, v_message.site_id, v_message.metering_point_id, 'last_resort_notice', 'open', 'critical',
    'Registrera anmälan om sistahandsleverans',
    'Nätet har skickat ett Z04A. Kontrollera anmälan och registrera ett ärende så snart som möjligt. Övertagandet och informationen till kunden följs i ärendet.',
    jsonb_build_object('createdBy', 'last_resort_supply', 'lastResortTaskKey', 'notice:' || p_message_id, 'lastResortMessageId', p_message_id))
  ON CONFLICT (company_id, ((metadata ->> 'lastResortTaskKey'))) WHERE (metadata ->> 'lastResortTaskKey') IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;
  RETURN CASE WHEN v_id IS NULL THEN 'existing' ELSE 'created' END;
END
$$;

CREATE FUNCTION public.gridex_last_resort_open_case_v1(p_company_id uuid, p_actor_user_id uuid, p_case jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_state jsonb := p_case -> 'state';
  v_tasks jsonb := p_case -> 'tasks';
  v_effect text := p_case #>> '{state,review,effect}';
  v_message uuid := (p_case ->> 'sourceMessageId')::uuid;
  v_point public.metering_points%rowtype;
  v_case public.customer_cases%rowtype;
  v_key text;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id, p_actor_user_id, true);
  SELECT * INTO v_point FROM public.metering_points mp
    WHERE mp.id = (p_case ->> 'meteringPointId')::uuid AND mp.company_id = p_company_id AND mp.archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_point_not_in_company' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT FROM public.customers c WHERE c.id = v_point.customer_id AND c.company_id = p_company_id) THEN
    RAISE EXCEPTION 'last_resort_customer_missing' USING ERRCODE = '42501';
  END IF;
  IF (CASE v_point.product_direction WHEN 'consumption' THEN 'withdrawal' WHEN 'production' THEN 'injection' END) IS DISTINCT FROM v_state ->> 'direction' THEN
    RAISE EXCEPTION 'last_resort_direction_unknown' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id AND c.operating_environment = v_state ->> 'environment') THEN
    RAISE EXCEPTION 'last_resort_environment_unknown' USING ERRCODE = '22023';
  END IF;
  IF v_message IS NOT NULL AND NOT EXISTS (SELECT FROM public.ediel_messages m
    WHERE m.id = v_message AND m.company_id = p_company_id AND m.direction = 'inbound') THEN
    RAISE EXCEPTION 'last_resort_message_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF v_state ->> 'notifyingGridOwnerId' IS NOT NULL AND NOT EXISTS (SELECT FROM public.grid_owners g
    WHERE g.id = (v_state ->> 'notifyingGridOwnerId')::uuid AND (g.company_id = p_company_id OR g.company_id IS NULL)) THEN
    RAISE EXCEPTION 'last_resort_grid_owner_not_in_company' USING ERRCODE = '42501';
  END IF;
  PERFORM public.gridex_last_resort_assert_state_v1(p_company_id, v_point.id, v_state, v_tasks);
  IF ((p_case ->> 'nextActionDueAt')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date IS DISTINCT FROM (v_state ->> 'dueOn')::date THEN
    RAISE EXCEPTION 'last_resort_state_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_state -> 'steps' IS DISTINCT FROM '{}'::jsonb OR v_state ->> 'close' IS NOT NULL THEN
    RAISE EXCEPTION 'last_resort_state_invalid' USING ERRCODE = '22023';
  END IF;

  -- Samma händelse för samma punkt och dag är samma ärende, också vid omtag.
  v_key := concat_ws('|', v_state ->> 'environment', v_state ->> 'kind', coalesce(v_state ->> 'section', '-'), v_point.id, v_state ->> 'day');
  INSERT INTO public.customer_cases (id, company_id, customer_id, site_id, metering_point_id, case_type, status, priority, title,
    description, next_action, next_action_due_at, assigned_to, source, source_business_process, source_ediel_message_id, metadata,
    tenant_visible, created_by, updated_by, closed_at)
  VALUES ((p_case ->> 'caseId')::uuid, p_company_id, v_point.customer_id, coalesce(v_point.site_id, v_point.customer_site_id), v_point.id, 'other',
    CASE v_effect WHEN 'none' THEN 'closed' WHEN 'urgent' THEN 'action_required' WHEN 'takeover' THEN 'action_required' ELSE 'open' END,
    CASE v_effect WHEN 'urgent' THEN 'urgent' WHEN 'takeover' THEN 'high' ELSE 'normal' END,
    CASE WHEN v_state ->> 'kind' = 'request' THEN 'Sistahandsleverans: begäran om leverans'
      WHEN v_state ->> 'direction' = 'injection' THEN 'Sistahandsleverans: övertagande av inmatning'
      ELSE 'Sistahandsleverans: övertagande av uttag' END,
    NULL, left(p_case ->> 'nextAction', 500),
    CASE WHEN v_effect <> 'none' THEN (p_case ->> 'nextActionDueAt')::timestamptz END,
    (v_state ->> 'responsibleUserId')::uuid, 'last_resort_supply', 'last_resort_supply', v_message,
    jsonb_build_object('lastResort', v_state || jsonb_build_object('eventKey', v_key, 'revision', 1)), true,
    p_actor_user_id, p_actor_user_id, CASE WHEN v_effect = 'none' THEN now() END)
  ON CONFLICT (company_id, ((metadata #>> '{lastResort,eventKey}')))
    WHERE source_business_process = 'last_resort_supply' AND (metadata #>> '{lastResort,close,outcome}') IS DISTINCT FROM 'withdrawn' DO NOTHING
  RETURNING * INTO v_case;
  IF v_case.id IS NULL THEN
    SELECT * INTO STRICT v_case FROM public.customer_cases c WHERE c.company_id = p_company_id
      AND c.source_business_process = 'last_resort_supply' AND c.metadata #>> '{lastResort,eventKey}' = v_key
      AND (c.metadata #>> '{lastResort,close,outcome}') IS DISTINCT FROM 'withdrawn';
    RETURN jsonb_build_object('status', 'existing', 'caseId', v_case.id);
  END IF;
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id
    WHERE t.company_id = p_company_id AND t.metadata ->> 'lastResortTaskKey' = 'notice:' || v_message AND t.status IN ('open', 'in_progress', 'blocked');
  PERFORM public.gridex_last_resort_sync_tasks_v1(v_case, v_tasks, p_actor_user_id);
  PERFORM public.gridex_last_resort_event_v1(v_case, 'last_resort_opened', 'Ärendet registrerades och prövades.', p_actor_user_id);
  RETURN jsonb_build_object('status', 'created', 'caseId', v_case.id);
END
$$;

CREATE FUNCTION public.gridex_last_resort_update_case_v1(
  p_company_id uuid, p_actor_user_id uuid, p_case_id uuid, p_expected_revision integer, p_change jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_case public.customer_cases%rowtype;
  v_old jsonb;
  v_state jsonb := p_change -> 'state';
  v_tasks jsonb := p_change -> 'tasks';
  v_effect text := p_change #>> '{state,review,effect}';
  v_outcome text := p_change #>> '{state,close,outcome}';
  v_contract uuid := (p_change #>> '{state,close,contractId}')::uuid;
  v_event text := p_change ->> 'event';
  v_today date := (now() AT TIME ZONE 'Europe/Stockholm')::date;
  v_info jsonb := p_change #> '{state,steps,information}';
  v_step jsonb;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id, p_actor_user_id, true);
  SELECT * INTO v_case FROM public.customer_cases c
    WHERE c.id = p_case_id AND c.company_id = p_company_id AND c.source_business_process = 'last_resort_supply' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'last_resort_case_not_found' USING ERRCODE = 'P0002'; END IF;
  v_old := v_case.metadata -> 'lastResort';
  IF v_case.status IN ('resolved', 'cancelled', 'closed') THEN RAISE EXCEPTION 'last_resort_case_closed' USING ERRCODE = '55000'; END IF;
  IF (v_old ->> 'revision')::integer IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'last_resort_revision_conflict' USING ERRCODE = '40001';
  END IF;
  IF v_event IS NULL OR v_event NOT IN ('last_resort_reviewed', 'last_resort_choice', 'last_resort_step', 'last_resort_closed')
     OR (v_event = 'last_resort_closed') IS DISTINCT FROM (v_outcome IS NOT NULL)
     -- Händelsen och redan registrerade steg ändras aldrig i efterhand.
     OR jsonb_build_array(v_state -> 'kind', v_state -> 'section', v_state -> 'day', v_state -> 'environment', v_state -> 'direction', v_state -> 'basis')
       IS DISTINCT FROM jsonb_build_array(v_old -> 'kind', v_old -> 'section', v_old -> 'day', v_old -> 'environment', v_old -> 'direction', v_old -> 'basis')
     OR (v_state -> 'steps') @> (v_old -> 'steps') IS NOT TRUE THEN
    RAISE EXCEPTION 'last_resort_state_invalid' USING ERRCODE = '22023';
  END IF;
  IF v_state ->> 'notifyingGridOwnerId' IS NOT NULL AND NOT EXISTS (SELECT FROM public.grid_owners g
    WHERE g.id = (v_state ->> 'notifyingGridOwnerId')::uuid AND (g.company_id = p_company_id OR g.company_id IS NULL)) THEN
    RAISE EXCEPTION 'last_resort_grid_owner_not_in_company' USING ERRCODE = '42501';
  END IF;
  PERFORM public.gridex_last_resort_assert_state_v1(p_company_id, v_case.metering_point_id, v_state, v_tasks);
  IF ((p_change ->> 'nextActionDueAt')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date IS DISTINCT FROM (v_state ->> 'dueOn')::date THEN
    RAISE EXCEPTION 'last_resort_state_invalid' USING ERRCODE = '22023';
  END IF;

  -- 11 kap. 29–30 §§: villkor med högst 14 dagars uppsägningstid och utan pris bestämt för viss
  -- tid, och en uppmaning med en sista dag. Gäller elanvändare, inte elproducenter.
  IF v_info IS NOT NULL AND (nullif(v_info ->> 'reference', '') IS NULL
     OR ((v_info ->> 'informedOn')::date BETWEEN (v_state ->> 'day')::date AND v_today) IS NOT TRUE
     OR (v_state ->> 'direction' = 'withdrawal' AND (((v_info ->> 'noticeDays')::integer BETWEEN 0 AND 14) IS NOT TRUE
       OR (v_info ->> 'priceFixedForPeriod')::boolean IS NOT FALSE OR nullif(v_info ->> 'termsOfferId', '') IS NULL
       OR ((v_info ->> 'contractBy')::date > (v_info ->> 'informedOn')::date) IS NOT TRUE))
     OR (v_state ->> 'direction' = 'injection' AND v_info ->> 'contractBy' IS NOT NULL)) THEN
    RAISE EXCEPTION 'last_resort_information_invalid' USING ERRCODE = '22023';
  END IF;
  -- Steg hör till ett beslutat övertagande. Finns ett nytt steg ska utfallet vara övertagande.
  FOR v_step IN SELECT value FROM jsonb_each(v_state -> 'steps') LOOP
    IF nullif(v_step ->> 'reference', '') IS NULL OR v_state ->> 'kind' <> 'takeover' THEN
      RAISE EXCEPTION 'last_resort_step_invalid' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF v_state -> 'steps' <> v_old -> 'steps' AND v_effect <> 'takeover' THEN
    RAISE EXCEPTION 'last_resort_step_invalid' USING ERRCODE = '22023';
  END IF;

  IF v_outcome IS NOT NULL THEN
    IF jsonb_array_length(v_tasks) <> 0 OR nullif(btrim(v_state #>> '{close,note}'), '') IS NULL
       OR (CASE v_outcome
         WHEN 'withdrawn' THEN true
         WHEN 'contract_started' THEN v_effect = 'deliver_on_request' AND v_state #>> '{review,decision,agreementChoice,status}' = 'matched' AND v_contract IS NOT NULL
         WHEN 'declined_no_duty' THEN v_effect = 'no_duty'
         WHEN 'referred_other_supplier' THEN v_effect = 'other_supplier'
         WHEN 'takeover_completed' THEN v_effect = 'takeover' AND v_state #> '{steps,takeover}' IS NOT NULL AND v_info IS NOT NULL
           AND (v_state ->> 'direction' = 'injection' OR v_state #> '{steps,contractFollowUp}' IS NOT NULL)
         ELSE false END) IS NOT TRUE THEN
      RAISE EXCEPTION 'last_resort_close_not_allowed' USING ERRCODE = '22023';
    END IF;
    IF v_contract IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_contracts k WHERE k.id = v_contract AND k.company_id = p_company_id
      AND k.customer_id = v_case.customer_id AND k.metering_point_id = v_case.metering_point_id AND k.status IN ('signed', 'active')) THEN
      RAISE EXCEPTION 'last_resort_contract_not_in_case' USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.customer_cases c SET
    status = CASE WHEN v_outcome = 'withdrawn' THEN 'cancelled' WHEN v_outcome IS NOT NULL THEN 'resolved'
      WHEN v_effect IN ('urgent', 'takeover') THEN 'action_required' ELSE 'open' END,
    priority = CASE v_effect WHEN 'urgent' THEN 'urgent' WHEN 'takeover' THEN 'high' ELSE 'normal' END,
    next_action = CASE WHEN v_outcome IS NULL THEN left(p_change ->> 'nextAction', 500) END,
    next_action_due_at = CASE WHEN v_outcome IS NULL THEN (p_change ->> 'nextActionDueAt')::timestamptz END,
    assigned_to = (v_state ->> 'responsibleUserId')::uuid,
    customer_contract_id = coalesce(v_contract, c.customer_contract_id),
    metadata = c.metadata || jsonb_build_object('lastResort', v_state || jsonb_build_object('eventKey', v_old -> 'eventKey', 'revision', p_expected_revision + 1)),
    resolved_at = CASE WHEN v_outcome IS NOT NULL THEN now() END,
    closed_at = CASE WHEN v_outcome IS NOT NULL THEN now() END,
    updated_at = now(), updated_by = p_actor_user_id
  WHERE c.id = v_case.id
  RETURNING * INTO v_case;
  PERFORM public.gridex_last_resort_sync_tasks_v1(v_case, v_tasks, p_actor_user_id);
  PERFORM public.gridex_last_resort_event_v1(v_case, v_event, left(p_change ->> 'message', 500), p_actor_user_id);
  RETURN jsonb_build_object('status', 'updated', 'caseId', v_case.id, 'revision', p_expected_revision + 1);
END
$$;

REVOKE ALL ON FUNCTION public.gridex_last_resort_assert_actor_v1(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_last_resort_may_be_responsible_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_last_resort_source_json_v1(public.last_resort_area_sources) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_last_resort_assert_state_v1(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_last_resort_sync_tasks_v1(public.customer_cases, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_last_resort_event_v1(public.customer_cases, text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_last_resort_read_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_last_resort_register_source_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_last_resort_review_source_v1(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_last_resort_notice_task_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_last_resort_open_case_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_last_resort_update_case_v1(uuid, uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_last_resort_read_v1(uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_last_resort_register_source_v1(uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_last_resort_review_source_v1(uuid, uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_last_resort_notice_task_v1(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_last_resort_open_case_v1(uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_last_resort_update_case_v1(uuid, uuid, uuid, integer, jsonb) TO service_role;

RESET statement_timeout;
RESET lock_timeout;
