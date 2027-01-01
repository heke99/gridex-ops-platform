-- Ägarbeslut: bolagets eget val av balansansvarig räcker. Inget avtal, dokument eller separat
-- godkännande krävs. Valet i bolagets Ediel-inställning blir direkt den registrerade
-- balansansvariga för hela Sverige. Det gäller befintliga val, nya val och alla framtida bolag.
--
-- * Grunden heter "Valt av bolaget". Något dokument anges aldrig.
-- * Aktören måste finnas som verifierad och aktiv balansansvarig i aktörsregistret. Annars
--   blir valet inte registrerat, och anmälan stannar med ett tydligt besked. Blir aktören
--   verifierad senare registreras valet då.
-- * Vem som valde och när sparas. Raderna ändras aldrig i efterhand.
-- * Ett byte av balansansvarig gäller tidigast från dagen för bytet. Det tidigare valet står
--   kvar som historik, så pågående leveranser och skickade anmälningar påverkas inte.
-- * Den som vill kan fortfarande registrera ett undantag för ett nätområde med underlag. Då
--   räcker en behörig person.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

ALTER TABLE gridex_brp_changes.registry_registrations
  ADD COLUMN basis text NOT NULL DEFAULT 'document',
  ADD COLUMN choice jsonb,
  ALTER COLUMN source_original DROP NOT NULL,
  ALTER COLUMN source_mime_type DROP NOT NULL,
  ADD CONSTRAINT registry_registrations_basis CHECK (
    (basis = 'document' AND choice IS NULL AND source_original IS NOT NULL AND source_mime_type IS NOT NULL)
    OR (basis = 'company_choice' AND direction = 'both' AND source_original IS NULL AND source_mime_type IS NULL
      AND choice IS NOT NULL AND source_sha256 = encode(sha256(convert_to(choice::text, 'UTF8')), 'hex')));
ALTER TABLE gridex_brp_changes.registry_registration_reviews
  DROP CONSTRAINT registry_registration_reviews_separate_person;

-- Ett val som gäller vid tidpunkten och pekar på just den här balansansvariga, även ett tidigare val.
CREATE FUNCTION gridex_brp_changes.chosen_ground_v1(c uuid, env text, brp text, at timestamptz)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
  SELECT g.id FROM gridex_brp_changes.registry_grounds g
  WHERE g.company_id = c AND g.environment = env AND g.brp_ediel_id = brp AND g.registry_version LIKE 'company_choice:%'
    AND g.valid_from <= at AND (g.valid_to IS NULL OR at < g.valid_to)
    AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = g.id)
  ORDER BY g.valid_from DESC, g.approved_at DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION gridex_brp_changes.chosen_ground_v1(uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_brp_changes.sync_company_choice_v1(c uuid, env text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET "TimeZone" TO 'UTC' AS $$
DECLARE
  s public.ediel_brp_settings%rowtype;
  current_ground gridex_brp_changes.registry_grounds%rowtype;
  closed record;
  today date := (clock_timestamp() AT TIME ZONE 'Etc/GMT-1')::date;
  chooser uuid;
  brp_actor uuid;
  starts timestamptz;
  ends timestamptz;
  v_choice jsonb;
  v_hash text;
  v_registration uuid := gen_random_uuid();
  v_ground uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':', 'company-brp', c, env, 'both'), 0));
  SELECT b.* INTO s FROM public.ediel_brp_settings b
    WHERE b.company_id = c AND b.environment = env AND b.is_default AND b.is_active;
  SELECT g.* INTO current_ground FROM gridex_brp_changes.registry_grounds g
    WHERE g.company_id = c AND g.environment = env AND g.registry_version LIKE 'company_choice:%'
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = g.id)
    ORDER BY g.approved_at DESC LIMIT 1;
  chooser := coalesce(s.updated_by, s.created_by);
  brp_actor := gridex_brp_changes.registered_market_actor_v1(btrim(s.brp_ediel_id), 'balance_responsible');
  ends := (s.valid_to + 1)::timestamp AT TIME ZONE 'Etc/GMT-1';

  IF s.id IS NOT NULL AND current_ground.brp_ediel_id = btrim(s.brp_ediel_id) THEN
    -- Samma balansansvarig. Är aktören tillfälligt spärrad i registret stoppar den löpande kontrollen.
    IF brp_actor IS NULL THEN RETURN; END IF;
    starts := coalesce(s.valid_from::timestamp AT TIME ZONE 'Etc/GMT-1', current_ground.valid_from);
    IF current_ground.brp_actor_id = brp_actor AND current_ground.valid_to IS NOT DISTINCT FROM ends
       AND (starts = current_ground.valid_from OR EXISTS (SELECT FROM gridex_brp_changes.registry_registrations r
         WHERE r.id = current_ground.registration_id AND r.choice ->> 'statedFrom' IS NOT DISTINCT FROM s.valid_from::text))
    THEN RETURN; END IF;
  ELSIF current_ground.id IS NOT NULL THEN
    starts := greatest(s.valid_from, today)::timestamp AT TIME ZONE 'Etc/GMT-1';
  ELSE
    starts := coalesce(s.valid_from, least(today, (s.updated_at AT TIME ZONE 'Etc/GMT-1')::date))::timestamp AT TIME ZONE 'Etc/GMT-1';
  END IF;
  IF s.id IS NULL OR brp_actor IS NULL OR ends <= starts OR NOT EXISTS (SELECT FROM auth.users u WHERE u.id = chooser) THEN
    starts := NULL;
  END IF;

  -- Utan ett giltigt val upphör det senaste. Ett nytt val ersätter de val som skulle ha börjat senare.
  FOR closed IN SELECT g.id, g.registration_id FROM gridex_brp_changes.registry_grounds g
    WHERE g.company_id = c AND g.environment = env AND g.registry_version LIKE 'company_choice:%'
      AND (g.valid_from > starts OR (starts IS NULL AND (g.valid_from > clock_timestamp()
        OR g.id IN (current_ground.id, gridex_brp_changes.chosen_ground_v1(c, env, g.brp_ediel_id, clock_timestamp())))))
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = g.id)
  LOOP
    INSERT INTO gridex_brp_changes.revocations (target_kind, target_id, source_reference, source_sha256, actor_user_id, revoked_at)
    VALUES ('registry', closed.id, 'Bolaget ändrade sitt val', encode(sha256(convert_to('Bolaget ändrade sitt val', 'UTF8')), 'hex'),
      coalesce(chooser, current_ground.approved_by), clock_timestamp());
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values)
    VALUES (c, coalesce(chooser, current_ground.approved_by), 'ediel_company_brp', closed.registration_id, 'ediel.company_brp.choice_ended',
      jsonb_build_object('registryGroundId', closed.id));
  END LOOP;
  IF starts IS NULL THEN RETURN; END IF;

  v_choice := jsonb_build_object('settingId', s.id, 'companyId', c, 'environment', env, 'brpEdielId', btrim(s.brp_ediel_id),
    'statedFrom', s.valid_from, 'statedThrough', s.valid_to, 'chosenBy', chooser, 'chosenAt', s.updated_at, 'registrationId', v_registration);
  v_hash := encode(sha256(convert_to(v_choice::text, 'UTF8')), 'hex');
  INSERT INTO gridex_brp_changes.registry_registrations (id, company_id, environment, direction, brp_actor_id, brp_ediel_id, valid_from, valid_to,
    source_reference, source_version, source_sha256, registered_by, basis, choice)
  VALUES (v_registration, c, env, 'both', brp_actor, btrim(s.brp_ediel_id), starts, ends, 'Valt av bolaget', '1', v_hash, chooser, 'company_choice', v_choice);
  INSERT INTO gridex_brp_changes.registry_registration_reviews (registration_id, company_id, registered_by, decision, reviewer_user_id, reason)
  VALUES (v_registration, c, chooser, 'approved', chooser, 'Valt av bolaget. Inget dokument krävs.');
  INSERT INTO gridex_brp_changes.registry_grounds (company_id, environment, brp_actor_id, brp_ediel_id, registry_version, source_reference,
    source_sha256, registry_snapshot, approved_by, approved_at, valid_from, valid_to, direction, registration_id)
  VALUES (c, env, brp_actor, btrim(s.brp_ediel_id), 'company_choice:' || v_registration, 'Valt av bolaget', v_hash,
    gridex_brp_changes.registry_snapshot_v1(NULL, brp_actor), chooser, clock_timestamp(), starts, ends, 'both', v_registration)
  RETURNING id INTO v_ground;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values)
  VALUES (c, chooser, 'ediel_company_brp', v_registration, 'ediel.company_brp.chosen', v_choice || jsonb_build_object('registryGroundId', v_ground));
END
$$;
REVOKE ALL ON FUNCTION gridex_brp_changes.sync_company_choice_v1(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_brp_changes.company_choice_changed_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM gridex_brp_changes.sync_company_choice_v1(OLD.company_id, OLD.environment); END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR (NEW.company_id, NEW.environment) IS DISTINCT FROM (OLD.company_id, OLD.environment)) THEN
    PERFORM gridex_brp_changes.sync_company_choice_v1(NEW.company_id, NEW.environment);
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_brp_changes.company_choice_changed_v1() FROM PUBLIC, anon, authenticated, service_role;
-- Körs när sparningen är klar, så att ett byte av förvald rad inte ser ut som att valet togs bort.
CREATE CONSTRAINT TRIGGER gridex_company_brp_choice AFTER INSERT OR UPDATE OR DELETE ON public.ediel_brp_settings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gridex_brp_changes.company_choice_changed_v1();

CREATE FUNCTION gridex_brp_changes.waiting_company_choices_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE waiting record;
BEGIN
  FOR waiting IN SELECT b.company_id, b.environment FROM public.ediel_brp_settings b
    WHERE b.is_default AND b.is_active
      AND (b.valid_to IS NULL OR b.valid_to >= (clock_timestamp() AT TIME ZONE 'Etc/GMT-1')::date)
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.registry_grounds g
        WHERE g.company_id = b.company_id AND g.environment = b.environment AND g.registry_version LIKE 'company_choice:%'
          AND g.brp_ediel_id = btrim(b.brp_ediel_id)
          AND g.brp_actor_id IS NOT DISTINCT FROM coalesce(gridex_brp_changes.registered_market_actor_v1(g.brp_ediel_id, 'balance_responsible'), g.brp_actor_id)
          AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = g.id))
    ORDER BY b.company_id, b.environment
  LOOP
    PERFORM gridex_brp_changes.sync_company_choice_v1(waiting.company_id, waiting.environment);
  END LOOP;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_brp_changes.waiting_company_choices_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER gridex_waiting_brp_choices AFTER INSERT OR UPDATE ON public.platform_market_actors
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_brp_changes.waiting_company_choices_v1();
CREATE TRIGGER gridex_waiting_brp_choices AFTER INSERT OR UPDATE ON public.platform_actor_identifiers
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_brp_changes.waiting_company_choices_v1();
CREATE TRIGGER gridex_waiting_brp_choices AFTER INSERT OR UPDATE ON public.platform_actor_roles
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_brp_changes.waiting_company_choices_v1();

-- Driftsättningssidan visar om bolagets val är klart eller vad som saknas.
CREATE FUNCTION public.gridex_company_brp_status_v1(p_company_id uuid, p_environment text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  s public.ediel_brp_settings%rowtype;
  today date := (statement_timestamp() AT TIME ZONE 'Etc/GMT-1')::date;
BEGIN
  SELECT b.* INTO s FROM public.ediel_brp_settings b
    WHERE b.company_id = p_company_id AND b.environment = p_environment AND b.is_default AND b.is_active;
  RETURN jsonb_build_object('companyId', p_company_id, 'environment', p_environment, 'brpEdielId', s.brp_ediel_id, 'brpName', s.brp_name,
    'validFrom', s.valid_from, 'status', CASE
      WHEN s.id IS NULL THEN 'missing'
      WHEN s.valid_to < today THEN 'ended'
      WHEN gridex_brp_changes.registered_market_actor_v1(btrim(s.brp_ediel_id), 'balance_responsible') IS NULL THEN 'not_verified'
      WHEN s.valid_from > today THEN 'not_started'
      WHEN gridex_brp_changes.chosen_ground_v1(p_company_id, p_environment, btrim(s.brp_ediel_id), statement_timestamp()) IS NULL THEN 'not_registered'
      ELSE 'ready' END);
END
$$;
REVOKE ALL ON FUNCTION public.gridex_company_brp_status_v1(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_company_brp_status_v1(uuid, text) TO service_role;

-- Hela kedjan till anmälan godtar valet. Varje ändring nedan kräver att funktionen ser ut som väntat.
DO $change$
DECLARE
  p record;
  v_body text;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('gridex_brp_changes.registered_ground_v1(uuid,text,text,text,timestamptz)', $a$  BEGIN
    SELECT x.* INTO STRICT national$a$, $b$  -- Bolagets senaste val gäller för hela Sverige. Har det upphört gäller inget äldre val i stället.
  SELECT x.* INTO national FROM gridex_brp_changes.registry_grounds x
    WHERE x.company_id = c AND x.environment = env AND x.registry_version LIKE 'company_choice:%'
      AND x.approved_at <= statement_timestamp() AND x.valid_from <= at
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = x.id)
    ORDER BY x.valid_from DESC, x.approved_at DESC LIMIT 1;
  IF national.id IS NOT NULL THEN
    IF national.valid_to <= at OR EXISTS (SELECT FROM gridex_brp_changes.registry_grounds w
        JOIN gridex_brp_changes.revocations r ON r.target_kind = 'registry' AND r.target_id = w.id
        WHERE w.company_id = c AND w.environment = env AND w.registry_version LIKE 'company_choice:%'
          AND w.valid_from <= at AND w.valid_from >= national.valid_from AND r.revoked_at >= national.approved_at)
    THEN RETURN NULL; END IF;
    RETURN gridex_brp_changes.national_ground_v1(national,grid,at);
  END IF;
  BEGIN
    SELECT x.* INTO STRICT national$b$),
    ('gridex_brp_changes.national_ground_v1(gridex_brp_changes.registry_grounds,text,timestamptz)',
      $a$     OR g.registry_snapshot IS DISTINCT FROM gridex_brp_changes.registry_snapshot_v1(NULL,g.brp_actor_id)$a$,
      $b$     -- Ett val prövas mot aktörsregistret som det ser ut nu, så en uppdaterad kontaktuppgift stoppar inte.
     OR (CASE WHEN g.registry_version LIKE 'company_choice:%'
       THEN g.brp_actor_id IS DISTINCT FROM gridex_brp_changes.registered_market_actor_v1(g.brp_ediel_id,'balance_responsible')
       ELSE g.registry_snapshot IS DISTINCT FROM gridex_brp_changes.registry_snapshot_v1(NULL,g.brp_actor_id) END)$b$),
    ('gridex_brp_changes.registered_brp_v1(uuid,text,text,text,text,timestamptz)',
      $a$WHEN count(*) FILTER (WHERE x.direction = 'both' AND$a$, $b$WHEN count(*) FILTER (WHERE x.direction = 'both' AND x.registry_version NOT LIKE 'company_choice:%' AND$b$),
    ('gridex_production_settings.read_registered_brp_v1(uuid,text,text,text,text,timestamptz)',
      $a$WHEN count(*) FILTER (WHERE x.direction = 'both' AND$a$, $b$WHEN count(*) FILTER (WHERE x.direction = 'both' AND x.registry_version NOT LIKE 'company_choice:%' AND$b$),
    ('gridex_brp_changes.match_national_source_v1(uuid,text,uuid,uuid,uuid,timestamptz,jsonb)',
      $a$  IF checked->>'brpEdielId' IS DISTINCT FROM source->>'brpEdielId' THEN
$a$, $b$  IF checked->>'brpEdielId' IS DISTINCT FROM source->>'brpEdielId' THEN
    -- En pågående leverans behåller bolagets tidigare val tills den ändras i egen ordning.
    IF period IS NOT NULL AND gridex_brp_changes.chosen_ground_v1(c,env,checked->>'brpEdielId',p_at) = (checked->>'registryGroundId')::uuid
       AND gridex_brp_changes.chosen_ground_v1(c,env,source->>'brpEdielId',p_at) IS NOT NULL THEN RETURN source; END IF;
$b$),
    ('gridex_brp_changes.supply_registry_basis_v1(uuid,text,uuid,uuid,text,text,text,timestamptz)',
      $a$  IF evidence->>'status' IS DISTINCT FROM 'authorized' OR evidence->>'brpEdielId' IS DISTINCT FROM brp THEN RETURN NULL; END IF;$a$,
      $b$  IF evidence->>'status' = 'authorized' AND evidence->>'brpEdielId' IS DISTINCT FROM brp
     AND gridex_brp_changes.chosen_ground_v1(c,env,evidence->>'brpEdielId',p_at) = (evidence->>'registryGroundId')::uuid
     AND gridex_brp_changes.chosen_ground_v1(c,env,brp,p_at) IS NOT NULL THEN
    RETURN gridex_brp_sources.registry_basis_v1(c,env,network,grid,brp,p_at,gridex_brp_changes.chosen_ground_v1(c,env,brp,p_at));
  END IF;
  IF evidence->>'status' IS DISTINCT FROM 'authorized' OR evidence->>'brpEdielId' IS DISTINCT FROM brp THEN RETURN NULL; END IF;$b$),
    ('gridex_utilts_binding.s05_sender_registered_v1(uuid,text,jsonb)',
      $a$AND x.environment=p_environment AND x.direction='both' AND x.valid_from<ends_at$a$,
      $b$AND x.environment=p_environment AND x.direction='both' AND x.registry_version NOT LIKE 'company_choice:%' AND x.valid_from<ends_at$b$),
    ('public.ediel_review_company_brp_v1(uuid,uuid,uuid,text,text,text)', $a$  IF v_row.registered_by = p_actor_user_id THEN
    RAISE EXCEPTION 'company_brp_separate_reviewer_required' USING ERRCODE = '42501';
  END IF;
$a$, ''),
    ('public.ediel_list_company_brp_v1(uuid,uuid)', $a$jsonb_build_object('registrationId', r.id,$a$, $b$jsonb_build_object('registrationId', r.id, 'basis', r.basis,$b$),
    ('public.ediel_read_company_brp_original_v1(uuid,uuid,uuid)', $a$  IF v_row.id IS NULL THEN$a$, $b$  IF v_row.id IS NULL OR v_row.source_original IS NULL THEN$b$),
    ('public.ediel_revoke_company_brp_v1(uuid,uuid,uuid,text)', $a$  IF v_reason IS NULL OR$a$, $b$  IF v_row.basis = 'company_choice' THEN RAISE EXCEPTION 'company_brp_choice_in_settings' USING ERRCODE = '22023'; END IF;
  IF v_reason IS NULL OR$b$),
    -- Ett val för hela Sverige har inget eget nätområde och ska inte räknas som en mätpunkt utan område.
    ('public.gridex_admin_agent_evidence_v1(uuid,uuid)', $a$    WHERE x.company_id=p_company_id AND x.environment=r.environment AND x.valid_from<=check_at$a$,
      $b$    WHERE x.company_id=p_company_id AND x.environment=r.environment AND x.grid_area_code IS NOT NULL AND x.valid_from<=check_at$b$),
    ('public.gridex_admin_agent_evidence_v1(uuid,uuid)', $a$  IF NOT any_area THEN$a$, $b$  IF NOT any_area AND NOT EXISTS (SELECT FROM public.ediel_brp_settings b
      WHERE b.company_id=p_company_id AND b.environment=r.environment AND b.is_default AND b.is_active
        AND gridex_brp_changes.chosen_ground_v1(p_company_id,r.environment,btrim(b.brp_ediel_id),check_at) IS NOT NULL) THEN$b$),
    ('public.gridex_admin_onboard_ediel_supplier_v1(uuid,jsonb,uuid)', $a$brp_name, brp_email, is_default, is_active, valid_from)$a$,
      $b$brp_name, brp_email, is_default, is_active, created_by, updated_by, valid_from)$b$),
    ('public.gridex_admin_onboard_ediel_supplier_v1(uuid,jsonb,uuid)', $a$nullif(btrim(v_brp->>'email'),''), true, true,$a$,
      $b$nullif(btrim(v_brp->>'email'),''), true, true, p_actor_user_id, p_actor_user_id,$b$)
  ) v(signature, old_text, new_text) LOOP
    v_body := pg_get_functiondef(p.signature::regprocedure);
    IF cardinality(string_to_array(v_body, p.old_text)) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'chosen_brp_predecessor_changed: % %', p.signature, left(p.old_text, 60) USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(v_body, p.old_text, p.new_text);
  END LOOP;
END
$change$;

-- Befintliga val förs över med den som valde och dagen då valet gjordes.
SELECT gridex_brp_changes.sync_company_choice_v1(b.company_id, b.environment)
FROM public.ediel_brp_settings b WHERE b.is_default AND b.is_active ORDER BY b.company_id, b.environment;

COMMIT;
