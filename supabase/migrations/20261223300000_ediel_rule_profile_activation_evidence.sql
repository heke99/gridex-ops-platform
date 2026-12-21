-- R44.3 rad 277 (G24): en regelprofilversion aktiveras bara med ett sparat
-- kontrollunderlag (källa, utgåva, regel, profil, giltighet, kontroll och kontrolltid),
-- och bytet av aktiv version är atomiskt.
--
-- Tidigare gjorde appen fyra separata skrivningar: nedgradera den aktiva versionen (felet
-- ignorerades), aktivera den nya, uppdatera profilraden och skriva loggraden. Ett fel mitt i
-- kunde lämna profilen utan aktiv version, och då läser resolve_ediel_rule_pack_fields inga
-- fält alls. Nu görs allt i en funktion, alltså i en transaktion. Underlaget sparas först, i
-- ediel_rule_activation_log.payload.evidence. Bara den angivna profilens rader rörs.
--
-- Prövningen reviewManualChange görs i appen före anropet. Databasen prövar underlagets form,
-- profil, utgåva, giltighet och tid igen med sin egen klocka.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_activate_ediel_rule_profile_version_v1(p_profile_key text, p_version text, p_evidence jsonb, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_now constant timestamptz := clock_timestamp();
  v_today constant date := (v_now AT TIME ZONE 'Europe/Stockholm')::date;
  v_profile public.ediel_rule_profiles%ROWTYPE;
  v_version public.ediel_rule_profile_versions%ROWTYPE;
  v_key text;
  v_log uuid;
BEGIN
  IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'rule_profile_activation_forbidden' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_evidence) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'rule_profile_activation_evidence_required' USING ERRCODE = '22023';
  END IF;
  FOREACH v_key IN ARRAY ARRAY['rule','profile','source','edition','validFrom','validThrough','control','recordedAt'] LOOP
    IF jsonb_typeof(p_evidence -> v_key) IS DISTINCT FROM 'string'
       OR p_evidence ->> v_key = '' OR p_evidence ->> v_key <> btrim(p_evidence ->> v_key)
       OR length(p_evidence ->> v_key) > 500 THEN
      RAISE EXCEPTION 'rule_profile_activation_evidence_required' USING ERRCODE = '22023', DETAIL = v_key;
    END IF;
  END LOOP;
  IF p_evidence ->> 'profile' IS DISTINCT FROM p_profile_key THEN
    RAISE EXCEPTION 'rule_profile_activation_evidence_profile_mismatch' USING ERRCODE = '22023';
  END IF;
  IF (p_evidence ->> 'validFrom')::date > v_today OR (p_evidence ->> 'validThrough')::date < v_today
     OR (p_evidence ->> 'recordedAt')::timestamptz > v_now THEN
    RAISE EXCEPTION 'rule_profile_activation_evidence_not_current' USING ERRCODE = '22023';
  END IF;

  -- Profilraden serialiserar samtidiga byten av samma profil.
  SELECT * INTO v_profile FROM public.ediel_rule_profiles p WHERE p.profile_key = p_profile_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'rule_profile_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_version FROM public.ediel_rule_profile_versions v
    WHERE v.profile_key = p_profile_key AND v.version = p_version FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'rule_profile_version_not_found' USING ERRCODE = 'P0002'; END IF;
  IF jsonb_typeof(v_version.rules -> 'conflicts') = 'array' AND jsonb_array_length(v_version.rules -> 'conflicts') > 0 THEN
    RAISE EXCEPTION 'rule_profile_version_conflicts' USING ERRCODE = '55000';
  END IF;
  -- Underlaget ska gälla just den importerade utgåvan när importen har sparat en.
  IF nullif(btrim(v_version.rules ->> 'sourceVersion'), '') IS NOT NULL
     AND btrim(v_version.rules ->> 'sourceVersion') IS DISTINCT FROM p_evidence ->> 'edition' THEN
    RAISE EXCEPTION 'rule_profile_activation_edition_mismatch' USING ERRCODE = '22023';
  END IF;
  -- En aktiv version används direkt, så versionen måste gälla i dag.
  IF nullif(v_version.rules ->> 'validFrom', '')::date > v_today OR nullif(v_version.rules ->> 'validTo', '')::date < v_today THEN
    RAISE EXCEPTION 'rule_profile_version_not_current' USING ERRCODE = '22023';
  END IF;
  IF v_version.status = 'active' AND v_profile.active_version = v_version.version AND v_profile.is_active THEN
    RETURN jsonb_build_object('result', 'already_active', 'version', v_version.version, 'activationLogId', NULL);
  END IF;

  INSERT INTO public.ediel_rule_activation_log (profile_key, version, action, payload, created_at, created_by)
  VALUES (p_profile_key, v_version.version, 'activate', jsonb_build_object(
      'canonicalRulesLocked', true, 'evidence', p_evidence, 'review', 'ready_for_review',
      'ruleProfileVersionId', v_version.id, 'previousVersion', v_profile.active_version),
    v_now, p_actor_user_id)
  RETURNING id INTO v_log;

  UPDATE public.ediel_rule_profile_versions SET status = 'review'
    WHERE profile_key = p_profile_key AND status = 'active' AND id <> v_version.id;
  UPDATE public.ediel_rule_profile_versions SET status = 'active', activated_at = v_now, activated_by = p_actor_user_id
    WHERE id = v_version.id;
  UPDATE public.ediel_rule_profiles
    SET active_version = v_version.version, is_active = true, updated_by = p_actor_user_id, updated_at = v_now,
        payload = jsonb_build_object('activeVersion', v_version.version, 'activatedAt', v_now, 'activatedBy', p_actor_user_id,
          'activationLogId', v_log, 'canonicalRulesLocked', true, 'rules', v_version.rules)
    WHERE id = v_profile.id;
  RETURN jsonb_build_object('result', 'activated', 'version', v_version.version, 'activationLogId', v_log,
    'previousVersion', v_profile.active_version);
END;
$$;

COMMENT ON FUNCTION public.gridex_activate_ediel_rule_profile_version_v1(text,text,jsonb,uuid) IS 'G24: stores the control evidence, then switches the active version of one Ediel rule profile in one transaction.';

REVOKE ALL ON FUNCTION public.gridex_activate_ediel_rule_profile_version_v1(text,text,jsonb,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_activate_ediel_rule_profile_version_v1(text,text,jsonb,uuid) TO service_role;

-- Samma skydd för övriga skrivvägar, till exempel en ny import med samma versionsnamn: när
-- transaktionen är klar ska profilens aktiva version fortfarande vara aktiv, och dess regler
-- får inte ha bytts under det underlag som godkände dem.
CREATE OR REPLACE FUNCTION public.gridex_guard_ediel_rule_profile_active_version_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM public.ediel_rule_profile_versions v
       WHERE v.id = OLD.id AND v.status = 'active' AND v.version = OLD.version AND v.rules IS DISTINCT FROM OLD.rules) THEN
    RAISE EXCEPTION 'rule_profile_active_version_immutable' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ediel_rule_profiles p
       WHERE p.profile_key = OLD.profile_key AND p.is_active AND p.active_version = OLD.version
         AND NOT EXISTS (SELECT 1 FROM public.ediel_rule_profile_versions v
           WHERE v.profile_key = p.profile_key AND v.version = p.active_version AND v.status = 'active')) THEN
    RAISE EXCEPTION 'rule_profile_active_version_missing' USING ERRCODE = '55000';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.gridex_guard_ediel_rule_profile_active_version_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gridex_ediel_rule_profile_active_version_guard ON public.ediel_rule_profile_versions;
CREATE CONSTRAINT TRIGGER gridex_ediel_rule_profile_active_version_guard
  AFTER UPDATE OR DELETE ON public.ediel_rule_profile_versions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.status = 'active')
  EXECUTE FUNCTION public.gridex_guard_ediel_rule_profile_active_version_v1();
