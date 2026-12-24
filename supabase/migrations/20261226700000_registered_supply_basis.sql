-- R44.5.6 PB.03, fält 262, NY.53, NY.63, NY.13: registrerat underlag som en andra person
-- har godkänt gäller i stället för det signerade kvittot, för Z03 och Z08H.
--
-- Det signerade kvittot fortsätter att gälla oförändrat. Ett original som har lämnats med kvitto
-- prövas bara mot kvittot. Finns en gällande signerad deklaration av balansansvarig för avtalet
-- avgör den ensam; bolagets registrering används när ingen sådan finns.
--
-- En återkallelse stoppar bara. Den gör aldrig att en äldre uppgift eller en annan källa börjar
-- gälla i stället, eftersom en person räcker för att återkalla men två behövs för att godkänna.
--
-- 1. Bolagets balansansvarig: samma register som i dag (gridex_brp_changes.registry_grounds)
--    får riktning och en väg in. En handläggare registrerar per nätområde och riktning med
--    originalet, en annan behörig person godkänner. Först då skapas registerraden.
-- 2. Z03: kundens signerade och arkiverade avtal är grunden. Balansansvarig, mätmetod och
--    kunduppgifter kan styrkas med registrerade och godkända uppgifter.
-- 3. Z08H: hävningen i det egna avtalsregistret är grunden, tillsammans med originalet, den
--    oberoende granskningen och en godkänd balansansvarig för uttag.
--
-- Z09D, Z09B, Z09F och Z09G läser fortfarande bara signerade källor. Inget sänds härifrån.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Registrering och granskning av bolagets balansansvarig
-- ---------------------------------------------------------------------------

CREATE TABLE gridex_brp_changes.registry_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  grid_area_code text NOT NULL CHECK (grid_area_code = btrim(grid_area_code) AND length(grid_area_code) BETWEEN 1 AND 35),
  -- Förbrukning och produktion registreras var för sig. NY.63: den ena gäller aldrig för den andra.
  direction text NOT NULL CHECK (direction IN ('consumption', 'production')),
  dso_actor_id uuid NOT NULL REFERENCES public.platform_market_actors(id) ON DELETE RESTRICT,
  brp_actor_id uuid NOT NULL REFERENCES public.platform_market_actors(id) ON DELETE RESTRICT,
  dso_ediel_id text NOT NULL CHECK (dso_ediel_id ~ '^[0-9]{5}$'),
  brp_ediel_id text NOT NULL CHECK (brp_ediel_id ~ '^[0-9]{5}$'),
  valid_from timestamptz NOT NULL,
  -- Första tidpunkten då uppgiften inte längre gäller. NULL: tills vidare.
  valid_to timestamptz,
  source_reference text NOT NULL CHECK (source_reference = btrim(source_reference) AND length(source_reference) BETWEEN 1 AND 500),
  source_version text NOT NULL CHECK (source_version = btrim(source_version) AND length(source_version) BETWEEN 1 AND 100),
  source_mime_type text NOT NULL CHECK (source_mime_type IN ('application/pdf', 'text/plain')),
  source_original bytea NOT NULL CHECK (octet_length(source_original) BETWEEN 1 AND 10485760),
  source_sha256 text NOT NULL CHECK (source_sha256 = encode(sha256(source_original), 'hex')),
  registered_by uuid NOT NULL REFERENCES auth.users(id),
  registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT registry_registrations_period CHECK (isfinite(valid_from) AND (valid_to IS NULL OR (isfinite(valid_to) AND valid_to > valid_from))),
  CONSTRAINT registry_registrations_registrant_key UNIQUE (id, company_id, registered_by)
);
CREATE INDEX registry_registrations_scope_idx ON gridex_brp_changes.registry_registrations
  (company_id, environment, grid_area_code, direction, valid_from DESC);
CREATE INDEX registry_registrations_dso_actor_idx ON gridex_brp_changes.registry_registrations (dso_actor_id);
CREATE INDEX registry_registrations_brp_actor_idx ON gridex_brp_changes.registry_registrations (brp_actor_id);

CREATE TABLE gridex_brp_changes.registry_registration_reviews (
  registration_id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  registered_by uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected', 'withdrawn')),
  reviewer_user_id uuid NOT NULL REFERENCES auth.users(id),
  reason text NOT NULL CHECK (reason = btrim(reason) AND length(reason) BETWEEN 1 AND 2000),
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT registry_registration_reviews_registration_fkey FOREIGN KEY (registration_id, company_id, registered_by)
    REFERENCES gridex_brp_changes.registry_registrations (id, company_id, registered_by) ON DELETE RESTRICT,
  -- Fyra ögon: den som registrerade uppgiften godkänner eller avvisar den inte. Den får bara ta tillbaka den.
  CONSTRAINT registry_registration_reviews_separate_person CHECK (decision = 'withdrawn' OR reviewer_user_id <> registered_by)
);

ALTER TABLE gridex_brp_changes.registry_grounds
  ADD COLUMN direction text,
  ADD COLUMN registration_id uuid REFERENCES gridex_brp_changes.registry_registrations(id) ON DELETE RESTRICT,
  ADD CONSTRAINT registry_grounds_registration_direction CHECK
    (((registration_id IS NULL) = (direction IS NULL)) AND (direction IS NULL OR direction IN ('consumption', 'production')));
CREATE UNIQUE INDEX registry_grounds_registration_uidx ON gridex_brp_changes.registry_grounds (registration_id) WHERE registration_id IS NOT NULL;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['registry_registrations', 'registry_registration_reviews'] LOOP
    EXECUTE format('ALTER TABLE gridex_brp_changes.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE gridex_brp_changes.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON TABLE gridex_brp_changes.%I FROM PUBLIC, anon, authenticated, service_role', v_table);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON gridex_brp_changes.%I FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1()', v_table || '_immutable', v_table);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON gridex_brp_changes.%I FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1()', v_table || '_no_truncate', v_table);
    EXECUTE format('CREATE TRIGGER gridex_history_truncate_guard BEFORE TRUNCATE ON gridex_brp_changes.%I FOR EACH STATEMENT EXECUTE FUNCTION public.gridex_guard_history_truncate_v1()', v_table);
  END LOOP;
END
$$;

-- Den enda aktiva, verifierade marknadsaktören med detta Ediel-id och denna roll. NULL om den saknas eller är oklar.
CREATE FUNCTION gridex_brp_changes.registered_market_actor_v1(p_ediel_id text, p_role text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN count(DISTINCT i.actor_id) = 1 AND bool_and(a.status = 'active' AND a.match_status = 'verified'
      AND EXISTS (SELECT FROM public.platform_actor_roles r WHERE r.actor_id = a.id AND r.actor_role = p_role AND r.is_active))
    THEN min(i.actor_id::text)::uuid END
  FROM public.platform_actor_identifiers i JOIN public.platform_market_actors a ON a.id = i.actor_id
  WHERE lower(i.identifier_type) IN ('edielid', 'ediel_id') AND i.identifier_value = p_ediel_id AND i.is_verified
    AND (i.valid_from IS NULL OR i.valid_from <= current_date) AND (i.valid_to IS NULL OR i.valid_to >= current_date)
$$;

CREATE FUNCTION public.ediel_register_company_brp_v1(p_company_id uuid, p_actor_user_id uuid, p_registration jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE
  v_original bytea;
  v_dso uuid;
  v_brp uuid;
  v_from timestamptz;
  v_to timestamptz;
  v_row gridex_brp_changes.registry_registrations%rowtype;
BEGIN
  IF gridex_brp_declaration_intake.actor_v1(p_company_id, p_actor_user_id, 'archive', false) IS NOT TRUE THEN
    RAISE EXCEPTION 'company_brp_forbidden' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_registration) IS DISTINCT FROM 'object'
     OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_registration) k) IS DISTINCT FROM
       ARRAY['brpEdielId', 'direction', 'dsoEdielId', 'environment', 'gridAreaCode', 'sourceBase64', 'sourceMimeType',
         'sourceReference', 'sourceVersion', 'validFrom', 'validThrough']::text[] THEN
    RAISE EXCEPTION 'company_brp_registration_invalid' USING ERRCODE = '22023';
  END IF;
  v_original := decode(p_registration ->> 'sourceBase64', 'base64');
  v_dso := gridex_brp_changes.registered_market_actor_v1(p_registration ->> 'dsoEdielId', 'grid_owner');
  v_brp := gridex_brp_changes.registered_market_actor_v1(p_registration ->> 'brpEdielId', 'balance_responsible');
  IF v_dso IS NULL THEN RAISE EXCEPTION 'company_brp_grid_owner_not_verified' USING ERRCODE = '22023'; END IF;
  IF v_brp IS NULL THEN RAISE EXCEPTION 'company_brp_balance_responsible_not_verified' USING ERRCODE = '22023'; END IF;
  -- Ediels marknadsdygn börjar 00.00 i UTC+1. Sista giltiga dagen anges, gränsen är dygnet därefter.
  v_from := (p_registration ->> 'validFrom')::date::timestamp AT TIME ZONE 'Etc/GMT-1';
  v_to := ((p_registration ->> 'validThrough')::date + 1)::timestamp AT TIME ZONE 'Etc/GMT-1';
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':', 'company-brp', p_company_id, p_registration ->> 'environment',
    p_registration ->> 'gridAreaCode', p_registration ->> 'direction'), 0));
  -- Dubbel inskickning av samma ogranskade uppgift ger samma rad.
  SELECT * INTO v_row FROM gridex_brp_changes.registry_registrations r
    WHERE r.company_id = p_company_id AND r.environment = p_registration ->> 'environment'
      AND r.grid_area_code = p_registration ->> 'gridAreaCode' AND r.direction = p_registration ->> 'direction'
      AND r.dso_ediel_id = p_registration ->> 'dsoEdielId' AND r.brp_ediel_id = p_registration ->> 'brpEdielId'
      AND r.valid_from = v_from AND r.valid_to IS NOT DISTINCT FROM v_to
      AND r.source_sha256 = encode(sha256(v_original), 'hex')
      AND r.source_reference = p_registration ->> 'sourceReference' AND r.source_version = p_registration ->> 'sourceVersion'
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.registry_registration_reviews v WHERE v.registration_id = r.id)
    ORDER BY r.registered_at LIMIT 1;
  IF v_row.id IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'existing', 'registrationId', v_row.id, 'sourceSha256', v_row.source_sha256);
  END IF;
  INSERT INTO gridex_brp_changes.registry_registrations (company_id, environment, grid_area_code, direction, dso_actor_id, brp_actor_id,
    dso_ediel_id, brp_ediel_id, valid_from, valid_to, source_reference, source_version, source_mime_type, source_original, source_sha256, registered_by)
  VALUES (p_company_id, p_registration ->> 'environment', p_registration ->> 'gridAreaCode', p_registration ->> 'direction', v_dso, v_brp,
    p_registration ->> 'dsoEdielId', p_registration ->> 'brpEdielId', v_from, v_to, p_registration ->> 'sourceReference',
    p_registration ->> 'sourceVersion', p_registration ->> 'sourceMimeType', v_original, encode(sha256(v_original), 'hex'), p_actor_user_id)
  RETURNING * INTO v_row;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_company_brp', v_row.id, 'ediel.company_brp.registered',
    (p_registration - 'sourceBase64') || jsonb_build_object('sourceSha256', v_row.source_sha256), jsonb_build_object('rule', 'R44.5.6 PB.03'));
  RETURN jsonb_build_object('status', 'registered', 'registrationId', v_row.id, 'sourceSha256', v_row.source_sha256);
EXCEPTION WHEN check_violation OR not_null_violation OR invalid_text_representation OR invalid_parameter_value
  OR invalid_datetime_format OR datetime_field_overflow THEN
  IF SQLERRM LIKE 'company_brp_%' THEN RAISE; END IF;
  RAISE EXCEPTION 'company_brp_registration_invalid' USING ERRCODE = '22023';
END
$$;

CREATE FUNCTION public.ediel_review_company_brp_v1(
  p_company_id uuid, p_actor_user_id uuid, p_registration_id uuid, p_source_sha256 text, p_decision text, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE
  v_row gridex_brp_changes.registry_registrations%rowtype;
  v_ground uuid;
  v_reason text := nullif(btrim(p_reason), '');
BEGIN
  IF gridex_brp_declaration_intake.actor_v1(p_company_id, p_actor_user_id, 'review', false) IS NOT TRUE THEN
    RAISE EXCEPTION 'company_brp_reviewer_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM gridex_brp_changes.registry_registrations r WHERE r.id = p_registration_id AND r.company_id = p_company_id;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'company_brp_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_row.registered_by = p_actor_user_id THEN
    RAISE EXCEPTION 'company_brp_separate_reviewer_required' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject') OR v_reason IS NULL OR length(v_reason) > 2000
     OR p_source_sha256 IS DISTINCT FROM v_row.source_sha256 THEN
    RAISE EXCEPTION 'company_brp_review_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':', 'company-brp', p_company_id, v_row.environment, v_row.grid_area_code, v_row.direction), 0));
  IF EXISTS (SELECT FROM gridex_brp_changes.registry_registration_reviews v WHERE v.registration_id = v_row.id) THEN
    RAISE EXCEPTION 'company_brp_already_reviewed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO gridex_brp_changes.registry_registration_reviews (registration_id, company_id, registered_by, decision, reviewer_user_id, reason)
  VALUES (v_row.id, p_company_id, v_row.registered_by, CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END, p_actor_user_id, v_reason);
  IF p_decision = 'approve' THEN
    IF gridex_brp_changes.registered_market_actor_v1(v_row.dso_ediel_id, 'grid_owner') IS DISTINCT FROM v_row.dso_actor_id THEN
      RAISE EXCEPTION 'company_brp_grid_owner_not_verified' USING ERRCODE = '22023';
    END IF;
    IF gridex_brp_changes.registered_market_actor_v1(v_row.brp_ediel_id, 'balance_responsible') IS DISTINCT FROM v_row.brp_actor_id THEN
      RAISE EXCEPTION 'company_brp_balance_responsible_not_verified' USING ERRCODE = '22023';
    END IF;
    -- Två godkända uppgifter med samma startdag säger emot varandra. Den gamla måste först återkallas.
    IF EXISTS (SELECT FROM gridex_brp_changes.registry_grounds g WHERE g.company_id = p_company_id AND g.environment = v_row.environment
        AND g.grid_area_code = v_row.grid_area_code AND g.direction = v_row.direction AND g.valid_from = v_row.valid_from
        AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations x WHERE x.target_kind = 'registry' AND x.target_id = g.id)) THEN
      RAISE EXCEPTION 'company_brp_period_already_registered' USING ERRCODE = '23505';
    END IF;
    INSERT INTO gridex_brp_changes.registry_grounds (company_id, environment, dso_actor_id, brp_actor_id, dso_ediel_id, brp_ediel_id,
      grid_area_code, registry_version, source_reference, source_sha256, registry_snapshot, approved_by, approved_at, valid_from, valid_to,
      direction, registration_id)
    VALUES (p_company_id, v_row.environment, v_row.dso_actor_id, v_row.brp_actor_id, v_row.dso_ediel_id, v_row.brp_ediel_id,
      v_row.grid_area_code, 'registration:' || v_row.id::text, v_row.source_reference, v_row.source_sha256,
      gridex_brp_changes.registry_snapshot_v1(v_row.dso_actor_id, v_row.brp_actor_id), p_actor_user_id, clock_timestamp(),
      v_row.valid_from, v_row.valid_to, v_row.direction, v_row.id)
    RETURNING id INTO v_ground;
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_company_brp', v_row.id,
    CASE p_decision WHEN 'approve' THEN 'ediel.company_brp.approved' ELSE 'ediel.company_brp.rejected' END,
    jsonb_build_object('reason', v_reason, 'registryGroundId', v_ground, 'sourceSha256', v_row.source_sha256), jsonb_build_object('rule', 'R44.5.6 PB.03'));
  RETURN jsonb_build_object('status', CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END, 'registrationId', v_row.id, 'registryGroundId', v_ground);
END
$$;

-- Tar tillbaka en ogranskad uppgift eller återkallar en godkänd. Det stoppar bara; ingen ny uppgift börjar gälla.
CREATE FUNCTION public.ediel_revoke_company_brp_v1(p_company_id uuid, p_actor_user_id uuid, p_registration_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE
  v_row gridex_brp_changes.registry_registrations%rowtype;
  v_ground uuid;
  v_decision text;
  v_reason text := nullif(btrim(p_reason), '');
BEGIN
  IF gridex_brp_declaration_intake.actor_v1(p_company_id, p_actor_user_id, 'revoke', false) IS NOT TRUE THEN
    RAISE EXCEPTION 'company_brp_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM gridex_brp_changes.registry_registrations r WHERE r.id = p_registration_id AND r.company_id = p_company_id;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'company_brp_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_reason IS NULL OR length(v_reason) > 2000 THEN RAISE EXCEPTION 'company_brp_review_invalid' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':', 'company-brp', p_company_id, v_row.environment, v_row.grid_area_code, v_row.direction), 0));
  SELECT v.decision INTO v_decision FROM gridex_brp_changes.registry_registration_reviews v WHERE v.registration_id = v_row.id;
  SELECT g.id INTO v_ground FROM gridex_brp_changes.registry_grounds g WHERE g.registration_id = v_row.id;
  IF v_decision IS NULL THEN
    INSERT INTO gridex_brp_changes.registry_registration_reviews (registration_id, company_id, registered_by, decision, reviewer_user_id, reason)
    VALUES (v_row.id, p_company_id, v_row.registered_by, 'withdrawn', p_actor_user_id, v_reason);
  ELSIF v_decision = 'approved' AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations x WHERE x.target_kind = 'registry' AND x.target_id = v_ground) THEN
    -- Tiden tas efter låset, så att den går att jämföra med godkännandet av en ny uppgift.
    INSERT INTO gridex_brp_changes.revocations (target_kind, target_id, source_reference, source_sha256, actor_user_id, revoked_at)
    VALUES ('registry', v_ground, v_reason, encode(sha256(convert_to(v_reason, 'UTF8')), 'hex'), p_actor_user_id, clock_timestamp());
  ELSE
    RAISE EXCEPTION 'company_brp_already_closed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'ediel_company_brp', v_row.id,
    CASE WHEN v_decision IS NULL THEN 'ediel.company_brp.withdrawn' ELSE 'ediel.company_brp.revoked' END,
    jsonb_build_object('reason', v_reason, 'registryGroundId', v_ground), jsonb_build_object('rule', 'R44.5.6 PB.03'));
  RETURN jsonb_build_object('status', CASE WHEN v_decision IS NULL THEN 'withdrawn' ELSE 'revoked' END, 'registrationId', v_row.id, 'registryGroundId', v_ground);
END
$$;

CREATE FUNCTION public.ediel_list_company_brp_v1(p_company_id uuid, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
BEGIN
  IF gridex_brp_declaration_intake.actor_v1(p_company_id, p_actor_user_id, 'read', false) IS NOT TRUE THEN
    RAISE EXCEPTION 'company_brp_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('registrationId', r.id, 'environment', r.environment, 'gridAreaCode', r.grid_area_code,
      'direction', r.direction, 'dsoEdielId', r.dso_ediel_id, 'dsoName', d.name, 'brpEdielId', r.brp_ediel_id, 'brpName', b.name,
      'validFrom', (r.valid_from AT TIME ZONE 'Etc/GMT-1')::date, 'validThrough', (r.valid_to AT TIME ZONE 'Etc/GMT-1')::date - 1,
      'sourceReference', r.source_reference, 'sourceVersion', r.source_version, 'sourceSha256', r.source_sha256,
      'registeredBy', r.registered_by, 'registeredByName', coalesce(nullif(btrim(ru.full_name), ''), ru.email), 'registeredAt', r.registered_at,
      'reviewedByName', coalesce(nullif(btrim(vu.full_name), ''), vu.email), 'reviewedAt', v.reviewed_at, 'reviewReason', v.reason,
      'registryGroundId', g.id, 'revokedReason', x.source_reference,
      'status', CASE WHEN x.target_id IS NOT NULL THEN 'revoked' ELSE coalesce(v.decision, 'registered') END)
      ORDER BY r.registered_at DESC, r.id), '[]'::jsonb)
    FROM gridex_brp_changes.registry_registrations r
    JOIN public.platform_market_actors d ON d.id = r.dso_actor_id
    JOIN public.platform_market_actors b ON b.id = r.brp_actor_id
    LEFT JOIN gridex_brp_changes.registry_registration_reviews v ON v.registration_id = r.id
    LEFT JOIN gridex_brp_changes.registry_grounds g ON g.registration_id = r.id
    LEFT JOIN gridex_brp_changes.revocations x ON x.target_kind = 'registry' AND x.target_id = g.id
    LEFT JOIN public.user_profiles ru ON ru.id = r.registered_by
    LEFT JOIN public.user_profiles vu ON vu.id = v.reviewer_user_id
    WHERE r.company_id = p_company_id);
END
$$;

CREATE FUNCTION public.ediel_read_company_brp_original_v1(p_company_id uuid, p_actor_user_id uuid, p_registration_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE
  v_row gridex_brp_changes.registry_registrations%rowtype;
BEGIN
  IF gridex_brp_declaration_intake.actor_v1(p_company_id, p_actor_user_id, 'read', false) IS NOT TRUE THEN
    RAISE EXCEPTION 'company_brp_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM gridex_brp_changes.registry_registrations r WHERE r.id = p_registration_id AND r.company_id = p_company_id;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'company_brp_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('registrationId', v_row.id, 'mimeType', v_row.source_mime_type, 'sha256', v_row.source_sha256,
    'bytesBase64', replace(encode(v_row.source_original, 'base64'), E'\n', ''));
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Vilken godkänd balansansvarig som gäller för en punkt vid en tidpunkt
-- ---------------------------------------------------------------------------

-- Punktens riktning. Säger punkten och avtalet olika saker, eller är punkten blandad, är den okänd.
-- measurement_type är 'consumption' när inget har angetts och säger därför bara emot när den är något annat.
CREATE FUNCTION gridex_brp_changes.registered_point_direction_v1(p_point public.metering_points, p_contract public.customer_contracts)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN coalesce(nullif(p_point.product_direction, ''), p_point.measurement_type) = p_contract.energy_direction
      AND p_contract.energy_direction IN ('consumption', 'production')
      AND p_point.measurement_type IN ('consumption', p_contract.energy_direction) THEN p_contract.energy_direction END
$$;

-- Den godkända uppgift som senast började gälla avgör. Är den, eller en uppgift med samma eller senare
-- startdag, återkallad efter att den godkändes gäller ingen: svaret är NULL tills en ny uppgift är godkänd.
CREATE FUNCTION gridex_brp_changes.registered_ground_v1(c uuid, env text, grid text, dir text, at timestamptz)
RETURNS gridex_brp_changes.registry_grounds LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT latest.* FROM (
    SELECT x.* FROM gridex_brp_changes.registry_grounds x
    WHERE x.company_id = c AND x.environment = env AND x.grid_area_code = grid AND x.direction = dir AND x.registration_id IS NOT NULL
      AND x.approved_at <= statement_timestamp() AND x.valid_from <= at
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = x.id)
    ORDER BY x.valid_from DESC LIMIT 1) latest
  WHERE NOT EXISTS (SELECT FROM gridex_brp_changes.registry_grounds w
    JOIN gridex_brp_changes.revocations r ON r.target_kind = 'registry' AND r.target_id = w.id
    WHERE w.company_id = c AND w.environment = env AND w.grid_area_code = grid AND w.direction = dir AND w.registration_id IS NOT NULL
      AND w.valid_from <= at AND w.valid_from >= latest.valid_from AND r.revoked_at >= latest.approved_at)
$$;

CREATE FUNCTION gridex_brp_changes.registered_brp_v1(c uuid, env text, dso text, grid text, dir text, at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  g gridex_brp_changes.registry_grounds%rowtype;
  basis jsonb;
  reason text;
BEGIN
  IF dir IS NULL OR dir NOT IN ('consumption', 'production') THEN
    RETURN jsonb_build_object('status', 'held', 'missing', ARRAY['registered_brp_point_direction_unknown']);
  END IF;
  -- Har uppgiften upphört gäller ingen äldre uppgift i stället.
  g := gridex_brp_changes.registered_ground_v1(c, env, grid, dir, at);
  IF g.id IS NOT NULL AND (g.valid_to IS NULL OR at < g.valid_to) THEN
    IF g.dso_ediel_id IS DISTINCT FROM dso THEN
      RETURN jsonb_build_object('status', 'held', 'missing', ARRAY['registered_brp_wrong_grid_owner']);
    END IF;
    basis := gridex_brp_sources.registry_basis_v1(c, env, dso, grid, g.brp_ediel_id, at, g.id);
    IF basis IS NULL THEN
      RETURN jsonb_build_object('status', 'held', 'missing', ARRAY['registered_brp_market_registry_changed']);
    END IF;
    RETURN jsonb_build_object('status', 'authorized', 'registryGroundId', g.id, 'registrationId', g.registration_id, 'direction', dir,
      'brpEdielId', g.brp_ediel_id, 'sourceReference', g.source_reference, 'sourceDigest', g.source_sha256, 'registryBasis', basis);
  END IF;
  SELECT CASE
    WHEN EXISTS (SELECT FROM gridex_brp_changes.registry_registrations p WHERE p.company_id = c AND p.environment = env AND p.grid_area_code = grid
      AND p.direction = dir AND p.valid_from <= at AND (p.valid_to IS NULL OR at < p.valid_to)
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.registry_registration_reviews v WHERE v.registration_id = p.id)) THEN 'registered_brp_not_approved'
    WHEN g.id IS NULL AND EXISTS (SELECT FROM gridex_brp_changes.registry_grounds w JOIN gridex_brp_changes.revocations r ON r.target_kind = 'registry' AND r.target_id = w.id
      WHERE w.company_id = c AND w.environment = env AND w.grid_area_code = grid AND w.direction = dir AND w.registration_id IS NOT NULL
        AND w.valid_from <= at) THEN 'registered_brp_revoked'
    WHEN bool_or(x.grid_area_code = grid AND x.direction = dir) THEN 'registered_brp_outside_period'
    WHEN bool_or(x.grid_area_code = grid) THEN 'registered_brp_wrong_direction'
    WHEN bool_or(x.direction = dir) THEN 'registered_brp_wrong_grid_area'
    ELSE 'registered_brp_missing' END INTO reason
  FROM gridex_brp_changes.registry_grounds x
  WHERE x.company_id = c AND x.environment = env AND x.registration_id IS NOT NULL
    AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = x.id);
  RETURN jsonb_build_object('status', 'held', 'missing', ARRAY[reason]);
END
$$;

-- Nätägaren för ett nätområde i leverantörens egna meddelanden. Finns en signerad registerversion
-- för nätägaren avgör den ensam. Annars räcker en godkänd registrering av balansansvarig, som
-- binder nätägaren till området och prövas mot dagens marknadsaktörer.
CREATE FUNCTION gridex_brp_changes.supply_network_v1(c uuid, env text, network text, grid text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  g gridex_brp_changes.registry_grounds%rowtype;
BEGIN
  IF NOT EXISTS (SELECT FROM gridex_network_registry_sources.origins o JOIN gridex_network_registry_sources.artifacts a ON a.id = o.artifact_id
      WHERE o.company_id = c AND o.environment = env AND a.claims ->> 'networkEdielId' = network) THEN
    -- Uppgiften måste vara den som avgör, i dag eller den dag den börjar gälla.
    SELECT x.* INTO g FROM gridex_brp_changes.registry_grounds x
      CROSS JOIN LATERAL gridex_brp_changes.registered_ground_v1(c, env, grid, x.direction, greatest(statement_timestamp(), x.valid_from)) decides
      WHERE x.company_id = c AND x.environment = env AND x.dso_ediel_id = network AND x.grid_area_code = grid AND x.registration_id IS NOT NULL
        AND (x.valid_to IS NULL OR statement_timestamp() < x.valid_to) AND decides.id = x.id
      ORDER BY x.valid_from DESC, x.direction LIMIT 1;
    IF g.id IS NOT NULL THEN
      IF gridex_brp_sources.registry_basis_v1(c, env, network, grid, g.brp_ediel_id, greatest(statement_timestamp(), g.valid_from), g.id) IS NULL THEN
        RETURN jsonb_build_object('status', 'held', 'blocker', 'registered_brp_market_registry_changed');
      END IF;
      RETURN jsonb_build_object('status', 'authorized', 'basis', jsonb_build_object('sourceKind', 'registered_company_brp',
        'companyId', c, 'environment', env, 'networkActorId', g.dso_actor_id, 'networkEdielId', network, 'gridArea', grid));
    END IF;
  END IF;
  RETURN gridex_network_registry_sources.network_for_company_v1(c, network, env);
END
$$;

-- Bolagets egen juridiska identitet i meddelandehuvudet, utan nätägarens registerkälla.
-- header_company_basis_v1 prövar samma sak som förut och kräver fortfarande den signerade källan.

CREATE FUNCTION gridex_ai_processing.header_tenant_basis_v1(c uuid, env text, supplier_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE actor_count bigint;id_count bigint; legal_actor uuid;legal_id text;
BEGIN
 IF c IS NULL OR env IS NULL OR env NOT IN ('test','production') OR supplier_id IS NULL THEN RAISE EXCEPTION 'ai_bi_header_tenant_context_required'; END IF;
 -- Native consistency guard of the canonicalTenantEdielIdentity owner inputs,
 -- with the same unique legal actor/ID, supplier role and half-open intervals.
 -- Technical transport identity and mailbox owner never supply legal parties.
 PERFORM p.id FROM public.tenant_ediel_profiles p WHERE p.company_id=c AND p.environment=env ORDER BY p.id FOR SHARE;
 PERFORM i.id FROM public.tenant_actor_identifiers i WHERE i.company_id=c AND i.environment=env ORDER BY i.id FOR SHARE;
 PERFORM r.id FROM public.tenant_actor_roles r WHERE r.company_id=c AND r.environment=env ORDER BY r.id FOR SHARE;
 SELECT count(DISTINCT i.actor_id),count(DISTINCT nullif(btrim(i.identifier_value),'')),min(i.actor_id::text)::uuid,min(nullif(btrim(i.identifier_value),''))
 INTO actor_count,id_count,legal_actor,legal_id FROM public.tenant_actor_identifiers i
 WHERE i.company_id=c AND i.environment=env AND i.identifier_type='EdielId' AND i.valid_from<=statement_timestamp() AND (i.valid_to IS NULL OR statement_timestamp()<i.valid_to);
 IF actor_count<>1 OR id_count<>1 OR legal_id IS DISTINCT FROM supplier_id
 OR NOT EXISTS(SELECT FROM public.tenant_ediel_profiles p WHERE p.company_id=c AND p.environment=env AND p.market='electricity' AND p.is_enabled AND p.valid_from<=statement_timestamp() AND (p.valid_to IS NULL OR statement_timestamp()<p.valid_to))
 OR NOT EXISTS(SELECT FROM public.tenant_actor_roles r WHERE r.company_id=c AND r.environment=env AND r.actor_id=legal_actor AND btrim(r.role_code)='electricity_supplier' AND r.valid_from<=statement_timestamp() AND (r.valid_to IS NULL OR statement_timestamp()<r.valid_to)) THEN RAISE EXCEPTION 'ai_bi_header_supplier_tenant_mismatch'; END IF;
 RETURN jsonb_build_object('legalActorId',legal_actor,'legalSupplier',legal_id,'companyId',c,'environment',env);
END $$;

CREATE OR REPLACE FUNCTION gridex_ai_processing.header_company_basis_v1(c uuid, env text, supplier_id text, network_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE tenant jsonb;network_basis jsonb;
BEGIN
 IF c IS NULL OR env IS NULL OR env NOT IN ('test','production') OR supplier_id IS NULL OR network_id IS NULL THEN RAISE EXCEPTION 'ai_bi_header_tenant_context_required'; END IF;
 tenant:=gridex_ai_processing.header_tenant_basis_v1(c,env,supplier_id);
 network_basis:=gridex_network_registry_sources.network_for_company_v1(c,network_id,env);
 IF network_basis->>'status' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION '%',coalesce(network_basis->>'blocker','ai_bi_network_registry_version_unqualified'); END IF;
 RETURN tenant||jsonb_build_object('network',network_basis);
END $$;

-- Utan utpekat underlag söks bara de äldre signerade registerraderna, som i dag. En registrerad
-- rad används bara när den pekas ut, så två riktningar i samma område stör inget befintligt flöde.

CREATE OR REPLACE FUNCTION gridex_brp_sources.registry_basis_v1(c uuid, env text, network text, grid text, brp text, at timestamp with time zone, ground uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE g gridex_brp_changes.registry_grounds%rowtype;n integer;BEGIN
 SELECT count(*) INTO n FROM gridex_brp_changes.registry_grounds x WHERE x.company_id=c AND x.environment=env AND x.dso_ediel_id=network AND x.grid_area_code=grid AND x.brp_ediel_id=brp AND (ground IS NULL AND x.registration_id IS NULL OR x.id=ground) AND x.approved_at<=statement_timestamp() AND x.valid_from<=at AND (x.valid_to IS NULL OR at<x.valid_to) AND NOT EXISTS(SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind='registry' AND r.target_id=x.id);
 IF n<>1 THEN RETURN NULL;END IF;
 SELECT * INTO g FROM gridex_brp_changes.registry_grounds x WHERE x.company_id=c AND x.environment=env AND x.dso_ediel_id=network AND x.grid_area_code=grid AND x.brp_ediel_id=brp AND (ground IS NULL AND x.registration_id IS NULL OR x.id=ground) AND x.approved_at<=statement_timestamp() AND x.valid_from<=at AND (x.valid_to IS NULL OR at<x.valid_to) AND NOT EXISTS(SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind='registry' AND r.target_id=x.id) FOR SHARE;
 -- The revoker locks the parent without changing it. Recheck after SHARE so
 -- a committed revocation observed while waiting cannot escape this phase.
 IF g.id IS NULL OR EXISTS(SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind='registry' AND r.target_id=g.id) THEN RETURN NULL;END IF;
 PERFORM a.id FROM public.platform_market_actors a WHERE a.id IN(g.dso_actor_id,g.brp_actor_id) ORDER BY a.id FOR SHARE;PERFORM i.id FROM public.platform_actor_identifiers i WHERE i.actor_id IN(g.dso_actor_id,g.brp_actor_id) ORDER BY i.id FOR SHARE;PERFORM r.id FROM public.platform_actor_roles r WHERE r.actor_id IN(g.dso_actor_id,g.brp_actor_id) ORDER BY r.id FOR SHARE;
 IF g.registry_snapshot IS DISTINCT FROM gridex_brp_changes.registry_snapshot_v1(g.dso_actor_id,g.brp_actor_id)
 OR NOT EXISTS(SELECT FROM public.platform_market_actors WHERE id=g.dso_actor_id AND status='active' AND match_status='verified') OR NOT EXISTS(SELECT FROM public.platform_market_actors WHERE id=g.brp_actor_id AND status='active' AND match_status='verified')
 OR NOT EXISTS(SELECT FROM public.platform_actor_roles WHERE actor_id=g.dso_actor_id AND actor_role='grid_owner' AND is_active) OR NOT EXISTS(SELECT FROM public.platform_actor_roles WHERE actor_id=g.brp_actor_id AND actor_role='balance_responsible' AND is_active)
 OR (SELECT count(DISTINCT actor_id) FROM public.platform_actor_identifiers WHERE lower(identifier_type) IN('edielid','ediel_id') AND identifier_value=network AND is_verified AND (valid_from IS NULL OR valid_from<=current_date) AND (valid_to IS NULL OR valid_to>=current_date))<>1
 OR NOT EXISTS(SELECT FROM public.platform_actor_identifiers WHERE actor_id=g.dso_actor_id AND lower(identifier_type) IN('edielid','ediel_id') AND identifier_value=network AND is_verified AND (valid_from IS NULL OR valid_from<=current_date) AND (valid_to IS NULL OR valid_to>=current_date))
 OR (SELECT count(DISTINCT actor_id) FROM public.platform_actor_identifiers WHERE lower(identifier_type) IN('edielid','ediel_id') AND identifier_value=brp AND is_verified AND (valid_from IS NULL OR valid_from<=(at AT TIME ZONE 'Etc/GMT-1')::date) AND (valid_to IS NULL OR valid_to>=(at AT TIME ZONE 'Etc/GMT-1')::date))<>1
 OR NOT EXISTS(SELECT FROM public.platform_actor_identifiers WHERE actor_id=g.brp_actor_id AND lower(identifier_type) IN('edielid','ediel_id') AND identifier_value=brp AND is_verified AND (valid_from IS NULL OR valid_from<=(at AT TIME ZONE 'Etc/GMT-1')::date) AND (valid_to IS NULL OR valid_to>=(at AT TIME ZONE 'Etc/GMT-1')::date)) THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('registryGroundId',g.id,'registryVersion',g.registry_version,'registrySha256',g.source_sha256,'brpActorId',g.brp_actor_id);
END$$;

-- Den signerade vägen är oförändrad, men en registrerad rad för fel riktning kan inte pekas ut där heller.

CREATE OR REPLACE FUNCTION gridex_brp_declaration_intake.scope_v1(c uuid, env text, ct uuid, ground uuid, agreement_hash text, agency text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE contract public.customer_contracts%rowtype;point public.metering_points%rowtype;site public.customer_sites%rowtype;document public.customer_contract_documents%rowtype;g gridex_brp_changes.registry_grounds%rowtype;sender text;header jsonb;registry jsonb;signature text;n integer;at timestamptz;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 SELECT * INTO contract FROM public.customer_contracts WHERE id=ct AND company_id=c FOR SHARE;
 SELECT * INTO point FROM public.metering_points WHERE id=contract.metering_point_id AND company_id=c FOR SHARE;
 SELECT * INTO site FROM public.customer_sites WHERE id=coalesce(contract.customer_site_id,contract.site_id) AND company_id=c FOR SHARE;
 SELECT * INTO document FROM public.customer_contract_documents WHERE company_id=c AND customer_contract_id=ct AND document_type='signed_contract_pdf' AND document_sha256=agreement_hash AND verified_at IS NOT NULL ORDER BY id LIMIT 1 FOR SHARE;
 signature:=encode(sha256(convert_to(contract.signature_snapshot::text,'UTF8')),'hex');
 IF (env IN('test','production')) IS NOT TRUE OR (agency IN('9','89')) IS NOT TRUE OR contract.id IS NULL OR point.id IS NULL OR site.id IS NULL OR document.id IS NULL OR contract.customer_id IS DISTINCT FROM point.customer_id OR site.customer_id IS DISTINCT FROM contract.customer_id OR coalesce(point.customer_site_id,point.site_id) IS DISTINCT FROM site.id OR contract.site_id IS NOT NULL AND contract.site_id IS DISTINCT FROM site.id OR contract.customer_site_id IS NOT NULL AND contract.customer_site_id IS DISTINCT FROM site.id OR point.site_id IS NOT NULL AND point.site_id IS DISTINCT FROM site.id OR point.customer_site_id IS NOT NULL AND point.customer_site_id IS DISTINCT FROM site.id
 OR (contract.status IN('signed','active')) IS NOT TRUE OR contract.signed_at IS NULL OR nullif(contract.signed_version,'') IS NULL OR contract.signed_version IS DISTINCT FROM contract.contract_version OR contract.document_sha256 IS DISTINCT FROM agreement_hash OR signature IS DISTINCT FROM contract.signature_snapshot_sha256 OR contract.signature_snapshot->>'company_id' IS DISTINCT FROM c::text OR contract.signature_snapshot->>'customer_id' IS DISTINCT FROM contract.customer_id::text OR contract.signature_snapshot->>'contract_id' IS DISTINCT FROM ct::text THEN RETURN NULL;END IF;
 PERFORM id FROM public.tenant_actor_identifiers WHERE company_id=c AND environment=env ORDER BY id FOR SHARE;
 at:=clock_timestamp();SELECT count(DISTINCT actor_id),min(identifier_value) INTO n,sender FROM public.tenant_actor_identifiers WHERE company_id=c AND environment=env AND identifier_type='EdielId' AND valid_from<=at AND(valid_to IS NULL OR at<valid_to);
 IF n<>1 OR nullif(sender,'') IS NULL OR(SELECT count(DISTINCT identifier_value) FROM public.tenant_actor_identifiers WHERE company_id=c AND environment=env AND identifier_type='EdielId' AND valid_from<=at AND(valid_to IS NULL OR at<valid_to))<>1 THEN RETURN NULL;END IF;
 SELECT * INTO g FROM gridex_brp_changes.registry_grounds WHERE id=ground AND company_id=c AND environment=env AND dso_ediel_id=point.grid_owner_ediel_id AND grid_area_code=point.grid_area_code FOR SHARE;IF g.id IS NULL OR g.direction IS NOT NULL AND g.direction IS DISTINCT FROM gridex_brp_changes.registered_point_direction_v1(point,contract) THEN RETURN NULL;END IF;
 registry:=gridex_brp_sources.registry_basis_v1(c,env,point.grid_owner_ediel_id,point.grid_area_code,g.brp_ediel_id,at,g.id);IF registry IS NULL THEN RETURN NULL;END IF;
 BEGIN header:=gridex_ai_processing.header_company_basis_v1(c,env,sender,point.grid_owner_ediel_id);EXCEPTION WHEN raise_exception THEN RETURN NULL;END;
 IF header->>'legalActorId' IS NULL OR header->>'legalSupplier' IS DISTINCT FROM sender THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('purpose','signed_contract_brp_declaration','companyId',c,'environment',env,'contractId',ct,'contractRevision',contract.signed_version,'protectedContractHash',gridex_received_sources.production_contract_hash_v1(contract),'customerId',contract.customer_id,'siteId',site.id,'meteringPointId',point.id,'pointId',coalesce(nullif(point.ediel_metering_point_id,''),nullif(point.meter_point_id,'')),'identityAgency',agency,'legalActorId',header->>'legalActorId','legalSenderId',sender,'legalReceiverId',point.grid_owner_ediel_id,'gridAreaCode',point.grid_area_code,'registryGroundId',g.id,'brpEdielId',g.brp_ediel_id,'agreementHash',agreement_hash,'contractDocumentId',document.id,'contractDocumentHash',encode(sha256(convert_to(to_jsonb(document)::text,'UTF8')),'hex'),'signatureHash',signature,'registryBasis',registry);
END$$;

-- Z03 utan signerad balansansvarsdeklaration: kundens signerade och arkiverade avtal binder kund,
-- anläggning och punkt, och bolagets godkända registrering ger balansansvarig för nätområdet,
-- riktningen och startdagen.
CREATE FUNCTION gridex_brp_changes.registered_contract_brp_v1(
  c uuid, ct uuid, env text, customer uuid, site uuid, point uuid, p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  contract public.customer_contracts%rowtype;
  mp public.metering_points%rowtype;
  cs public.customer_sites%rowtype;
  own jsonb;
  network jsonb;
  header jsonb;
  sender text;
  external_id text;
BEGIN
  SELECT * INTO contract FROM public.customer_contracts WHERE id = ct AND company_id = c FOR SHARE;
  SELECT * INTO mp FROM public.metering_points WHERE id = point AND company_id = c FOR SHARE;
  SELECT * INTO cs FROM public.customer_sites WHERE id = site AND company_id = c FOR SHARE;
  external_id := coalesce(nullif(mp.ediel_metering_point_id, ''), nullif(mp.meter_point_id, ''));
  IF contract.id IS NULL OR mp.id IS NULL OR cs.id IS NULL OR (contract.status IN ('signed', 'active')) IS NOT TRUE
     OR contract.signed_at IS NULL OR contract.signed_at > clock_timestamp() OR nullif(contract.signed_version, '') IS NULL
     OR contract.signed_version IS DISTINCT FROM contract.contract_version
     OR contract.customer_id IS DISTINCT FROM customer OR contract.metering_point_id IS DISTINCT FROM point
     OR coalesce(contract.customer_site_id, contract.site_id) IS DISTINCT FROM site
     OR (contract.site_id IS NOT NULL AND contract.site_id IS DISTINCT FROM site)
     OR mp.customer_id IS DISTINCT FROM customer OR cs.customer_id IS DISTINCT FROM customer
     OR coalesce(mp.customer_site_id, mp.site_id) IS DISTINCT FROM site OR (mp.site_id IS NOT NULL AND mp.site_id IS DISTINCT FROM site)
     OR contract.signature_snapshot ->> 'company_id' IS DISTINCT FROM c::text
     OR contract.signature_snapshot ->> 'customer_id' IS DISTINCT FROM customer::text
     OR contract.signature_snapshot ->> 'contract_id' IS DISTINCT FROM ct::text
     OR contract.signature_snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(contract.signature_snapshot::text, 'UTF8')), 'hex')
     OR (external_id ~ '^[0-9]{18}$') IS NOT TRUE OR nullif(mp.grid_area_code, '') IS NULL OR nullif(mp.grid_owner_ediel_id, '') IS NULL
     OR NOT EXISTS (SELECT FROM public.customer_contract_documents d WHERE d.company_id = c AND d.customer_contract_id = ct
       AND d.document_type = 'signed_contract_pdf' AND d.document_sha256 = contract.document_sha256 AND d.verified_at <= clock_timestamp()) THEN
    RETURN jsonb_build_object('status', 'held', 'missing', ARRAY['registered_brp_signed_contract_scope']);
  END IF;
  own := gridex_brp_changes.registered_brp_v1(c, env, mp.grid_owner_ediel_id, mp.grid_area_code,
    gridex_brp_changes.registered_point_direction_v1(mp, contract), p_at);
  IF own ->> 'status' IS DISTINCT FROM 'authorized' THEN RETURN own; END IF;
  network := gridex_brp_changes.supply_network_v1(c, env, mp.grid_owner_ediel_id, mp.grid_area_code);
  IF network ->> 'status' IS DISTINCT FROM 'authorized' THEN
    RETURN jsonb_build_object('status', 'held', 'missing', ARRAY[coalesce(network ->> 'blocker', 'authenticated_versioned_network_owner_basis_required')]);
  END IF;
  SELECT min(i.identifier_value) INTO sender FROM public.tenant_actor_identifiers i WHERE i.company_id = c AND i.environment = env
    AND i.identifier_type = 'EdielId' AND i.valid_from <= statement_timestamp() AND (i.valid_to IS NULL OR statement_timestamp() < i.valid_to);
  BEGIN
    header := gridex_ai_processing.header_tenant_basis_v1(c, env, sender);
  EXCEPTION WHEN raise_exception THEN
    RETURN jsonb_build_object('status', 'held', 'missing', ARRAY['same_current_legal_supplier_brp_agreement']);
  END;
  RETURN jsonb_build_object('status', 'authorized', 'sourceKind', 'registered_company_brp', 'companyId', c, 'environment', env,
    'contractId', ct, 'contractRevision', contract.signed_version, 'protectedContractHash', gridex_received_sources.production_contract_hash_v1(contract),
    'customerId', customer, 'siteId', site, 'meteringPointId', point, 'at', p_at, 'supplyPeriodId', NULL,
    'brpEdielId', own ->> 'brpEdielId', 'pointId', external_id, 'identityAgency', '9', 'legalActorId', header ->> 'legalActorId',
    'legalSenderId', sender, 'legalReceiverId', mp.grid_owner_ediel_id, 'gridArea', mp.grid_area_code, 'direction', own ->> 'direction',
    'registryGroundId', own ->> 'registryGroundId', 'registrationId', own ->> 'registrationId', 'sourceReference', own ->> 'sourceReference',
    'sourceDigest', own ->> 'sourceDigest', 'registryBasis', own -> 'registryBasis');
END
$$;

-- Balansansvarig för en ny leverans (Z03). Finns en signerad deklaration för avtalet avgör den ensam.
CREATE FUNCTION gridex_brp_sources.new_supply_source_v1(
  c uuid, ct uuid, actor uuid, phase text, env text, customer uuid, site uuid, point uuid, p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  signed jsonb;
  registered jsonb;
BEGIN
  -- Prövar behörighet, avgränsning och avtal, och den signerade källan när den finns.
  signed := gridex_brp_sources.require_source_v1(c, ct, actor, phase, env, customer, site, point, p_at, NULL);
  IF signed ->> 'status' = 'authorized' OR signed -> 'missing' IS DISTINCT FROM '["unique_authentic_signed_contract_brp_declaration"]'::jsonb
     OR EXISTS (SELECT FROM gridex_brp_sources.contract_declarations x WHERE x.company_id = c AND x.environment = env AND x.contract_id = ct
       AND NOT EXISTS (SELECT FROM gridex_brp_sources.contract_declarations child WHERE child.previous_declaration_id = x.id)
       AND NOT EXISTS (SELECT FROM gridex_brp_sources.contract_revocations r WHERE r.declaration_id = x.id)) THEN
    RETURN signed;
  END IF;
  registered := gridex_brp_changes.registered_contract_brp_v1(c, ct, env, customer, site, point, p_at);
  -- En återkallad signerad deklaration stoppar. Registreringen gäller bara om den godkändes efter återkallelsen.
  IF registered ->> 'status' = 'authorized' AND EXISTS (SELECT FROM gridex_brp_sources.contract_declarations x
      JOIN gridex_brp_sources.contract_revocations r ON r.declaration_id = x.id
      JOIN gridex_brp_changes.registry_grounds g ON g.id = (registered ->> 'registryGroundId')::uuid
      WHERE x.company_id = c AND x.environment = env AND x.contract_id = ct AND r.revoked_at >= g.approved_at) THEN
    RETURN jsonb_build_object('status', 'held', 'missing', ARRAY['registered_brp_revoked']);
  END IF;
  RETURN registered;
END
$$;

CREATE OR REPLACE FUNCTION public.ediel_brp_field_source_v1(p_company_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_environment text, p_customer_id uuid, p_site_id uuid, p_point_id uuid, p_at timestamp with time zone, p_period_id uuid) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$SELECT CASE WHEN p_period_id IS NULL
 THEN gridex_brp_sources.new_supply_source_v1(p_company_id,p_contract_id,p_actor_user_id,'prepare',p_environment,p_customer_id,p_site_id,p_point_id,p_at)
 ELSE gridex_brp_sources.require_source_v1(p_company_id,p_contract_id,p_actor_user_id,'prepare',p_environment,p_customer_id,p_site_id,p_point_id,p_at,p_period_id) END$$;

-- Z03: samma prövning när originalet binds och när det sänds. Återkallas uppgiften stoppas sändningen.

CREATE OR REPLACE FUNCTION gridex_received_sources.switch_brp_source_basis_v1(c uuid, message uuid, actor uuid, phase text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE m public.ediel_messages%rowtype;o gridex_received_sources.switch_originals%rowtype;b jsonb;wire jsonb;at timestamptz;
BEGIN
 SELECT * INTO m FROM public.ediel_messages WHERE id=message AND company_id=c FOR SHARE;
 SELECT * INTO o FROM gridex_received_sources.switch_originals WHERE message_id=m.id AND company_id=c;
 IF m.id IS NULL OR o.message_id IS NULL THEN RAISE EXCEPTION 'switch_brp_original_required';END IF;
 wire:=gridex_received_sources.switch_origin_wire_v1(m.raw_payload);at:=gridex_received_sources.permission_time_v1(o.original_object->>'start');
 b:=gridex_brp_sources.new_supply_source_v1(c,o.contract_id,actor,phase,m.environment,m.customer_id,m.site_id,m.metering_point_id,at);
 IF b->>'status' IS DISTINCT FROM 'authorized' OR (b->>'sourceKind' IN ('signed_contract_brp_declaration','registered_company_brp')) IS NOT TRUE OR wire IS NULL OR at IS NULL
  OR b->>'companyId' IS DISTINCT FROM c::text OR b->>'environment' IS DISTINCT FROM m.environment OR b->>'contractId' IS DISTINCT FROM o.contract_id::text
  OR b->>'customerId' IS DISTINCT FROM m.customer_id::text OR b->>'siteId' IS DISTINCT FROM m.site_id::text OR b->>'meteringPointId' IS DISTINCT FROM m.metering_point_id::text
  OR (b->>'at')::timestamptz IS DISTINCT FROM at OR b->>'legalSenderId' IS DISTINCT FROM wire->>'sender' OR b->>'legalReceiverId' IS DISTINCT FROM wire->>'receiver'
  OR b->>'pointId' IS DISTINCT FROM o.original_object->>'point' OR b->>'identityAgency' IS DISTINCT FROM o.original_object->>'identityAgency' OR b->>'gridArea' IS DISTINCT FROM o.original_object->>'gridArea'
  OR o.payload_hash IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') OR m.immutable_payload_hash IS DISTINCT FROM o.payload_hash OR m.immutable_rendered_at IS NULL
  OR gridex_received_sources.outbound_single_brp_v1(m.raw_payload) IS DISTINCT FROM b->>'brpEdielId'
 THEN RAISE EXCEPTION 'switch_signed_source_brp_required';END IF;RETURN b;
END$$;

CREATE OR REPLACE FUNCTION gridex_metering_method_changes.contract_request_basis_v1(c uuid, ct uuid, actor uuid, phase text, expected_environment text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE d gridex_metering_method_changes.contract_request_declarations%rowtype;contract public.customer_contracts%rowtype;point public.metering_points%rowtype;site public.customer_sites%rowtype;header jsonb;network jsonb;
BEGIN PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 IF (phase IN('prepare','send')) IS NOT TRUE THEN RAISE EXCEPTION 'contract_requested_method_phase_required';END IF;
 PERFORM gridex_ai_processing.authorize_purpose_phase_v1(c,actor,CASE phase WHEN 'prepare' THEN 'origination' ELSE 'send' END,NULL);
 SELECT * INTO contract FROM public.customer_contracts WHERE id=ct AND company_id=c FOR SHARE;
 IF contract.id IS NULL OR contract.signed_at IS NULL OR nullif(contract.signed_version,'') IS NULL OR (contract.status IN('signed','active')) IS NOT TRUE THEN RETURN jsonb_build_object('status','held','missing',ARRAY['current_signed_new_customer_agreement']);END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('contract-method-request:'||c::text||':'||ct::text,0));
 IF (SELECT count(*) FROM gridex_metering_method_changes.contract_request_declarations a WHERE a.company_id=c AND a.contract_id=ct AND (expected_environment IS NULL OR a.environment=expected_environment) AND a.approved_at<=statement_timestamp() AND NOT EXISTS(SELECT FROM gridex_metering_method_changes.contract_request_declarations child WHERE child.previous_declaration_id=a.id AND child.approved_at<=statement_timestamp()) AND NOT EXISTS(SELECT FROM gridex_metering_method_changes.contract_request_revocations r WHERE r.declaration_id=a.id))<>1 THEN RETURN jsonb_build_object('status','held','missing',ARRAY['unique_authentic_new_agreement_requested_method_declaration']);END IF;
 SELECT * INTO d FROM gridex_metering_method_changes.contract_request_declarations a WHERE a.company_id=c AND a.contract_id=ct AND (expected_environment IS NULL OR a.environment=expected_environment) AND a.approved_at<=statement_timestamp() AND NOT EXISTS(SELECT FROM gridex_metering_method_changes.contract_request_declarations child WHERE child.previous_declaration_id=a.id AND child.approved_at<=statement_timestamp()) AND NOT EXISTS(SELECT FROM gridex_metering_method_changes.contract_request_revocations r WHERE r.declaration_id=a.id) FOR SHARE;
 IF gridex_ediel_retention.contract_copy_source_current_v1(c,'gridex_metering_method_changes','contract_request_declarations',d.id) IS NOT TRUE THEN RETURN jsonb_build_object('status','held','missing',ARRAY['current_unpurged_signed_method_declaration']);END IF; SELECT * INTO point FROM public.metering_points WHERE id=d.metering_point_id AND company_id=c FOR SHARE;
 SELECT * INTO site FROM public.customer_sites WHERE id=d.site_id AND company_id=c FOR SHARE;
 IF point.id IS NULL OR site.id IS NULL OR contract.customer_id IS DISTINCT FROM d.customer_id OR contract.metering_point_id IS DISTINCT FROM d.metering_point_id OR coalesce(contract.customer_site_id,contract.site_id) IS DISTINCT FROM d.site_id OR (contract.customer_site_id IS NOT NULL AND contract.customer_site_id IS DISTINCT FROM d.site_id) OR (contract.site_id IS NOT NULL AND contract.site_id IS DISTINCT FROM d.site_id)
 OR contract.signed_version IS DISTINCT FROM d.contract_revision OR gridex_received_sources.production_contract_hash_v1(contract) IS DISTINCT FROM d.protected_contract_hash OR contract.document_sha256 IS DISTINCT FROM d.agreement_sha256
 OR site.customer_id IS DISTINCT FROM d.customer_id OR point.customer_id IS DISTINCT FROM d.customer_id OR coalesce(point.customer_site_id,point.site_id) IS DISTINCT FROM d.site_id OR (point.customer_site_id IS NOT NULL AND point.customer_site_id IS DISTINCT FROM d.site_id) OR (point.site_id IS NOT NULL AND point.site_id IS DISTINCT FROM d.site_id)
 OR coalesce(nullif(point.ediel_metering_point_id,''),nullif(point.meter_point_id,'')) IS DISTINCT FROM d.point_id OR point.grid_owner_ediel_id IS DISTINCT FROM d.legal_receiver_id OR point.grid_area_code IS DISTINCT FROM d.grid_area_code THEN RETURN jsonb_build_object('status','held','missing',ARRAY['same_signed_agreement_revision_original_customer_site_point']);END IF;
 network:=gridex_brp_changes.supply_network_v1(c,d.environment,d.legal_receiver_id,d.grid_area_code);
 IF network->>'status' IS DISTINCT FROM 'authorized' THEN RETURN jsonb_build_object('status','held','missing',ARRAY[coalesce(network->>'blocker','authenticated_versioned_network_owner_basis_required')]);END IF;
 header:=gridex_ai_processing.header_tenant_basis_v1(c,d.environment,d.legal_sender_id);
 IF header->>'legalActorId' IS DISTINCT FROM d.legal_actor_id::text THEN RETURN jsonb_build_object('status','held','missing',ARRAY['current_legal_supplier_agreement_scope_changed']);END IF;
 RETURN jsonb_build_object('status','authorized','declarationId',d.id,'companyId',c,'environment',d.environment,'contractId',ct,'contractRevision',d.contract_revision,'protectedContractHash',d.protected_contract_hash,'agreementSha256',d.agreement_sha256,'customerId',d.customer_id,'siteId',d.site_id,'meteringPointId',d.metering_point_id,'pointId',d.point_id,'identityAgency',d.identity_agency,'legalActorId',d.legal_actor_id,'legalSenderId',d.legal_sender_id,'legalReceiverId',d.legal_receiver_id,'gridArea',d.grid_area_code,'requestedMethod',d.requested_method,'sourceReference',d.source_reference,'sourceVersion',d.source_version,'sourceDigest',d.source_sha256);
END$$;

-- Uppgifter ur kundens signerade avtal: begärd mätmetod och kunduppgifter. En handläggare
-- registrerar uppgiften mot avtalets arkiverade PDF, en annan behörig person godkänner den.
-- Ändrad mätmetod och produktionsavtal kräver fortfarande utgivarens signerade källa.
CREATE FUNCTION gridex_contract_source_intake.registered_v1(a gridex_contract_source_intake.artifacts)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  p jsonb;
BEGIN
  IF (a.kind IN ('masterdata_declaration', 'contract_requested_method')) IS NOT TRUE
     OR a.issuer_key_id IS NOT NULL OR a.representation_id IS NOT NULL OR a.signature_hex IS NOT NULL
     OR a.source_original IS NULL OR a.agreement_original IS NULL
     OR encode(sha256(a.source_original), 'hex') IS DISTINCT FROM a.source_sha256
     OR encode(sha256(a.agreement_original), 'hex') IS DISTINCT FROM a.agreement_sha256
     OR EXISTS (SELECT FROM gridex_contract_source_intake.revocations r WHERE r.target_kind = 'artifact' AND r.target_id = a.id) THEN
    RETURN NULL;
  END IF;
  p := convert_from(a.source_original, 'UTF8')::jsonb;
  IF p IS DISTINCT FROM jsonb_build_object('format', 'ediel_contract_registered_source_v1', 'kind', a.kind, 'environment', a.environment,
      'contractId', a.contract_id, 'agreementHash', a.agreement_sha256, 'claims', a.claims) THEN
    RETURN NULL;
  END IF;
  RETURN p;
EXCEPTION WHEN invalid_text_representation OR character_not_in_repertoire THEN
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION gridex_contract_source_intake.scope_v1(c uuid, ct uuid, env text, k text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $_$
DECLARE contract public.customer_contracts%rowtype;doc public.customer_contract_documents%rowtype;point public.metering_points%rowtype;site public.customer_sites%rowtype;header jsonb;network jsonb;legal_id text;id_count bigint;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();IF (env IN('test','production')) IS NOT TRUE OR NOT EXISTS(SELECT FROM gridex_contract_source_intake.kinds WHERE kind=k) THEN RAISE EXCEPTION 'contract_intake_scope_kind_environment_required';END IF;
 SELECT * INTO contract FROM public.customer_contracts WHERE id=ct AND company_id=c FOR SHARE;
 SELECT * INTO point FROM public.metering_points WHERE id=contract.metering_point_id AND company_id=c FOR SHARE;
 SELECT * INTO site FROM public.customer_sites WHERE id=coalesce(contract.customer_site_id,contract.site_id) AND company_id=c FOR SHARE;
 IF contract.id IS NULL OR (contract.status IN('signed','active')) IS NOT TRUE OR contract.signed_at IS NULL OR contract.signed_at>clock_timestamp() OR nullif(contract.signed_version,'') IS NULL OR contract.signature_snapshot IS NULL
 OR contract.signature_snapshot->>'company_id' IS DISTINCT FROM c::text OR contract.signature_snapshot->>'customer_id' IS DISTINCT FROM contract.customer_id::text OR contract.signature_snapshot->>'contract_id' IS DISTINCT FROM contract.id::text
 OR contract.signature_snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(contract.signature_snapshot::text,'UTF8')),'hex') OR point.id IS NULL OR site.id IS NULL OR point.customer_id IS DISTINCT FROM contract.customer_id OR site.customer_id IS DISTINCT FROM contract.customer_id
 OR coalesce(point.customer_site_id,point.site_id) IS DISTINCT FROM site.id OR(contract.customer_site_id IS NOT NULL AND contract.customer_site_id<>site.id) OR(contract.site_id IS NOT NULL AND contract.site_id<>site.id)
 OR NOT EXISTS(SELECT FROM public.customers WHERE id=contract.customer_id AND company_id=c) THEN RAISE EXCEPTION 'contract_intake_actual_signed_contract_tuple_required';END IF;
 PERFORM public.ediel_require_contract_records_available_v1(c,contract.id);
 SELECT * INTO doc FROM public.customer_contract_documents WHERE company_id=c AND customer_contract_id=ct AND document_type='signed_contract_pdf' AND document_sha256=contract.document_sha256 AND verified_at IS NOT NULL ORDER BY id LIMIT 1 FOR SHARE;
 IF doc.id IS NULL OR doc.mime_type IS DISTINCT FROM 'application/pdf' OR doc.verified_at>clock_timestamp() OR doc.storage_bucket IS DISTINCT FROM 'customer-contract-documents' OR nullif(doc.storage_path,'') IS NULL OR NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id=doc.storage_bucket AND name=doc.storage_path) THEN RAISE EXCEPTION 'contract_intake_actual_signed_pdf_custody_required';END IF;
 network:=CASE WHEN k IN('masterdata_declaration','contract_requested_method') THEN gridex_brp_changes.supply_network_v1(c,env,point.grid_owner_ediel_id,point.grid_area_code) ELSE gridex_network_registry_sources.network_for_company_v1(c,point.grid_owner_ediel_id,env) END;
 IF coalesce(nullif(point.ediel_metering_point_id,''),nullif(point.meter_point_id,'')) !~ '^[0-9]{18}$' OR nullif(point.grid_area_code,'') IS NULL OR network->>'status' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'contract_intake_current_company_network_source_required';END IF;
 SELECT count(DISTINCT (actor_id,identifier_value)),min(identifier_value) INTO id_count,legal_id FROM public.tenant_actor_identifiers WHERE company_id=c AND environment=env AND identifier_type='EdielId' AND valid_from<=clock_timestamp() AND(valid_to IS NULL OR valid_to>clock_timestamp());
 IF id_count<>1 THEN RAISE EXCEPTION 'contract_intake_unique_legal_supplier_required';END IF;
 header:=gridex_ai_processing.header_tenant_basis_v1(c,env,legal_id);
 IF nullif(header->>'legalActorId','') IS NULL OR header->>'legalSupplier' IS DISTINCT FROM legal_id OR header->>'companyId' IS DISTINCT FROM c::text OR header->>'environment' IS DISTINCT FROM env THEN RAISE EXCEPTION 'contract_intake_current_legal_supplier_required';END IF;
 IF k='production_contract_event' AND point.product_direction IS DISTINCT FROM 'production' THEN RAISE EXCEPTION 'contract_intake_actual_production_point_required';END IF;
 RETURN jsonb_build_object('companyId',c,'environment',env,'kind',k,'contractId',ct,'contractRevision',contract.signed_version,'protectedContractHash',gridex_received_sources.production_contract_hash_v1(contract),'signatureHash',contract.signature_snapshot_sha256,
 'contractDocumentId',doc.id,'agreementHash',doc.document_sha256,'storageBucket',doc.storage_bucket,'storagePath',doc.storage_path,'customerId',contract.customer_id,'siteId',site.id,'meteringPointId',point.id,'pointId',coalesce(nullif(point.ediel_metering_point_id,''),nullif(point.meter_point_id,'')),
 'identityAgency','9','gridArea',point.grid_area_code,'legalActorId',header->>'legalActorId','legalSenderId',legal_id,'legalReceiverId',point.grid_owner_ediel_id,'networkBasis',network->'basis');
END$_$;

-- Ett original med kvitto prövas exakt som förut. Bara ett original helt utan kvitto kan vara en registrerad uppgift.

CREATE OR REPLACE FUNCTION gridex_contract_source_intake.receipt_v1(a gridex_contract_source_intake.artifacts) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE key gridex_contract_source_intake.issuer_keys%rowtype;rep gridex_contract_source_intake.representations%rowtype;p jsonb;at timestamptz;issued timestamptz;expires timestamptz;purpose text;
BEGIN
 IF a.issuer_key_id IS NULL AND a.representation_id IS NULL AND a.signature_hex IS NULL THEN RETURN gridex_contract_source_intake.registered_v1(a);END IF;
 IF a.source_original IS NULL OR a.agreement_original IS NULL OR encode(sha256(a.source_original),'hex') IS DISTINCT FROM a.source_sha256 OR encode(sha256(a.agreement_original),'hex') IS DISTINCT FROM a.agreement_sha256 OR a.signature_hex IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO key FROM gridex_contract_source_intake.issuer_keys WHERE id=a.issuer_key_id AND company_id=a.company_id AND environment=a.environment FOR SHARE;
 SELECT * INTO rep FROM gridex_contract_source_intake.representations WHERE id=a.representation_id AND issuer_key_id=key.id AND company_id=a.company_id AND environment=a.environment AND kind=a.kind AND legal_actor_id=(a.native_scope->>'legalActorId')::uuid FOR SHARE;at:=clock_timestamp();
 IF key.id IS NULL OR rep.id IS NULL OR key.valid_from>at OR key.valid_to<=at OR rep.valid_from>at OR rep.valid_to<=at
 OR EXISTS(SELECT FROM gridex_contract_source_intake.revocations WHERE target_kind='key' AND target_id=key.id OR target_kind='representation' AND target_id=rep.id OR target_kind='artifact' AND target_id=a.id)
 OR encode(gridex_requested_changes.receipt_hmac_sha256_v1(a.source_original,key.signing_key),'hex') IS DISTINCT FROM a.signature_hex THEN RETURN NULL;END IF;
 p:=convert_from(a.source_original,'UTF8')::jsonb;issued:=(p->>'issuedAt')::timestamptz;expires:=(p->>'expiresAt')::timestamptz;SELECT kinds.purpose INTO STRICT purpose FROM gridex_contract_source_intake.kinds WHERE kind=a.kind;
 IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p)x) IS DISTINCT FROM ARRAY['agreementHash','claims','expiresAt','format','issuedAt','issuerCode','legalAuthorityReference','nativeScope','purpose','receiptId','representationReference']::text[]
 OR p->>'format' IS DISTINCT FROM 'ediel_contract_original_source_v1' OR p->>'purpose' IS DISTINCT FROM purpose OR p->>'issuerCode' IS DISTINCT FROM key.issuer_code OR p->>'legalAuthorityReference' IS DISTINCT FROM key.legal_authority_reference OR p->>'representationReference' IS DISTINCT FROM rep.legal_representation_reference
 OR p->'nativeScope' IS DISTINCT FROM a.native_scope OR p->>'agreementHash' IS DISTINCT FROM a.agreement_sha256 OR p->'claims' IS DISTINCT FROM a.claims OR nullif(p->>'receiptId','') IS NULL
 OR isfinite(issued) IS NOT TRUE OR isfinite(expires) IS NOT TRUE OR expires<=issued OR issued>a.captured_at OR issued>at OR expires<=at OR issued<greatest(key.valid_from,rep.valid_from) OR expires>least(key.valid_to,rep.valid_to) THEN RETURN NULL;END IF;
 RETURN p;
 EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR character_not_in_repertoire THEN RETURN NULL;
END$$;

-- ---------------------------------------------------------------------------
-- 3. Z08H: hävningen i det egna registret som grund
-- ---------------------------------------------------------------------------

-- Mandatet binds till den registrerade hävning som granskades. Ändras den prövas underlaget på nytt.
ALTER TABLE gridex_supply_rescission.mandates ADD COLUMN registered_termination jsonb;

-- Granskarens intyg att citatet står i ett original vars text inte går att läsa maskinellt.
-- Vem och när står redan på granskningen (reviewer_user_id, reviewed_at), som inte går att ändra.
ALTER TABLE gridex_supply_rescission.reviews
  ADD COLUMN clause_attested_page integer,
  ADD COLUMN clause_attested_source_hash text,
  ADD CONSTRAINT reviews_clause_attestation_check CHECK (
    clause_attested_page IS NULL AND clause_attested_source_hash IS NULL
    OR (decision = 'approved' AND source_clause_quote IS NOT NULL AND clause_attested_page BETWEEN 1 AND 9999
      AND clause_attested_source_hash ~ '^[0-9a-f]{64}$') IS TRUE);

-- Sidan i ett fullständigt intyg. NULL när intyget saknas eller har fel form.
CREATE FUNCTION gridex_supply_rescission.clause_attested_page_v1(review jsonb)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN review #>> '{sourceClauseAttestation,page}' ~ '^[1-9][0-9]{0,3}$' THEN
    CASE WHEN review -> 'sourceClauseAttestation' = jsonb_build_object('confirmed', true, 'page', (review #>> '{sourceClauseAttestation,page}')::integer)
      THEN (review #>> '{sourceClauseAttestation,page}')::integer END END
$$;

-- 'found' när citatet står ordagrant i filens text. 'attested' när filen är en PDF, citatet inte går
-- att läsa maskinellt och granskaren intygar sidan. Annars koden för det som saknas.
CREATE FUNCTION gridex_supply_rescission.clause_basis_v1(a gridex_supply_rescission.artifacts, review jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE
    WHEN nullif(btrim(review ->> 'sourceClauseLocator'), '') IS NULL OR length(review ->> 'sourceClauseLocator') > 2000
      OR nullif(btrim(review ->> 'sourceClauseQuote'), '') IS NULL OR length(review ->> 'sourceClauseQuote') > 2000 THEN 'actual_original_legal_source_clause_required'
    WHEN position(convert_to(review ->> 'sourceClauseQuote', 'UTF8') IN a.source_bytes) > 0 THEN 'found'
    WHEN (a.mime_type = 'application/pdf' AND substring(a.source_bytes FROM 1 FOR 5) = convert_to('%PDF-', 'UTF8')) IS NOT TRUE THEN 'actual_original_legal_source_clause_required'
    WHEN gridex_supply_rescission.clause_attested_page_v1(review) IS NOT NULL THEN 'attested'
    ELSE 'registered_rescission_clause_attestation_required' END
$$;

-- Gäller bara ett original utan utfärdarkvitto. Ett medskickat kvitto prövas alltid för sig.
CREATE FUNCTION gridex_supply_rescission.registered_source_v1(a gridex_supply_rescission.artifacts, reviewer uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE
  e public.customer_contract_events%rowtype;
  contract public.customer_contracts%rowtype;
  mp public.metering_points%rowtype;
  own jsonb;
  effective timestamptz;
  missing text[] := ARRAY[]::text[];
BEGIN
  PERFORM gridex_supply_rescission.lock_v1();
  effective := (a.scope ->> 'effectiveAt')::timestamptz;
  IF a.source_bytes IS NULL OR encode(sha256(a.source_bytes), 'hex') IS DISTINCT FROM a.source_hash
     OR encode(sha256(convert_to(a.scope::text, 'UTF8')), 'hex') IS DISTINCT FROM a.scope_hash
     OR gridex_ediel_retention.protected_copy_current_v1(a.company_id, a.id) IS NOT TRUE THEN
    missing := array_append(missing, 'registered_rescission_original_unavailable');
  END IF;
  SELECT * INTO contract FROM public.customer_contracts WHERE id = (a.scope ->> 'contractId')::uuid AND company_id = a.company_id FOR SHARE;
  SELECT * INTO mp FROM public.metering_points WHERE id = (a.scope ->> 'pointId')::uuid AND company_id = a.company_id FOR SHARE;
  -- Registret har högst en uppsägning från bolaget per avtal. Den skrivs bara av bolagets egen registrering.
  SELECT * INTO e FROM public.customer_contract_events x WHERE x.company_id = a.company_id AND x.customer_contract_id = contract.id
    AND x.event_type = 'supplier_termination_withdrawal' ORDER BY x.created_at, x.id LIMIT 1 FOR SHARE;
  IF e.id IS NULL OR e.actor_user_id IS NULL OR nullif(btrim(e.metadata ->> 'ground'), '') IS NULL OR e.happened_at > clock_timestamp() THEN
    missing := array_append(missing, 'registered_rescission_termination_missing');
  ELSE
    -- NY.13, NY.47: Z08H är till för hävning. En annan uppsägning räcker inte, och inte heller en utan angivet slag.
    IF e.metadata ->> 'termination_kind' = 'other' THEN
      missing := array_append(missing, 'registered_rescission_other_termination');
    ELSIF e.metadata ->> 'termination_kind' IS DISTINCT FROM 'rescission' THEN
      missing := array_append(missing, 'registered_rescission_kind_missing');
    END IF;
    IF e.customer_id::text IS DISTINCT FROM a.scope ->> 'customerId' OR e.metadata ->> 'meteringPointId' IS DISTINCT FROM a.scope ->> 'pointId'
       OR e.metadata ->> 'energyDirection' IS DISTINCT FROM 'consumption' THEN
      missing := array_append(missing, 'registered_rescission_termination_other_supply');
    END IF;
    -- Leveransen upphör när den sista leveransdagen är slut, räknat i Ediels marknadstid (UTC+1).
    IF nullif(btrim(e.metadata ->> 'supplyEndOn'), '') IS NULL THEN
      missing := array_append(missing, 'registered_rescission_end_day_missing');
    ELSIF ((e.metadata ->> 'supplyEndOn')::date + 1)::timestamp AT TIME ZONE 'Etc/GMT-1' IS DISTINCT FROM effective THEN
      missing := array_append(missing, 'registered_rescission_termination_other_end');
    END IF;
    IF reviewer IS NOT NULL AND reviewer = e.actor_user_id THEN
      missing := array_append(missing, 'registered_rescission_separate_reviewer');
    END IF;
  END IF;
  -- NY.13: hävning med Z08H gäller bara uttag.
  IF gridex_brp_changes.registered_point_direction_v1(mp, contract) IS DISTINCT FROM 'consumption' THEN
    missing := array_append(missing, 'registered_rescission_consumption_only');
  ELSE
    own := gridex_brp_changes.registered_brp_v1(a.company_id, a.environment, a.scope ->> 'legalReceiverId', a.scope ->> 'gridArea',
      'consumption', effective - interval '1 minute');
    IF own ->> 'status' IS DISTINCT FROM 'authorized' THEN
      missing := missing || ARRAY(SELECT jsonb_array_elements_text(own -> 'missing'));
    ELSIF own ->> 'brpEdielId' IS DISTINCT FROM a.scope ->> 'balanceResponsibleId' THEN
      missing := array_append(missing, 'registered_brp_differs_from_supply');
    END IF;
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN cardinality(missing) = 0 THEN 'authorized' ELSE 'held' END, 'missing', to_jsonb(missing),
    'sourceKind', 'registered_supplier_termination', 'registryGroundId', own ->> 'registryGroundId',
    'termination', CASE WHEN e.id IS NOT NULL THEN jsonb_build_object('eventId', e.id, 'kind', e.metadata ->> 'termination_kind', 'terminatedAt', e.happened_at,
      'supplyEndOn', e.metadata ->> 'supplyEndOn', 'ground', e.metadata ->> 'ground', 'registeredBy', e.actor_user_id) END);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
  RETURN jsonb_build_object('status', 'held', 'missing', jsonb_build_array('registered_rescission_original_unavailable'));
END
$$;

CREATE FUNCTION gridex_supply_rescission.source_basis_v1(a gridex_supply_rescission.artifacts, reviewer uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN coalesce(jsonb_typeof(a.issuer_receipt), 'null') = 'null' THEN gridex_supply_rescission.registered_source_v1(a, reviewer)
    WHEN gridex_supply_rescission.receipt_current_v1(a) IS TRUE THEN jsonb_build_object('status', 'authorized', 'missing', '[]'::jsonb, 'sourceKind', 'signed_issuer_receipt')
    ELSE jsonb_build_object('status', 'held', 'missing', jsonb_build_array('authentic_current_legal_rescission_issuer_and_prerequisites')) END
$$;

CREATE OR REPLACE FUNCTION gridex_supply_rescission.mandate_current_v1(c uuid, mandate uuid, fresh boolean DEFAULT true) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE m gridex_supply_rescission.mandates%rowtype;a gridex_supply_rescission.artifacts%rowtype;r gridex_supply_rescission.reviews%rowtype;current_scope jsonb;BEGIN
 PERFORM gridex_supply_rescission.lock_v1();SELECT * INTO m FROM gridex_supply_rescission.mandates WHERE id=mandate AND company_id=c;SELECT * INTO a FROM gridex_supply_rescission.artifacts WHERE id=m.artifact_id AND company_id=c;SELECT * INTO r FROM gridex_supply_rescission.reviews WHERE id=m.review_id AND artifact_id=a.id AND company_id=c;
 IF m.id IS NULL OR a.id IS NULL OR r.id IS NULL OR r.decision IS DISTINCT FROM 'approved' OR r.reviewer_user_id=a.submitted_by OR gridex_supply_rescission.actor_v1(c,a.submitted_by,'archive') IS NOT TRUE OR gridex_supply_rescission.actor_v1(c,r.reviewer_user_id,'review') IS NOT TRUE OR (SELECT basis->>'status' IS DISTINCT FROM 'authorized' OR basis->'termination' IS DISTINCT FROM m.registered_termination FROM gridex_supply_rescission.source_basis_v1(a,r.reviewer_user_id) basis) OR m.source_hash IS DISTINCT FROM a.source_hash OR m.scope IS DISTINCT FROM a.scope THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT FROM public.tenant_ediel_profiles WHERE company_id=c AND environment=m.environment AND market='electricity' AND is_enabled AND valid_from<=clock_timestamp() AND(valid_to IS NULL OR clock_timestamp()<valid_to)) OR NOT EXISTS(SELECT FROM public.tenant_actor_roles WHERE company_id=c AND environment=m.environment AND actor_id::text=m.scope->>'legalActorId' AND role_code='electricity_supplier' AND valid_from<=clock_timestamp() AND(valid_to IS NULL OR clock_timestamp()<valid_to)) OR (SELECT count(DISTINCT(company_id,actor_id)) FROM public.tenant_actor_identifiers WHERE environment=m.environment AND identifier_type='EdielId' AND identifier_value=m.scope->>'legalSenderId' AND valid_from<=clock_timestamp() AND(valid_to IS NULL OR clock_timestamp()<valid_to))<>1 OR NOT EXISTS(SELECT FROM public.tenant_actor_identifiers WHERE company_id=c AND environment=m.environment AND actor_id::text=m.scope->>'legalActorId' AND identifier_type='EdielId' AND identifier_value=m.scope->>'legalSenderId' AND valid_from<=clock_timestamp() AND(valid_to IS NULL OR clock_timestamp()<valid_to)) OR (SELECT count(DISTINCT actor_id) FROM public.platform_actor_identifiers WHERE identifier_value=m.scope->>'legalReceiverId' AND lower(identifier_type) IN('edielid','ediel_id') AND is_verified AND(valid_from IS NULL OR valid_from<=(clock_timestamp()::date)) AND(valid_to IS NULL OR (clock_timestamp()::date)<=valid_to))<>1 OR NOT EXISTS(SELECT FROM public.platform_actor_identifiers WHERE actor_id::text=m.scope->>'dsoActorId' AND identifier_value=m.scope->>'legalReceiverId' AND lower(identifier_type) IN('edielid','ediel_id') AND is_verified AND(valid_from IS NULL OR valid_from<=(clock_timestamp()::date)) AND(valid_to IS NULL OR (clock_timestamp()::date)<=valid_to)) OR NOT EXISTS(SELECT FROM public.customer_contracts contract WHERE contract.id::text=m.scope->>'contractId' AND contract.company_id=c AND contract.customer_id::text=m.scope->>'customerId' AND contract.metering_point_id::text=m.scope->>'pointId' AND gridex_received_sources.production_contract_hash_v1(contract)=m.scope->>'contractHash') THEN RETURN false;END IF;
 IF fresh THEN current_scope:=gridex_supply_rescission.scope_v1(c,a.selector);IF current_scope IS DISTINCT FROM m.scope OR gridex_supply_rescission.calendar_cutoff_v1((m.scope->>'effectiveAt')::timestamptz,clock_timestamp()) IS NOT TRUE THEN RETURN false;END IF;END IF;
 RETURN true;
END$$;

CREATE OR REPLACE FUNCTION public.ediel_review_supply_rescission_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid, p_review jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE gridex_intake_session_result_v1 jsonb; a gridex_supply_rescission.artifacts%rowtype;m gridex_supply_rescission.mandates%rowtype;rid uuid;missing jsonb:='[]';scope jsonb;source jsonb;clause text;BEGIN PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'review');
 IF gridex_supply_rescission.actor_v1(p_company_id,p_actor_user_id,'review') IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_reviewer_forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM gridex_supply_rescission.artifacts WHERE id=p_artifact_id AND company_id=p_company_id;
 IF a.id IS NULL OR a.submitted_by=p_actor_user_id THEN RAISE EXCEPTION 'supply_rescission_independent_reviewer_required';END IF;
 IF jsonb_typeof(p_review) IS DISTINCT FROM 'object' OR p_review-ARRAY['sourceHash','scopeHash','decision','reason','sourceClauseLocator','sourceClauseQuote','sourceClauseAttestation']<>'{}'::jsonb OR p_review ? 'sourceClauseAttestation' AND gridex_supply_rescission.clause_attested_page_v1(p_review) IS NULL OR p_review->>'sourceHash' IS DISTINCT FROM a.source_hash OR p_review->>'scopeHash' IS DISTINCT FROM a.scope_hash OR p_review->>'decision' NOT IN('approve','hold','reject') OR nullif(btrim(p_review->>'reason'),'') IS NULL OR length(p_review->>'reason')>2000 THEN RAISE EXCEPTION 'supply_rescission_review_binding_required';END IF;
 SELECT * INTO m FROM gridex_supply_rescission.mandates WHERE artifact_id=a.id AND company_id=p_company_id;
 IF m.id IS NOT NULL THEN gridex_intake_session_result_v1 := jsonb_build_object('status',CASE WHEN gridex_supply_rescission.mandate_current_v1(p_company_id,m.id) THEN 'authorized' ELSE 'held' END,'companyId',p_company_id,'artifactId',a.id,'mandateId',m.id,'missing',CASE WHEN gridex_supply_rescission.mandate_current_v1(p_company_id,m.id) THEN '[]'::jsonb ELSE '["current_legal_source_or_scope_held"]'::jsonb END); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'review'); RETURN gridex_intake_session_result_v1;END IF;
 scope:=gridex_supply_rescission.scope_v1(p_company_id,a.selector);
 source:=gridex_supply_rescission.source_basis_v1(a,p_actor_user_id);
 IF p_review->>'decision' IN('hold','reject') THEN missing:=jsonb_build_array('explicit_independent_legal_source_review_'||(p_review->>'decision'));
 ELSIF scope IS DISTINCT FROM a.scope THEN missing:='["actual_current_own_supply_contract_and_national_source_grammar"]';
 ELSIF source->>'status' IS DISTINCT FROM 'authorized' THEN missing:=source->'missing';
 ELSIF gridex_supply_rescission.calendar_cutoff_v1((scope->>'effectiveAt')::timestamptz,clock_timestamp()) IS NOT TRUE THEN missing:='["national_z08h_effective_calendar_day_cutoff_passed"]';
 ELSE clause:=gridex_supply_rescission.clause_basis_v1(a,p_review);IF (clause IN('found','attested')) IS NOT TRUE THEN missing:=jsonb_build_array(clause);END IF;END IF;
 INSERT INTO gridex_supply_rescission.reviews(company_id,artifact_id,reviewer_user_id,decision,reason,source_clause_locator,source_clause_quote,missing,clause_attested_page,clause_attested_source_hash) VALUES(p_company_id,a.id,p_actor_user_id,CASE WHEN missing='[]'::jsonb THEN 'approved' WHEN p_review->>'decision'='reject' THEN 'rejected' ELSE 'held' END,p_review->>'reason',p_review->>'sourceClauseLocator',p_review->>'sourceClauseQuote',missing,CASE WHEN clause='attested' THEN gridex_supply_rescission.clause_attested_page_v1(p_review) END,CASE WHEN clause='attested' THEN a.source_hash END) RETURNING id INTO rid;
 IF clause='attested' THEN INSERT INTO public.audit_logs(company_id,actor_user_id,action,entity_type,entity_id,metadata) VALUES(p_company_id,p_actor_user_id,'ediel.supply_rescission.clause_attested','supply_rescission',rid,jsonb_build_object('artifactId',a.id,'reviewId',rid,'sourceHash',a.source_hash,'page',gridex_supply_rescission.clause_attested_page_v1(p_review)));END IF;
 IF missing<>'[]'::jsonb THEN gridex_intake_session_result_v1 := jsonb_build_object('status',CASE WHEN p_review->>'decision'='reject' THEN 'rejected' ELSE 'held' END,'companyId',p_company_id,'artifactId',a.id,'missing',missing); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'review'); RETURN gridex_intake_session_result_v1;END IF;
 INSERT INTO gridex_supply_rescission.mandates(company_id,environment,artifact_id,review_id,scope,source_hash,registered_termination) VALUES(p_company_id,a.environment,a.id,rid,a.scope,a.source_hash,source->'termination') RETURNING * INTO m;
 IF gridex_supply_rescission.mandate_current_v1(p_company_id,m.id) IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_postcommit_current_mandate_required';END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,action,entity_type,entity_id,metadata) VALUES(p_company_id,p_actor_user_id,'ediel.supply_rescission.mandate_created','supply_rescission',m.id,jsonb_build_object('artifactId',a.id,'sourceHash',a.source_hash,'scopeHash',a.scope_hash,'reviewId',rid,'sourceBasis',source));
 IF gridex_supply_rescission.actor_v1(p_company_id,p_actor_user_id,'review') IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_post_write_reviewer_forbidden' USING ERRCODE='42501';END IF;
 IF gridex_supply_rescission.mandate_current_v1(p_company_id,m.id) IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_post_write_current_mandate_required';END IF;
 gridex_intake_session_result_v1 := jsonb_build_object('status','authorized','companyId',p_company_id,'artifactId',a.id,'mandateId',m.id,'missing','[]'::jsonb); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'review'); RETURN gridex_intake_session_result_v1;
END$$;

CREATE OR REPLACE FUNCTION public.ediel_read_supply_rescission_artifact_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid, p_include_bytes boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE gridex_intake_session_result_v1 jsonb; a gridex_supply_rescission.artifacts%rowtype;m gridex_supply_rescission.mandates%rowtype;r gridex_supply_rescission.reviews%rowtype;current boolean;registered jsonb;out jsonb;BEGIN PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, (SELECT s.customer_id FROM public.customer_supply_periods s WHERE s.company_id = p_company_id AND s.id = (SELECT (a0.selector->>'supplyPeriodId')::uuid FROM gridex_supply_rescission.artifacts a0 WHERE a0.company_id = p_company_id AND a0.id = p_artifact_id))); PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'read');
 IF gridex_supply_rescission.actor_v1(p_company_id,p_actor_user_id,'read') IS NOT TRUE THEN RAISE EXCEPTION 'supply_rescission_actor_forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM gridex_supply_rescission.artifacts WHERE id=p_artifact_id AND company_id=p_company_id;IF a.id IS NULL THEN RAISE EXCEPTION 'supply_rescission_artifact_unavailable';END IF;
 SELECT * INTO m FROM gridex_supply_rescission.mandates WHERE artifact_id=a.id AND company_id=p_company_id;
 SELECT * INTO r FROM gridex_supply_rescission.reviews WHERE artifact_id=a.id AND company_id=p_company_id ORDER BY reviewed_at DESC,id DESC LIMIT 1;
 IF coalesce(jsonb_typeof(a.issuer_receipt),'null')='null' THEN registered:=gridex_supply_rescission.registered_source_v1(a,NULL);END IF;
 current:=m.id IS NOT NULL AND gridex_supply_rescission.mandate_current_v1(p_company_id,m.id);
 out:=jsonb_build_object('status',CASE WHEN current THEN 'authorized' WHEN m.id IS NOT NULL THEN 'held' WHEN r.decision='rejected' THEN 'rejected' WHEN r.id IS NOT NULL THEN 'held' ELSE 'archived' END,'companyId',p_company_id,'artifactId',a.id,'mandateId',m.id,'sourceHash',a.source_hash,'scopeHash',a.scope_hash,'scope',a.scope,'sourceReference',a.source_reference,'sourceVersion',a.source_version,'mimeType',a.mime_type,'byteLength',octet_length(a.source_bytes),'missing',CASE WHEN current THEN '[]'::jsonb WHEN m.id IS NOT NULL THEN '["current_legal_source_or_scope_held"]'::jsonb WHEN r.id IS NULL AND registered IS NOT NULL THEN registered->'missing'||'["registered_rescission_separate_review"]'::jsonb ELSE coalesce(r.missing,'["authentic_legal_rescission_issuer_and_separate_qualified_review"]'::jsonb) END,'registeredBasis',registered,'submittedBy',a.submitted_by);
 IF p_include_bytes THEN IF a.source_bytes IS NULL OR encode(sha256(a.source_bytes),'hex') IS DISTINCT FROM a.source_hash THEN RAISE EXCEPTION 'supply_rescission_original_bytes_unavailable';END IF;out:=out||jsonb_build_object('bytesBase64',encode(a.source_bytes,'base64'));END IF;gridex_intake_session_result_v1 := out; PERFORM gridex_supply_rescission.require_intake_session_v1(p_company_id,p_actor_user_id,'read'); RETURN gridex_intake_session_result_v1;
END$$;

-- ---------------------------------------------------------------------------
-- Behörigheter: bara servern kör de nya kommandona, de interna funktionerna når ingen klient.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  v_function regprocedure;
BEGIN
  FOREACH v_function IN ARRAY ARRAY[
    'gridex_brp_changes.registered_market_actor_v1(text,text)',
    'gridex_brp_changes.registered_point_direction_v1(public.metering_points,public.customer_contracts)',
    'gridex_brp_changes.registered_ground_v1(uuid,text,text,text,timestamptz)',
    'gridex_brp_changes.registered_brp_v1(uuid,text,text,text,text,timestamptz)',
    'gridex_brp_changes.supply_network_v1(uuid,text,text,text)',
    'gridex_brp_changes.registered_contract_brp_v1(uuid,uuid,text,uuid,uuid,uuid,timestamptz)',
    'gridex_brp_sources.new_supply_source_v1(uuid,uuid,uuid,text,text,uuid,uuid,uuid,timestamptz)',
    'gridex_ai_processing.header_tenant_basis_v1(uuid,text,text)',
    'gridex_contract_source_intake.registered_v1(gridex_contract_source_intake.artifacts)',
    'gridex_supply_rescission.clause_attested_page_v1(jsonb)',
    'gridex_supply_rescission.clause_basis_v1(gridex_supply_rescission.artifacts,jsonb)',
    'gridex_supply_rescission.registered_source_v1(gridex_supply_rescission.artifacts,uuid)',
    'gridex_supply_rescission.source_basis_v1(gridex_supply_rescission.artifacts,uuid)',
    'public.ediel_register_company_brp_v1(uuid,uuid,jsonb)',
    'public.ediel_review_company_brp_v1(uuid,uuid,uuid,text,text,text)',
    'public.ediel_revoke_company_brp_v1(uuid,uuid,uuid,text)',
    'public.ediel_list_company_brp_v1(uuid,uuid)',
    'public.ediel_read_company_brp_original_v1(uuid,uuid,uuid)']::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', v_function);
  END LOOP;
END
$$;

GRANT EXECUTE ON FUNCTION public.ediel_register_company_brp_v1(uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.ediel_review_company_brp_v1(uuid, uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ediel_revoke_company_brp_v1(uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ediel_list_company_brp_v1(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.ediel_read_company_brp_original_v1(uuid, uuid, uuid) TO service_role;
