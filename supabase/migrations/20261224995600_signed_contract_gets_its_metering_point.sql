-- Ett signerat avtal utan mätpunkt får sin mätpunkt när den blir känd, en enda gång.
--
-- Kunden signerar utan anläggnings-ID, fullmakten används och nätägaren svarar med ID. Avtalets mätpunkt förblev tom och
-- kunde inte sättas efter signering, så Z03 kunde inte bindas och Z04 nekades (normal_z04_owned_signed_contract_scope_required):
-- ingen leveransperiod och ingen faktura.
--   * Kopplingen sker i samma transaktion som mätpunkten skapas, kompletteras eller väljs på bytesärendet, oavsett väg
--     (Z02/Z06, manuellt svar, personal, import, webb, partner), alltså innan Z03 kan bindas.
--   * Mätpunkten ska höra till avtalets bolag, kund och anläggning och vara entydig, eller vara bytesärendets egen.
--   * Finns flera möjliga får personalen välja. En satt mätpunkt byts aldrig.
--   * Avtalslåset (record_c40a67d5fa7766230451_guard_v1) är oförändrat och nekar fortfarande varje direkt ändring av fältet.
--     Värdet sätts av en trigger efter låset och bara från en oanvänd bevisrad som ingen roll kan skriva. Det signerade
--     dokumentet, prisbilden och deras hash rörs inte.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

-- Mätpunkter på anläggningen som avtalet kan gälla: med ID, inte avslutade, förbrukning. Finns aktiva räknas bara de
-- (samma regel som selectContractMeteringPoint). Null om någon av dem hör till en annan kund.
CREATE FUNCTION gridex_billing_source.site_usable_metering_points_v1(p_company uuid, p_customer uuid, p_site uuid) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $f$
  WITH usable AS (
    SELECT m.id, m.customer_id, m.status = 'active' AS active FROM public.metering_points m
    WHERE m.company_id = p_company AND p_site IN (m.site_id, m.customer_site_id) AND m.archived_at IS NULL AND m.closed_at IS NULL
      AND lower(btrim(m.status)) NOT IN ('closed', 'inactive', 'archived', 'ended', 'terminated', 'removed', 'cancelled')
      AND lower(coalesce(nullif(btrim(m.product_direction), ''), m.measurement_type)) NOT LIKE 'production%'
      AND coalesce(nullif(btrim(m.ediel_metering_point_id), ''), nullif(btrim(m.meter_point_id), ''), nullif(btrim(m.metering_point_id), '')) IS NOT NULL)
  SELECT CASE WHEN bool_and(u.customer_id IS NOT DISTINCT FROM p_customer) THEN array_agg(u.id ORDER BY u.id) END
  FROM usable u WHERE u.active OR NOT EXISTS (SELECT FROM usable a WHERE a.active)
$f$;

-- Samma urval före signering och vid avtalsbyte. En mätpunkt utan ID kan ersättas av nätägarens och fylls därför inte i.
CREATE OR REPLACE FUNCTION gridex_billing_source.site_single_metering_point_v1(p_company uuid, p_customer uuid, p_site uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog AS $f$
  SELECT CASE WHEN cardinality(p) = 1 THEN p[1] END FROM gridex_billing_source.site_usable_metering_points_v1(p_company, p_customer, p_site) p
$f$;

CREATE TABLE public.customer_contract_metering_point_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  contract_id uuid NOT NULL UNIQUE REFERENCES public.customer_contracts(id) ON DELETE CASCADE,
  metering_point_id uuid NOT NULL,
  -- Mätpunkts-ID så som det var när avtalet kopplades.
  external_point_id text NOT NULL,
  source text NOT NULL CHECK (source IN ('grid_owner', 'switch_request', 'registered_point', 'staff')),
  source_details jsonb NOT NULL DEFAULT '{}',
  actor_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  applied_at timestamptz,
  CONSTRAINT customer_contract_metering_point_links_customer_fkey FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id) ON DELETE CASCADE,
  CONSTRAINT customer_contract_metering_point_links_point_fkey FOREIGN KEY (company_id, metering_point_id) REFERENCES public.metering_points(company_id, id) ON DELETE CASCADE,
  CONSTRAINT customer_contract_metering_point_links_staff CHECK (source <> 'staff' OR actor_user_id IS NOT NULL)
);
CREATE INDEX customer_contract_metering_point_links_customer_idx ON public.customer_contract_metering_point_links (customer_id, company_id);
CREATE INDEX customer_contract_metering_point_links_point_idx ON public.customer_contract_metering_point_links (company_id, metering_point_id);
ALTER TABLE public.customer_contract_metering_point_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_contract_metering_point_links FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_contract_metering_point_links TO service_role;
COMMENT ON TABLE public.customer_contract_metering_point_links IS 'Beviset för mätpunkten på ett avtal som signerades utan. Skrivs bara av security definer-funktioner.';
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('customer_contract_metering_point_links', 'tenant', 'Mätpunkt på signerat avtal; company_id NOT NULL. Skrivs bara av security definer-funktioner.', NULL, 'migration:20261224995600')
ON CONFLICT (table_name) DO NOTHING;

-- Namnet sorteras efter customer_contracts_lock_signed: låset har redan prövat satsen.
CREATE FUNCTION public.gridex_apply_contract_metering_point_link_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  point public.metering_points%ROWTYPE;
BEGIN
  SELECT m.* INTO point FROM public.customer_contract_metering_point_links l
    JOIN public.metering_points m ON m.id = l.metering_point_id AND m.company_id = l.company_id AND m.customer_id = l.customer_id
    WHERE l.contract_id = old.id AND l.applied_at IS NULL AND (l.company_id, l.customer_id) = (old.company_id, old.customer_id)
      AND coalesce(old.customer_site_id, old.site_id) IN (m.site_id, m.customer_site_id);
  IF FOUND THEN
    new.metering_point_id := point.id;
    IF nullif(btrim(new.price_area_used), '') IS NULL AND upper(btrim(coalesce(point.price_area_code, point.price_area))) IN ('SE1', 'SE2', 'SE3', 'SE4') THEN
      new.price_area_used := upper(btrim(coalesce(point.price_area_code, point.price_area)));
    END IF;
    new.grid_area_code_used := coalesce(nullif(btrim(new.grid_area_code_used), ''), upper(nullif(btrim(point.grid_area_code), '')));
    UPDATE public.customer_contract_metering_point_links l SET applied_at = clock_timestamp() WHERE l.contract_id = old.id;
  END IF;
  RETURN new;
END
$f$;
REVOKE ALL ON FUNCTION public.gridex_apply_contract_metering_point_link_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER customer_contracts_metering_point_link_v1 BEFORE UPDATE ON public.customer_contracts
  FOR EACH ROW WHEN (old.metering_point_id IS NULL AND new.metering_point_id IS NULL AND old.status IN ('signed', 'active') AND old.signed_at IS NOT NULL)
  EXECUTE FUNCTION public.gridex_apply_contract_metering_point_link_v1();

-- Kopplar avtalet till en bestämd mätpunkt. Svarar med vad som hände; ändrar inget om något inte stämmer.
CREATE FUNCTION gridex_billing_source.link_contract_metering_point_v1(p_contract uuid, p_point uuid, p_source text, p_details jsonb, p_actor uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  c public.customer_contracts%ROWTYPE;
  m public.metering_points%ROWTYPE;
  v_external text;
BEGIN
  SELECT * INTO c FROM public.customer_contracts x WHERE x.id = p_contract FOR UPDATE;
  IF c.metering_point_id IS NOT NULL THEN RETURN CASE WHEN c.metering_point_id = p_point THEN 'linked' ELSE 'already_set' END; END IF;
  IF c.id IS NULL OR c.signed_at IS NULL OR c.status NOT IN ('signed', 'active') OR c.energy_direction <> 'consumption' THEN RETURN 'not_applicable'; END IF;
  SELECT * INTO m FROM public.metering_points x WHERE x.id = p_point AND (x.company_id, x.customer_id) = (c.company_id, c.customer_id)
    AND coalesce(c.customer_site_id, c.site_id) IN (x.site_id, x.customer_site_id) AND x.archived_at IS NULL AND x.closed_at IS NULL;
  v_external := coalesce(nullif(btrim(m.ediel_metering_point_id), ''), nullif(btrim(m.meter_point_id), ''), nullif(btrim(m.metering_point_id), ''));
  IF v_external IS NULL THEN RETURN 'point_not_on_site'; END IF;
  -- En leverans eller ett avtalsbyte som redan gäller avtalet säger vilken mätpunkt det är.
  IF EXISTS (SELECT FROM public.customer_supply_periods p WHERE p.company_id = c.company_id AND p.contract_id = c.id AND p.status <> 'cancelled' AND p.metering_point_id IS DISTINCT FROM p_point)
    OR EXISTS (SELECT FROM public.customer_supply_contract_changes x WHERE x.company_id = c.company_id AND x.new_contract_id = c.id AND x.status IN ('planned', 'applied') AND x.metering_point_id IS DISTINCT FROM p_point) THEN
    RETURN 'supply_on_other_point'; END IF;
  -- Avtalets elområde är en del av priset. Ligger mätpunkten i ett annat behövs ett nytt avtal.
  IF upper(btrim(c.price_area_used)) <> upper(btrim(coalesce(m.price_area_code, m.price_area))) AND upper(btrim(coalesce(m.price_area_code, m.price_area))) IN ('SE1', 'SE2', 'SE3', 'SE4') THEN
    RETURN 'price_area_mismatch'; END IF;
  -- Ett Z03 som är bundet men inte skickat bär avtalets hash. Det får gå iväg först; den dagliga körningen kopplar sedan.
  IF EXISTS (SELECT FROM gridex_received_sources.switch_originals o JOIN public.ediel_messages e ON e.id = o.message_id AND e.company_id = o.company_id
    WHERE o.company_id = c.company_id AND o.contract_id = c.id AND e.message_sent_at IS NULL AND e.status IN ('draft', 'prepared', 'queued', 'sending')) THEN RETURN 'waiting_for_dispatch'; END IF;

  INSERT INTO public.customer_contract_metering_point_links (company_id, customer_id, contract_id, metering_point_id, external_point_id, source, source_details, actor_user_id)
    VALUES (c.company_id, c.customer_id, c.id, p_point, v_external, p_source, jsonb_strip_nulls(coalesce(p_details, '{}')), p_actor);
  UPDATE public.customer_contracts x SET updated_at = clock_timestamp() WHERE x.id = c.id AND x.company_id = c.company_id;
  IF NOT EXISTS (SELECT FROM public.customer_contracts x WHERE x.id = c.id AND x.metering_point_id = p_point) THEN
    RAISE EXCEPTION 'contract_metering_point_link_failed' USING ERRCODE = '55000'; END IF;

  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action, old_values, new_values, metadata)
    VALUES (c.company_id, p_actor, CASE WHEN p_actor IS NULL THEN 'system' ELSE 'user' END, CASE WHEN p_actor IS NULL THEN 'contract_metering_point' END,
      'customer_contract', c.id::text, 'customer_contract.metering_point_linked', jsonb_build_object('metering_point_id', NULL), jsonb_build_object('metering_point_id', p_point),
      jsonb_strip_nulls(jsonb_build_object('customer_id', c.customer_id, 'source', p_source, 'source_details', p_details, 'document_sha256', c.document_sha256)));
  UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = now(), updated_at = now(), updated_by = p_actor, metering_point_id = p_point
    WHERE t.company_id = c.company_id AND t.customer_id = c.customer_id AND t.task_type = 'contract_metering_point' AND t.status IN ('open', 'in_progress', 'blocked')
      AND t.metadata ->> 'contract_id' = c.id::text;
  -- Avtalets bytesjobb gäller samma mätpunkt; ett som väntade på valet fortsätter.
  UPDATE public.customer_operation_jobs j SET metering_point_id = p_point, updated_at = now(),
      status = CASE WHEN p_source = 'staff' AND j.status = 'needs_review' THEN 'queued' ELSE j.status END,
      attempts = CASE WHEN p_source = 'staff' AND j.status = 'needs_review' THEN 0 ELSE j.attempts END,
      run_after = CASE WHEN p_source = 'staff' AND j.status = 'needs_review' THEN now() ELSE j.run_after END
    WHERE j.company_id = c.company_id AND j.customer_id = c.customer_id AND j.payload ->> 'contract_id' = c.id::text AND j.metering_point_id IS NULL
      AND j.job_type IN ('start_supplier_switch', 'recheck_switch_readiness') AND j.status IN ('queued', 'waiting_response', 'needs_review');
  RETURN 'linked';
END
$f$;

-- Hittar avtalets mätpunkt och kopplar den, eller öppnar en uppgift när personalen måste välja.
CREATE FUNCTION gridex_billing_source.resolve_contract_metering_point_v1(p_contract uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  c public.customer_contracts%ROWTYPE;
  m public.metering_points%ROWTYPE;
  v_switches uuid[];
  v_points uuid[];
  v_source text;
  v_result text := 'choice_required';
BEGIN
  SELECT * INTO c FROM public.customer_contracts x WHERE x.id = p_contract;
  IF c.id IS NULL OR c.metering_point_id IS NOT NULL OR c.signed_at IS NULL OR c.status NOT IN ('signed', 'active') OR c.energy_direction <> 'consumption'
    OR coalesce(c.customer_site_id, c.site_id) IS NULL THEN RETURN 'not_applicable'; END IF;
  SELECT array_agg(DISTINCT s.metering_point_id) INTO v_points FROM public.supplier_switch_requests s
    WHERE s.company_id = c.company_id AND s.customer_id = c.customer_id AND coalesce(s.customer_contract_id, s.contract_id) = c.id AND s.metering_point_id IS NOT NULL
      AND s.status NOT IN ('cancelled', 'rejected', 'failed');
  IF cardinality(v_points) = 1 THEN
    v_source := 'switch_request';
    SELECT array_agg(s.id ORDER BY s.id) INTO v_switches FROM public.supplier_switch_requests s
      WHERE s.company_id = c.company_id AND coalesce(s.customer_contract_id, s.contract_id) = c.id AND s.metering_point_id = v_points[1];
  ELSIF v_points IS NULL THEN
    v_points := gridex_billing_source.site_usable_metering_points_v1(c.company_id, c.customer_id, coalesce(c.customer_site_id, c.site_id));
  END IF;
  IF cardinality(v_points) = 1 THEN
    SELECT * INTO m FROM public.metering_points x WHERE x.id = v_points[1];
    v_source := coalesce(v_source, CASE WHEN m.facility_data_verified_at IS NOT NULL THEN 'grid_owner' ELSE 'registered_point' END);
    v_result := gridex_billing_source.link_contract_metering_point_v1(c.id, m.id, v_source, jsonb_build_object('switch_request_ids', to_jsonb(v_switches),
      'verified_at', m.facility_data_verified_at, 'grid_owner_id', m.grid_owner_id, 'message_id', coalesce(m.metadata ->> 'z02_message_id', m.metadata ->> 'source_message_id'),
      'request_id', coalesce(m.metadata ->> 'facility_response_request_id', m.metadata ->> 'customer_info_request_id'), 'channel', m.metadata ->> 'facility_response_source'), NULL);
    IF v_result <> 'price_area_mismatch' THEN RETURN v_result; END IF;
  END IF;
  IF coalesce(cardinality(v_points), 0) = 0 THEN RETURN 'no_point'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('contract_metering_point:' || c.id::text, 0));
  IF NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = c.company_id AND t.customer_id = c.customer_id AND t.task_type = 'contract_metering_point'
    AND t.status IN ('open', 'in_progress', 'blocked') AND t.metadata ->> 'contract_id' = c.id::text) THEN
    INSERT INTO public.customer_operation_tasks (company_id, customer_id, site_id, task_type, status, priority, title, description, metadata)
      VALUES (c.company_id, c.customer_id, coalesce(c.customer_site_id, c.site_id), 'contract_metering_point', 'open', 'high',
        CASE v_result WHEN 'price_area_mismatch' THEN 'Avtalet och mätpunkten har olika elområde' ELSE 'Välj mätpunkt för det signerade avtalet' END,
        CASE v_result WHEN 'price_area_mismatch' THEN 'Mätpunkten ligger i ett annat elområde än det avtalet är signerat för. Kontrollera anläggningen. Stämmer mätpunktens elområde behöver kunden ett nytt avtal. Leverantörsbytet kan inte skickas förrän det är löst.'
          ELSE 'Avtalet signerades utan mätpunkt och det finns flera möjliga på anläggningen. Välj rätt mätpunkt på avtalet på kundkortet. Leverantörsbytet kan inte skickas förrän det är gjort.' END,
        jsonb_build_object('contract_id', c.id, 'reason', v_result, 'candidate_metering_point_ids', to_jsonb(v_points)));
  END IF;
  RETURN v_result;
END
$f$;

-- Tre lägen där mätpunkten blir känd: på anläggningen, på bytesärendet och när avtalet signeras eller kopplas till anläggningen.
CREATE FUNCTION public.gridex_link_contract_metering_point_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  v_contract uuid;
BEGIN
  IF tg_table_name = 'metering_points' THEN
    FOR v_contract IN SELECT c.id FROM public.customer_contracts c WHERE c.company_id = new.company_id AND c.customer_id = new.customer_id AND c.metering_point_id IS NULL
      AND c.signed_at IS NOT NULL AND c.status IN ('signed', 'active') AND coalesce(c.customer_site_id, c.site_id) IN (new.site_id, new.customer_site_id) ORDER BY c.id LOOP
      PERFORM gridex_billing_source.resolve_contract_metering_point_v1(v_contract);
    END LOOP;
  ELSIF tg_table_name = 'supplier_switch_requests' THEN
    PERFORM gridex_billing_source.resolve_contract_metering_point_v1(c.id) FROM public.customer_contracts c
      WHERE c.id = coalesce(new.customer_contract_id, new.contract_id) AND c.company_id = new.company_id AND c.metering_point_id IS NULL;
  ELSE
    PERFORM gridex_billing_source.resolve_contract_metering_point_v1(new.id);
  END IF;
  RETURN NULL;
END
$f$;
CREATE TRIGGER zz_metering_points_link_contract_v1 AFTER INSERT OR UPDATE OF company_id, customer_id, site_id, customer_site_id, status, archived_at, closed_at, meter_point_id,
  metering_point_id, ediel_metering_point_id, measurement_type, product_direction ON public.metering_points
  FOR EACH ROW EXECUTE FUNCTION public.gridex_link_contract_metering_point_tg_v1();
CREATE TRIGGER zz_supplier_switch_link_contract_v1 AFTER INSERT OR UPDATE OF metering_point_id, contract_id, customer_contract_id ON public.supplier_switch_requests
  FOR EACH ROW WHEN (new.metering_point_id IS NOT NULL AND coalesce(new.customer_contract_id, new.contract_id) IS NOT NULL)
  EXECUTE FUNCTION public.gridex_link_contract_metering_point_tg_v1();
CREATE TRIGGER zzz_customer_contracts_link_metering_point_v1 AFTER INSERT OR UPDATE OF status, signed_at, site_id, customer_site_id ON public.customer_contracts
  FOR EACH ROW WHEN (new.metering_point_id IS NULL AND new.signed_at IS NOT NULL AND new.status IN ('signed', 'active'))
  EXECUTE FUNCTION public.gridex_link_contract_metering_point_tg_v1();

-- Personalens val när anläggningen har flera mätpunkter.
CREATE FUNCTION public.gridex_choose_contract_metering_point_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_metering_point_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '5s' AS $f$
DECLARE
  v_result text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL
    OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'contracts.write'), false) THEN
    RAISE EXCEPTION 'contract_metering_point_forbidden' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT FROM public.customer_contracts c WHERE (c.id, c.company_id, c.customer_id) = (p_contract_id, p_company_id, p_customer_id)) THEN
    RAISE EXCEPTION 'contract_metering_point_contract_missing' USING ERRCODE = 'P0002'; END IF;
  v_result := CASE WHEN p_metering_point_id = ANY (SELECT unnest(gridex_billing_source.site_usable_metering_points_v1(c.company_id, c.customer_id, coalesce(c.customer_site_id, c.site_id)))
      FROM public.customer_contracts c WHERE c.id = p_contract_id)
    THEN gridex_billing_source.link_contract_metering_point_v1(p_contract_id, p_metering_point_id, 'staff', '{}', p_actor_user_id) ELSE 'point_not_on_site' END;
  RETURN jsonb_build_object('status', v_result);
END
$f$;

-- Daglig kontroll: avtal som signerades före den här ändringen, och sådana som väntade på ett Z03.
CREATE FUNCTION public.gridex_link_missing_contract_metering_points_v1(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  v_contract uuid;
  v_linked integer := 0;
  v_failed integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'contract_metering_point_forbidden' USING ERRCODE = '42501'; END IF;
  FOR v_contract IN SELECT c.id FROM public.customer_contracts c
    WHERE c.metering_point_id IS NULL AND c.signed_at IS NOT NULL AND c.status IN ('signed', 'active') AND c.energy_direction = 'consumption'
      AND EXISTS (SELECT FROM public.metering_points m WHERE m.company_id = c.company_id AND m.customer_id = c.customer_id AND coalesce(c.customer_site_id, c.site_id) IN (m.site_id, m.customer_site_id))
      AND NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id = c.company_id AND t.customer_id = c.customer_id AND t.task_type = 'contract_metering_point'
        AND t.status IN ('open', 'in_progress', 'blocked') AND t.metadata ->> 'contract_id' = c.id::text)
    ORDER BY c.updated_at DESC, c.id LIMIT least(greatest(coalesce(p_limit, 0), 0), 1000) LOOP
    BEGIN
      IF gridex_billing_source.resolve_contract_metering_point_v1(v_contract) = 'linked' THEN v_linked := v_linked + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      RAISE WARNING 'contract_metering_point_link_failed % %', v_contract, SQLSTATE;
    END;
  END LOOP;
  RETURN jsonb_build_object('linked', v_linked, 'failed', v_failed);
END
$f$;

REVOKE ALL ON FUNCTION gridex_billing_source.site_usable_metering_points_v1(uuid, uuid, uuid), gridex_billing_source.link_contract_metering_point_v1(uuid, uuid, text, jsonb, uuid),
  gridex_billing_source.resolve_contract_metering_point_v1(uuid), public.gridex_link_contract_metering_point_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_choose_contract_metering_point_v1(uuid, uuid, uuid, uuid, uuid), public.gridex_link_missing_contract_metering_points_v1(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_choose_contract_metering_point_v1(uuid, uuid, uuid, uuid, uuid), public.gridex_link_missing_contract_metering_points_v1(integer) TO service_role;

COMMIT;
