-- R44.3 rad 247 (R14) och 280 (R03), Sak.S07: energidelning med en begärd start som ligger
-- före anmälan eller sändningsdagen.
--
-- Källan ger varken en längsta retroaktivitet eller ett generellt förbud. Frågan ska utredas
-- för den berörda starten och ett uttryckligt besked inväntas. Datum och undertyp får inte
-- ändras. Därför läser funktionerna bara underlaget; reviewApplication avgör och utfallet
-- sparas i ediel_rule_reviews tills en person har avgjort det med hänvisning till beskedet.
--
-- Underlaget är energidelningsregistret och, när S-läget är infört (20261222100000), Z13S i
-- ediel_energy_sharing_s_requests. Den tabellen läses bara om den finns, så ordningen
-- mellan migreringarna spelar ingen roll.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE FUNCTION public.gridex_sharing_start_basis_v1(p_company_id uuid, p_case_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_basis jsonb;
  v_requests jsonb := '[]'::jsonb;
BEGIN
  SELECT jsonb_build_object('companyId', c.company_id, 'caseId', c.id, 'customerId', c.customer_id, 'caseStatus', c.status,
      'purpose', c.purpose, 'notifiedAt', c.notified_at, 'sharingStartDate', c.sharing_start_date, 'confirmedAt', c.confirmed_at,
      'createdBy', c.created_by, 'pointReference', c.metering_point_id, 'meteringPointId', p.id, 'meteringMethod', p.metering_method,
      'gridOwnerEdielId', coalesce(p.grid_owner_ediel_id, g.ediel_id),
      'environment', CASE WHEN p.is_test_data THEN 'test' ELSE 'production' END)
    INTO v_basis
    FROM public.energy_sharing_cases c
    LEFT JOIN LATERAL (
      SELECT m.* FROM public.metering_points m
       WHERE m.company_id = c.company_id AND coalesce(m.metering_point_id, m.meter_point_id) = c.metering_point_id
       ORDER BY m.archived_at NULLS FIRST, m.id LIMIT 1
    ) p ON true
    LEFT JOIN public.grid_owners g ON g.id = p.grid_owner_id
   WHERE c.company_id = p_company_id AND c.id = p_case_id;
  IF v_basis IS NULL THEN RETURN NULL; END IF;
  IF to_regclass('public.ediel_energy_sharing_s_requests') IS NOT NULL THEN
    EXECUTE $q$
      SELECT coalesce(jsonb_agg(jsonb_build_object('requestId', r.id, 'reference', r.reference, 'principal', r.principal,
        'counterpart', r.counterpart, 'requestedStart', r.requested_start, 'subtype', r.transaction_type, 'edition', r.edition,
        'measurementMethod', r.measurement_method, 'environment', r.environment, 'status', r.status, 'sentAt', r.sent_at,
        'preparedAt', r.prepared_at, 'preparedBy', r.prepared_by) ORDER BY r.prepared_at, r.id), '[]'::jsonb)
        FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = $1 AND r.case_id = $2
    $q$ INTO v_requests USING p_company_id, p_case_id;
  END IF;
  RETURN v_basis || jsonb_build_object('requests', v_requests, 'reviews', (
    SELECT coalesce(jsonb_object_agg(r.subject_key, jsonb_build_object('documentation', r.documentation, 'lockedFacts', r.locked_facts)), '{}'::jsonb)
      FROM public.ediel_rule_reviews r WHERE r.company_id = p_company_id AND r.rule_id = 'Sak.S07' AND r.subject_type = 'sharing_start'
       AND split_part(r.subject_key, ':', 1) = p_case_id::text));
END;
$$;

-- Ärenden med en start före anmälningsdagen (svensk tid), S-begäranden som hålls för Sak.S07
-- och öppna frågor att pröva om. Äldst prövad först.
CREATE FUNCTION public.gridex_sharing_start_candidates_v1(p_limit integer)
    RETURNS TABLE(company_id uuid, case_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_held uuid[] := '{}';
BEGIN
  IF to_regclass('public.ediel_energy_sharing_s_requests') IS NOT NULL THEN
    -- Hållna begäranden som ännu inte har en egen fråga.
    EXECUTE $q$ SELECT coalesce(array_agg(DISTINCT r.case_id), '{}') FROM public.ediel_energy_sharing_s_requests r
      WHERE r.hold_reason = 'retroactive_sak_s07' AND NOT EXISTS (SELECT FROM public.ediel_rule_reviews v WHERE v.company_id = r.company_id
        AND v.rule_id = 'Sak.S07' AND v.subject_type = 'sharing_start' AND v.subject_key = r.case_id::text || ':' || r.id::text) $q$ INTO v_held;
  END IF;
  RETURN QUERY
  SELECT c.company_id, c.id
    FROM public.energy_sharing_cases c
    LEFT JOIN LATERAL (
      SELECT max(r.last_reviewed_at) AS reviewed_at, count(*) AS n, count(*) FILTER (WHERE r.status IN ('watch', 'action_required', 'late')) AS open
        FROM public.ediel_rule_reviews r
       WHERE r.company_id = c.company_id AND r.rule_id = 'Sak.S07' AND r.subject_type = 'sharing_start'
         AND split_part(r.subject_key, ':', 1) = c.id::text
    ) known ON true
   WHERE known.open > 0 OR c.id = ANY (v_held)
      OR (known.n = 0 AND c.status NOT IN ('avvisad', 'avslutad')
        AND c.sharing_start_date < (c.notified_at AT TIME ZONE 'Europe/Stockholm')::date)
   ORDER BY known.reviewed_at NULLS FIRST, c.notified_at, c.id
   LIMIT least(greatest(coalesce(p_limit, 100), 1), 500);
END;
$$;

-- Finns en oavgjord fråga om just det här startdatumet för kunden? Används innan en Z13 förbereds.
CREATE FUNCTION public.gridex_sharing_start_question_open_v1(p_company_id uuid, p_customer_id uuid, p_start_date date) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT FROM public.ediel_rule_reviews r
      JOIN public.energy_sharing_cases c ON c.company_id = r.company_id AND c.id::text = split_part(r.subject_key, ':', 1)
     WHERE r.company_id = p_company_id AND r.rule_id = 'Sak.S07' AND r.subject_type = 'sharing_start'
       AND r.status IN ('watch', 'action_required', 'late') AND c.customer_id = p_customer_id
       AND left(r.locked_facts ->> 'requestedStart', 8) = to_char(p_start_date, 'YYYYMMDD'))
$$;

-- Det begärda datumet får inte ändras medan frågan är öppen, varken av ett jobb eller en åtgärd.
CREATE FUNCTION public.gridex_sharing_start_locked_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  IF NEW.sharing_start_date IS DISTINCT FROM OLD.sharing_start_date AND EXISTS (
    SELECT FROM public.ediel_rule_reviews r WHERE r.company_id = OLD.company_id AND r.rule_id = 'Sak.S07'
      AND r.subject_type = 'sharing_start' AND split_part(r.subject_key, ':', 1) = OLD.id::text
      AND r.status IN ('watch', 'action_required', 'late')) THEN
    RAISE EXCEPTION 'sharing_start_question_open' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER energy_sharing_cases_start_question_tg BEFORE UPDATE OF sharing_start_date ON public.energy_sharing_cases
  FOR EACH ROW EXECUTE FUNCTION public.gridex_sharing_start_locked_v1();

REVOKE ALL ON FUNCTION public.gridex_sharing_start_basis_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_sharing_start_candidates_v1(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_sharing_start_question_open_v1(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_sharing_start_locked_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_sharing_start_basis_v1(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_sharing_start_candidates_v1(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_sharing_start_question_open_v1(uuid, uuid, date) TO service_role;
