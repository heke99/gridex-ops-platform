-- R44.3 rad 128 (J10), 145 (D43.1), 150 (D43.6) och 298 (R21): S-läge för energidelning,
-- del 1 av 2: aktiveringsbevis, Z13S-register med beständig köpost och 21-dagarsspärr.
-- Ägarbeslut 2026-12-21: S-läget byggs nu men är verkningslöst före 2027-04-01 00:00
-- svensk tid. Datumet är P 27.A-perioden i registerregeln PRODAT-ENERGIDELNING-FORMAGA
-- (S19, Z13S–Z18S) och PRODAT-VERSION-SAND (E2SE7A från 2027-04-01).
--
-- Två oberoende spärrar gäller i varje funktion, i denna ordning:
--   1. gridex_ediel_smode_effective_v1: före 2027-04-01 00:00 Europe/Stockholm avvisas
--      varje kommando (ediel_smode_before_effective_date). Ingen rad skrivs.
--   2. Bolagets aktiveringsbevis (ediel_energy_sharing_s_activations) för utgåva P27:
--      verifierad DGI-roll, ändamål energidelning, kvartsmätning, DGI-id, beslut från
--      rättslig och processägande instans, versionerat förmågeregister
--      (EDIEL_ENERGY_SHARING_CAPABILITY.requiredActivationEvidence) och individuellt prov
--      för PRODAT och APERAK (Z13, Z14, Z15, Z18) i provad version. Saknas beviset avvisas kommandot
--      (ediel_smode_activation_evidence_missing). Datumet ensamt släpper aldrig.
--      Samma bevis läses av förmågespärren (lib/ediel/core/futureCapabilityPolicy.ts) via
--      gridex_ediel_energy_sharing_activation_v1, bara för bolagets egen rad. Utgåva P26
--      (E2SE6A, 2027-01-01–2027-03-31: lagens energidelning, PRODAT-VERSION-SAND) och P27
--      (E2SE7A från 2027-04-01) registreras var för sig; S-läget godtar bara P27.
-- Klockan läses alltid i databasen (gridex_ediel_smode_now_v1), aldrig från anroparen.
--
-- Z13S kräver ett bekräftat energidelningsärende (public.energy_sharing_cases, status
-- 'bekraftad', med kund) i samma bolag, dvs. ett separat styrkt delningsuppdrag. Z13S bär
-- ingen F209 (faltkrav P27 Z13S); elanvändaren binds via ärendets kund-id, aldrig via
-- personnummer i registret. Punkterna prövas mot ärendet när Z14S kommer (del 2).
-- Fältkontroll följer lib/ediel/energySharing/profileReview.ts: F223=S19, F217=Z04,
-- F222 D/W/M/Q/Y, F506 8716867000030, F513 E17/E18/E19, F207 = bolagets DGI-id ur
-- aktiveringsbeviset; alla andra fält (bl.a. F508, F326, F327) avvisas. S18 (VH) tas
-- aldrig emot här: historik är ett eget ändamål och ger ingen S-rätt (D43.6).
-- F302 före dagens datum (svensk tid) hålls som retroaktiv begäran för separat prövning
-- (Sak.S07) och släpps aldrig automatiskt.
-- 21-dagarsregeln (Z13-UPPREPNING-FRIST, NEMHB s. 203): en ny Z13S för samma bolag, miljö,
-- motpart (nätföretag) och kund hålls till sändningsdagen + 21 kalenderdagar (svensk tid)
-- efter varje tidigare ej godkänd begäran med samma ändamål (energidelning): skickad eller
-- avslagen Z13S, en Z13S som reserverats för utkorgen (20261222100200) och en skickad utgående
-- PRODAT Z13 som är märkt energidelning (parsed_payload.requestedCapability, t.ex. Z13V
-- i P 26.A före 1 april). Godkännande av en sådan Z13 utanför S-registret kan inte läsas
-- här; den räknas därför i 21 dagar (den striktare läsningen, ägarfrågan är öppen).
-- Z13S bär ingen F209, så nyckeln motpart + kund omfattar varje mätpunkt hos kunden.
-- Prövningen sker under ett transaktionslås per bolag, miljö, motpart och kund
-- (gridex_ediel_smode_repeat_lock_v1) när posten skapas, när en spärr släpps och vid själva
-- reservationen för utkorgen. Varje Z13S får egen könyckel; en skickad post köas aldrig om.
-- Överlämningen till Ediel-utkorgen (status sent) sker bara i 20261222100200 efter förmågespärren.
--
-- Tenant: company_id NOT NULL på varje rad, RLS + FORCE, restriktivt bolagsskydd för alla
-- kommandon, klienter har bara SELECT. Skrivning sker bara i funktionerna nedan
-- (SECURITY DEFINER, search_path tom, EXECUTE endast service_role).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Databasklocka. Egen funktion så att datumgränsen alltid prövas mot serverns tid.
CREATE FUNCTION public.gridex_ediel_smode_now_v1() RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$ SELECT pg_catalog.now() $$;

-- Ikraftträdande: 2027-04-01 00:00 svensk lokal tid (CEST, dvs. 2027-03-31 22:00 UTC).
CREATE FUNCTION public.gridex_ediel_smode_effective_v1(p_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$ SELECT p_at IS NOT NULL AND (p_at AT TIME ZONE 'Europe/Stockholm') >= TIMESTAMP '2027-04-01 00:00:00' $$;

-- PRODAT-minut (format 203) är alltid normaltid UTC+1 (prodatMarketMinuteToUtc).
-- Returnerar NULL för ogiltig eller icke-kalendarisk minut.
CREATE FUNCTION public.gridex_ediel_smode_minute_v1(p_value text) RETURNS timestamp with time zone
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
DECLARE v timestamp;
BEGIN
  IF p_value IS NULL OR p_value !~ '^[0-9]{12}$' THEN RETURN NULL; END IF;
  BEGIN
    v := pg_catalog.to_timestamp(p_value, 'YYYYMMDDHH24MI') AT TIME ZONE 'UTC';
  EXCEPTION WHEN others THEN RETURN NULL;
  END;
  IF pg_catalog.to_char(v, 'YYYYMMDDHH24MI') <> p_value THEN RETURN NULL; END IF;
  RETURN (v - INTERVAL '1 hour') AT TIME ZONE 'UTC';
END;
$$;

CREATE TABLE public.ediel_energy_sharing_s_activations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  dgi_ediel_id text NOT NULL CHECK (dgi_ediel_id ~ '^[^[:cntrl:][:space:]]{1,35}$'),
  dgi_role_verification_ref text NOT NULL CHECK (length(btrim(dgi_role_verification_ref)) BETWEEN 1 AND 500),
  legal_authority_decision_ref text NOT NULL CHECK (length(btrim(legal_authority_decision_ref)) BETWEEN 1 AND 500),
  process_authority_decision_ref text NOT NULL CHECK (length(btrim(process_authority_decision_ref)) BETWEEN 1 AND 500),
  capability_owner_register_ref text NOT NULL CHECK (length(btrim(capability_owner_register_ref)) BETWEEN 1 AND 500),
  individual_test_result_ref text NOT NULL CHECK (length(btrim(individual_test_result_ref)) BETWEEN 1 AND 500),
  role text NOT NULL CHECK (role = 'DGI'),
  purpose text NOT NULL CHECK (purpose = 'energy_sharing'),
  quarter_metering_ref text NOT NULL CHECK (length(btrim(quarter_metering_ref)) BETWEEN 1 AND 500),
  tested_families text[] NOT NULL CHECK (tested_families @> ARRAY['PRODAT', 'APERAK'] AND tested_families <@ ARRAY['PRODAT', 'APERAK']),
  -- Provade PRODAT-meddelanden: de som PRODAT-ENERGIDELNING-FORMAGA omfattar.
  tested_messages text[] NOT NULL CHECK (tested_messages @> ARRAY['Z13', 'Z14', 'Z15', 'Z18'] AND tested_messages <@ ARRAY['Z13', 'Z14', 'Z15', 'Z18']),
  edition text NOT NULL CHECK (edition IN ('P26', 'P27')),
  -- Provad UNH-kod; måste vara registrets version för giltighetsdagen (PRODAT-VERSION-SAND
  -- ur gridex_ediel_rules.param, prövas när beviset registreras och när det används).
  tested_association_code text NOT NULL CHECK (tested_association_code ~ '^[A-Z0-9]{6}$'),
  effective_from date NOT NULL CHECK (effective_from >= DATE '2027-01-01'),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid,
  revoked_at timestamptz,
  CONSTRAINT ediel_energy_sharing_s_activations_revoked CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
  -- Utgåva och giltighet: P26 från lagens dag 2027-01-01 till och med 2027-03-31, P27 från 2027-04-01.
  CONSTRAINT ediel_energy_sharing_s_activations_edition CHECK (
    (edition = 'P26' AND effective_from BETWEEN DATE '2027-01-01' AND DATE '2027-03-31')
    OR (edition = 'P27' AND effective_from >= DATE '2027-04-01')),
  CONSTRAINT ediel_energy_sharing_s_activations_company_id_key UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX ediel_energy_sharing_s_activations_current_uidx
  ON public.ediel_energy_sharing_s_activations (company_id, environment, edition) WHERE revoked_at IS NULL;

CREATE TABLE public.ediel_energy_sharing_s_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  case_id uuid NOT NULL,
  activation_id uuid NOT NULL,
  profile text NOT NULL DEFAULT 'Z13S' CHECK (profile = 'Z13S'),
  transaction_type text NOT NULL DEFAULT 'S19' CHECK (transaction_type = 'S19'),
  edition text NOT NULL DEFAULT 'P27' CHECK (edition = 'P27'),
  reference text NOT NULL CHECK (reference ~ '^[^[:cntrl:]]{1,35}$' AND reference = btrim(reference)),
  principal text NOT NULL,
  counterpart text NOT NULL,
  customer_id uuid NOT NULL,
  agreement text NOT NULL,
  requested_start text NOT NULL CHECK (requested_start ~ '^[0-9]{12}$'),
  fixed_end text CHECK (fixed_end ~ '^[0-9]{12}$' AND fixed_end > requested_start),
  frequency text NOT NULL CHECK (frequency IN ('D', 'W', 'M', 'Q', 'Y')),
  product text NOT NULL CHECK (product = '8716867000030'),
  direction text NOT NULL CHECK (direction IN ('E17', 'E18', 'E19')),
  measurement_method text NOT NULL CHECK (measurement_method = 'Z04'),
  customer_purpose text,
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'object'),
  queue_key text NOT NULL CHECK (queue_key ~ '^smode-z13s-[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('held', 'ready', 'sent', 'approved', 'denied')),
  hold_reason text CHECK (hold_reason IN ('repeat_21_days', 'retroactive_sak_s07')),
  hold_until date,
  prepared_at timestamptz NOT NULL,
  prepared_by uuid NOT NULL,
  sent_at timestamptz,
  decided_at timestamptz,
  CONSTRAINT ediel_energy_sharing_s_requests_hold CHECK ((status = 'held') = (hold_reason IS NOT NULL)
    AND (hold_until IS NOT NULL) = (hold_reason = 'repeat_21_days')),
  CONSTRAINT ediel_energy_sharing_s_requests_sent CHECK ((status IN ('sent', 'approved', 'denied')) = (sent_at IS NOT NULL)),
  CONSTRAINT ediel_energy_sharing_s_requests_decided CHECK ((status IN ('approved', 'denied')) = (decided_at IS NOT NULL)),
  CONSTRAINT ediel_energy_sharing_s_requests_company_id_key UNIQUE (company_id, id),
  CONSTRAINT ediel_energy_sharing_s_requests_reference_key UNIQUE (company_id, environment, reference),
  CONSTRAINT ediel_energy_sharing_s_requests_queue_key UNIQUE (company_id, queue_key),
  CONSTRAINT ediel_energy_sharing_s_requests_case_fkey FOREIGN KEY (company_id, case_id)
    REFERENCES public.energy_sharing_cases (company_id, id) ON DELETE RESTRICT,
  CONSTRAINT ediel_energy_sharing_s_requests_activation_fkey FOREIGN KEY (company_id, activation_id)
    REFERENCES public.ediel_energy_sharing_s_activations (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX ediel_energy_sharing_s_requests_repeat_idx
  ON public.ediel_energy_sharing_s_requests (company_id, environment, counterpart, customer_id, sent_at);
CREATE INDEX ediel_energy_sharing_s_requests_case_idx ON public.ediel_energy_sharing_s_requests (company_id, case_id);
CREATE INDEX ediel_energy_sharing_s_requests_activation_idx ON public.ediel_energy_sharing_s_requests (company_id, activation_id);

-- Beslutslogg för hela S-läget (append-only; ingen klient kan skriva).
CREATE TABLE public.ediel_energy_sharing_s_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  request_id uuid,
  relation_id uuid,
  profile text NOT NULL CHECK (profile IN ('Z13S', 'Z14S', 'Z14N', 'Z15S', 'Z18S', 'activation')),
  outcome text NOT NULL CHECK (outcome IN ('recorded', 'held', 'ready', 'sent', 'approved', 'denied', 'ended', 'monitoring', 'investigate', 'released', 'revoked', 'claimed')),
  reason text,
  source_reference text,
  ignored_fields text[] NOT NULL DEFAULT '{}',
  fields jsonb,
  actor_user_id uuid NOT NULL,
  decided_at timestamptz NOT NULL,
  CONSTRAINT ediel_energy_sharing_s_events_request_fkey FOREIGN KEY (company_id, request_id)
    REFERENCES public.ediel_energy_sharing_s_requests (company_id, id) ON DELETE RESTRICT
);
CREATE INDEX ediel_energy_sharing_s_events_company_idx ON public.ediel_energy_sharing_s_events (company_id, decided_at DESC);
CREATE INDEX ediel_energy_sharing_s_events_request_idx ON public.ediel_energy_sharing_s_events (company_id, request_id);
CREATE UNIQUE INDEX ediel_energy_sharing_s_events_source_uidx
  ON public.ediel_energy_sharing_s_events (company_id, environment, profile, source_reference) WHERE source_reference IS NOT NULL;

ALTER TABLE public.ediel_energy_sharing_s_activations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_energy_sharing_s_activations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_energy_sharing_s_activations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_energy_sharing_s_activations TO authenticated, service_role;
CREATE POLICY ediel_energy_sharing_s_activations_company_read ON public.ediel_energy_sharing_s_activations
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
CREATE POLICY ediel_energy_sharing_s_activations_permission_fence ON public.ediel_energy_sharing_s_activations
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.energy_sharing.manage'));
CREATE POLICY ediel_energy_sharing_s_activations_company_guard ON public.ediel_energy_sharing_s_activations
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));

ALTER TABLE public.ediel_energy_sharing_s_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_energy_sharing_s_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_energy_sharing_s_requests FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_energy_sharing_s_requests TO authenticated, service_role;
CREATE POLICY ediel_energy_sharing_s_requests_company_read ON public.ediel_energy_sharing_s_requests
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
CREATE POLICY ediel_energy_sharing_s_requests_permission_fence ON public.ediel_energy_sharing_s_requests
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.energy_sharing.manage'));
CREATE POLICY ediel_energy_sharing_s_requests_company_guard ON public.ediel_energy_sharing_s_requests
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));

ALTER TABLE public.ediel_energy_sharing_s_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_energy_sharing_s_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_energy_sharing_s_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_energy_sharing_s_events TO authenticated, service_role;
CREATE POLICY ediel_energy_sharing_s_events_company_read ON public.ediel_energy_sharing_s_events
  AS PERMISSIVE FOR SELECT TO authenticated USING (public.gridex_can_read_company(company_id));
CREATE POLICY ediel_energy_sharing_s_events_permission_fence ON public.ediel_energy_sharing_s_events
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission((SELECT auth.uid()), company_id, 'ediel.energy_sharing.manage'));
CREATE POLICY ediel_energy_sharing_s_events_company_guard ON public.ediel_energy_sharing_s_events
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES
  ('ediel_energy_sharing_s_activations', 'tenant', 'Aktiveringsbevis för S-läge (energidelning, DGI) per bolag och miljö; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261222100000'),
  ('ediel_energy_sharing_s_requests', 'tenant', 'Z13S-begäranden med beständig köpost per bolag; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261222100000'),
  ('ediel_energy_sharing_s_events', 'tenant', 'Beslutslogg för S-läget per bolag; company_id NOT NULL, RLS per bolag och behörighet.', NULL, 'migration:20261222100000')
ON CONFLICT (table_name) DO NOTHING;

-- Sant när koden är registrets PRODAT-version vid tidpunkten (gridex_ediel_rules.param).
CREATE FUNCTION public.gridex_ediel_smode_version_tested_v1(p_code text, p_at timestamp with time zone) RETURNS boolean
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
BEGIN
  RETURN p_code IS NOT NULL AND p_at IS NOT NULL
    AND coalesce(gridex_ediel_rules.param('PRODAT-VERSION-SAND', 'versioner', p_at) ? p_code, false);
EXCEPTION WHEN others THEN
  RETURN false;
END;
$$;

-- Gemensam behörighets- och spärrkontroll. Returnerar gällande aktiveringsbevis.
CREATE FUNCTION public.gridex_ediel_smode_require_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text)
    RETURNS public.ediel_energy_sharing_s_activations
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'ediel.energy_sharing.manage'), false) THEN
    RAISE EXCEPTION 'ediel_smode_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test', 'production') THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  IF NOT public.gridex_ediel_smode_effective_v1(v_now) THEN
    RAISE EXCEPTION 'ediel_smode_before_effective_date' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_activation FROM public.ediel_energy_sharing_s_activations a
    WHERE a.company_id = p_company_id AND a.environment = p_environment AND a.revoked_at IS NULL
      AND a.edition = 'P27' AND a.effective_from <= (v_now AT TIME ZONE 'Europe/Stockholm')::date
      AND public.gridex_ediel_smode_version_tested_v1(a.tested_association_code, v_now);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ediel_smode_activation_evidence_missing' USING ERRCODE = '55000';
  END IF;
  RETURN v_activation;
END;
$$;

-- Plattformsadministratören registrerar bolagets aktiveringsbevis per utgåva. Kan registreras
-- i förväg men gäller tidigast från sin dag och bara när varje uppgift finns.
CREATE FUNCTION public.gridex_ediel_smode_record_activation_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_evidence jsonb
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_row public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_from date;
BEGIN
  IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'ediel_smode_activation_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test', 'production')
     OR p_evidence IS NULL OR jsonb_typeof(p_evidence) <> 'object'
     OR EXISTS (SELECT FROM jsonb_object_keys(p_evidence) k WHERE k NOT IN ('dgiEdielId', 'dgiRoleVerificationRef',
       'legalAuthorityDecisionRef', 'processAuthorityDecisionRef', 'capabilityOwnerRegisterRef', 'individualTestResultRef', 'effectiveFrom',
       'role', 'purpose', 'quarterMeteringRef', 'testedFamilies', 'testedMessages', 'edition', 'testedAssociationCode'))
     OR EXISTS (SELECT FROM jsonb_each(p_evidence) e WHERE e.key NOT IN ('testedFamilies', 'testedMessages') AND jsonb_typeof(e.value) <> 'string')
     OR jsonb_typeof(p_evidence->'testedFamilies') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_evidence->'testedMessages') IS DISTINCT FROM 'array'
     OR EXISTS (SELECT FROM jsonb_array_elements(p_evidence->'testedFamilies') x WHERE jsonb_typeof(x) <> 'string')
     OR EXISTS (SELECT FROM jsonb_array_elements(p_evidence->'testedMessages') x WHERE jsonb_typeof(x) <> 'string') THEN
    RAISE EXCEPTION 'ediel_smode_activation_invalid' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_from := (p_evidence->>'effectiveFrom')::date;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'ediel_smode_activation_invalid' USING ERRCODE = '22023';
  END;
  IF v_from IS NULL OR p_evidence->>'effectiveFrom' <> v_from::text
     OR NOT public.gridex_ediel_smode_version_tested_v1(p_evidence->>'testedAssociationCode', v_from::timestamp AT TIME ZONE 'Europe/Stockholm') THEN
    RAISE EXCEPTION 'ediel_smode_activation_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.companies c WHERE c.id = p_company_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_activation_invalid' USING ERRCODE = '22023'; END IF;
  BEGIN
    INSERT INTO public.ediel_energy_sharing_s_activations (company_id, environment, dgi_ediel_id, dgi_role_verification_ref,
      legal_authority_decision_ref, process_authority_decision_ref, capability_owner_register_ref, individual_test_result_ref,
      role, purpose, quarter_metering_ref, tested_families, tested_messages, edition, tested_association_code,
      effective_from, recorded_by, recorded_at)
    VALUES (p_company_id, p_environment, p_evidence->>'dgiEdielId', p_evidence->>'dgiRoleVerificationRef',
      p_evidence->>'legalAuthorityDecisionRef', p_evidence->>'processAuthorityDecisionRef', p_evidence->>'capabilityOwnerRegisterRef',
      p_evidence->>'individualTestResultRef', p_evidence->>'role', p_evidence->>'purpose', p_evidence->>'quarterMeteringRef',
      ARRAY(SELECT jsonb_array_elements_text(p_evidence->'testedFamilies')),
      ARRAY(SELECT jsonb_array_elements_text(p_evidence->'testedMessages')), p_evidence->>'edition', p_evidence->>'testedAssociationCode',
      v_from, p_actor_user_id, v_now)
    RETURNING * INTO v_row;
  EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'ediel_smode_activation_exists' USING ERRCODE = '23505';
    WHEN not_null_violation OR check_violation THEN RAISE EXCEPTION 'ediel_smode_activation_invalid' USING ERRCODE = '22023';
  END;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, profile, outcome, reason, actor_user_id, decided_at, fields)
  VALUES (p_company_id, p_environment, 'activation', 'recorded', 'activation_evidence', p_actor_user_id, v_now, p_evidence);
  RETURN to_jsonb(v_row);
END;
$$;

CREATE FUNCTION public.gridex_ediel_smode_revoke_activation_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_edition text)
    RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_row public.ediel_energy_sharing_s_activations%ROWTYPE;
BEGIN
  IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'ediel_smode_activation_forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.ediel_energy_sharing_s_activations a SET revoked_at = v_now, revoked_by = p_actor_user_id
    WHERE a.company_id = p_company_id AND a.environment = p_environment AND a.edition = p_edition AND a.revoked_at IS NULL
    RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_activation_not_found' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, profile, outcome, reason, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, 'activation', 'revoked', 'activation_evidence', p_actor_user_id, v_now);
  RETURN to_jsonb(v_row);
END;
$$;

-- Förmågespärrens läsning: bolagets egna gällande (ej återkallade) bevis i miljön. Ingen
-- datumprövning här; spärren prövar dag, version och bolag (edielEnergySharingEvidenceOpens).
CREATE FUNCTION public.gridex_ediel_energy_sharing_activation_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text)
    RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF p_company_id IS NULL OR p_actor_user_id IS NULL
     OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'ediel.energy_sharing.manage'), false) THEN
    RAISE EXCEPTION 'ediel_smode_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test', 'production') THEN
    RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.effective_from, a.id) FROM public.ediel_energy_sharing_s_activations a
    WHERE a.company_id = p_company_id AND a.environment = p_environment AND a.revoked_at IS NULL), '[]'::jsonb);
END;
$$;

-- Lås för 21-dagarsprövningen per bolag, miljö, motpart och kund (till transaktionens slut).
-- Låsordning i alla kommandon: ärende → detta lås → köposter.
CREATE FUNCTION public.gridex_ediel_smode_repeat_lock_v1(p_company_id uuid, p_environment text, p_counterpart text, p_customer_id uuid)
    RETURNS void
    LANGUAGE sql
    SET search_path TO ''
    AS $$ SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'ediel-smode-repeat|' || p_company_id::text || '|' || p_environment || '|' || p_counterpart || '|' || p_customer_id::text, 0)) $$;

-- Första dag (svensk tid) då en ny Z13S får reserveras, eller NULL om ingen tidigare ej
-- godkänd begäran med samma ändamål spärrar. p_exclude är posten som prövas.
-- Ersätts i 20261222100200 när reservationen för utkorgen finns.
CREATE FUNCTION public.gridex_ediel_smode_repeat_until_v1(
  p_company_id uuid, p_environment text, p_counterpart text, p_customer_id uuid, p_exclude uuid
) RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT max(x.day) + 21 FROM (
    SELECT (r.sent_at AT TIME ZONE 'Europe/Stockholm')::date AS day FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.counterpart = p_counterpart
        AND r.customer_id = p_customer_id AND r.id IS DISTINCT FROM p_exclude AND r.status IN ('sent', 'denied')
    UNION ALL
    SELECT (m.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date FROM public.ediel_messages m
      WHERE m.company_id = p_company_id AND m.environment = p_environment AND m.direction = 'outbound'
        AND m.message_family = 'PRODAT' AND m.message_code = 'Z13' AND m.customer_id = p_customer_id
        AND m.receiver_ediel_id = p_counterpart AND m.message_sent_at IS NOT NULL
        AND m.parsed_payload->>'requestedCapability' = 'energy_sharing'
  ) x
$$;

-- Z13S från ett bekräftat delningsuppdrag till beständig köpost.
CREATE FUNCTION public.gridex_ediel_smode_prepare_z13s_v1(
  p_company_id uuid, p_actor_user_id uuid, p_environment text, p_case_id uuid, p_fields jsonb
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_customer uuid;
  v_status text := 'ready';
  v_hold text;
  v_until date;
  f jsonb := p_fields;
BEGIN
  v_activation := public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF f IS NULL OR jsonb_typeof(f) <> 'object' OR p_case_id IS NULL
     OR EXISTS (SELECT FROM jsonb_each(f) e WHERE jsonb_typeof(e.value) <> 'string'
       OR e.value #>> '{}' !~ '^[^[:cntrl:]]{1,35}$' OR e.value #>> '{}' <> btrim(e.value #>> '{}')) THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;
  IF f->>'223' = 'S18' THEN
    RAISE EXCEPTION 'ediel_smode_history_is_not_s' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT FROM jsonb_object_keys(f) k WHERE k NOT IN ('207', '208', '217', '222', '223', '226', '261', '302', '321', '323', '506', '513')) THEN
    RAISE EXCEPTION 'ediel_smode_field_not_allowed' USING ERRCODE = '22023';
  END IF;
  IF f->>'223' IS DISTINCT FROM 'S19' OR f->>'217' IS DISTINCT FROM 'Z04'
     OR coalesce(f->>'222', '') NOT IN ('D', 'W', 'M', 'Q', 'Y') OR f->>'506' IS DISTINCT FROM '8716867000030'
     OR coalesce(f->>'513', '') NOT IN ('E17', 'E18', 'E19') OR f->>'226' IS NULL OR f->>'208' IS NULL OR f->>'261' IS NULL
     OR (f ? '323' AND f->>'323' NOT IN ('B71', 'B72', 'B73', 'B74', 'B75', 'B76'))
     OR public.gridex_ediel_smode_minute_v1(f->>'302') IS NULL
     OR (f ? '321' AND (public.gridex_ediel_smode_minute_v1(f->>'321') IS NULL OR f->>'321' <= f->>'302')) THEN
    RAISE EXCEPTION 'ediel_smode_fields_invalid' USING ERRCODE = '22023';
  END IF;
  IF f->>'207' IS DISTINCT FROM v_activation.dgi_ediel_id OR f->>'208' = f->>'207' THEN
    RAISE EXCEPTION 'ediel_smode_parties_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT c.customer_id INTO v_customer FROM public.energy_sharing_cases c
    WHERE c.company_id = p_company_id AND c.id = p_case_id AND c.status = 'bekraftad' AND c.customer_id IS NOT NULL
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ediel_smode_case_not_confirmed' USING ERRCODE = '42501';
  END IF;
  PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, f->>'208', v_customer);

  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.reference = f->>'226' FOR UPDATE;
  IF FOUND THEN
    IF v_row.fields = f AND v_row.case_id = p_case_id THEN
      RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row));
    END IF;
    RAISE EXCEPTION 'ediel_smode_reference_conflict' USING ERRCODE = '23505';
  END IF;

  -- Retroaktiv start kräver separat prövning (Sak.S07) och släpps aldrig automatiskt.
  IF substr(f->>'302', 1, 8) < to_char(v_day, 'YYYYMMDD') THEN
    v_status := 'held'; v_hold := 'retroactive_sak_s07';
  ELSE
    -- 21-dagarsregeln; prövas på nytt vid reservationen (20261222100200).
    v_until := public.gridex_ediel_smode_repeat_until_v1(p_company_id, p_environment, f->>'208', v_customer, NULL);
    IF v_until > v_day THEN
      v_status := 'held'; v_hold := 'repeat_21_days';
    ELSE
      v_until := NULL;
    END IF;
  END IF;

  INSERT INTO public.ediel_energy_sharing_s_requests (company_id, environment, case_id, activation_id, reference, principal,
    counterpart, customer_id, agreement, requested_start, fixed_end, frequency, product, direction, measurement_method,
    customer_purpose, fields, queue_key, status, hold_reason, hold_until, prepared_at, prepared_by)
  VALUES (p_company_id, p_environment, p_case_id, v_activation.id, f->>'226', f->>'207', f->>'208', v_customer, f->>'261',
    f->>'302', f->>'321', f->>'222', f->>'506', f->>'513', f->>'217', f->>'323', f,
    'smode-z13s-' || encode(sha256(convert_to(p_company_id::text || '|' || p_environment || '|' || (f->>'226'), 'UTF8')), 'hex'),
    v_status, v_hold, v_until, v_now, p_actor_user_id)
  RETURNING * INTO v_row;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, fields, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S', v_status, v_hold, f, p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', 'created', 'request', to_jsonb(v_row));
END;
$$;

-- Släpper 21-dagarsspärrade poster vars dag har kommit, en i taget per motpart och kund och
-- efter ny prövning: en senare spärrande begäran ger en ny dag, och en redan fri post för
-- samma motpart och kund gör att posten väntar kvar. Retroaktiva poster släpps aldrig här.
CREATE FUNCTION public.gridex_ediel_smode_release_holds_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text)
    RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_candidate record;
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_until date;
  v_count integer := 0;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  FOR v_candidate IN SELECT r.id, r.counterpart, r.customer_id FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.status = 'held'
        AND r.hold_reason = 'repeat_21_days' AND r.hold_until <= v_day
      ORDER BY r.prepared_at, r.id LOOP
    PERFORM public.gridex_ediel_smode_repeat_lock_v1(p_company_id, p_environment, v_candidate.counterpart, v_candidate.customer_id);
    SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r
      WHERE r.company_id = p_company_id AND r.id = v_candidate.id AND r.status = 'held'
        AND r.hold_reason = 'repeat_21_days' AND r.hold_until <= v_day FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    CONTINUE WHEN EXISTS (SELECT FROM public.ediel_energy_sharing_s_requests o
      WHERE o.company_id = p_company_id AND o.environment = p_environment AND o.counterpart = v_row.counterpart
        AND o.customer_id = v_row.customer_id AND o.id <> v_row.id AND o.status = 'ready');
    v_until := public.gridex_ediel_smode_repeat_until_v1(p_company_id, p_environment, v_row.counterpart, v_row.customer_id, v_row.id);
    IF v_until > v_day THEN
      UPDATE public.ediel_energy_sharing_s_requests r SET hold_until = v_until WHERE r.company_id = p_company_id AND r.id = v_row.id;
      INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
      VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'held', 'repeat_21_days', p_actor_user_id, v_now);
    ELSE
      UPDATE public.ediel_energy_sharing_s_requests r SET status = 'ready', hold_reason = NULL, hold_until = NULL
        WHERE r.company_id = p_company_id AND r.id = v_row.id;
      INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
      VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'released', 'repeat_21_days', p_actor_user_id, v_now);
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.gridex_ediel_smode_now_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_effective_v1(timestamp with time zone) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_minute_v1(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_version_tested_v1(text, timestamp with time zone) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_require_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_record_activation_v1(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_revoke_activation_v1(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_energy_sharing_activation_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_repeat_lock_v1(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_repeat_until_v1(uuid, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_prepare_z13s_v1(uuid, uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_smode_release_holds_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_now_v1() TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_effective_v1(timestamp with time zone) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_minute_v1(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_record_activation_v1(uuid, uuid, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_revoke_activation_v1(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_energy_sharing_activation_v1(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_prepare_z13s_v1(uuid, uuid, text, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_smode_release_holds_v1(uuid, uuid, text) TO service_role;
