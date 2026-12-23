-- R19, F12. Skyddet följer personen när kundkort slås ihop, och registret skiljer på tre skyddstyper.
--
-- Bakgrund: radreglerna räknar sammanslagna kort som en person sedan 20261223570000. Frågan om åtkomst, registrets
-- kommandon, spärren på anläggningar och loggen för lämnade uppgifter jämförde fortfarande bara det kort där
-- skyddet registrerades. Ett kort som slogs ihop med ett skyddat kort svarade därför att det var oskyddat.
--
-- 1. Personens alla kort inom ett bolag, i båda riktningarna och i kedja.
-- 2. Skyddstyp: skyddad folkbokföring, sekretessmarkering eller fingerade uppgifter. Läsning begränsas för
--    alla tre, och åtkomstfrågan loggas i registrets historik. Personal-API:t ställer inte den frågan: det nekar alltid, och
--    nekandet loggas i integration_api_requests, inte i registret. Bara skyddad folkbokföring ersätter det ordinarie id:t med nätföretagets kund-id och spärrar
--    anläggningen för sändningar med det ordinarie id:t. De två andra följer de vanliga rutinerna mot marknaden.
-- 3. Åtkomstfrågan, registrets kommandon och loggen följer personen.
-- 4. Sammanslagningen kräver behörighet när någon part är skyddad och skriver inga personuppgifter i historiken.
-- 5. Personer som redan är sammanslagna får samma spärr på sina anläggningar.
--
-- Appens tidigare version fungerar mot den här databasen. Appens nya version kräver migreringen.
-- Kontraktet för revisionsloggen (audit19) hashlåser sammanslagningen och nekar redan sedan 20261223500000, eftersom
-- de nya loggskrivarna inte är registrerade där. Kvalificeringen är en egen senare migrering och omfattar även den här.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1 ------------------------------------------------------------------------------------------
CREATE FUNCTION gridex_protected_customers.person_cards_v1(p_company_id uuid, p_customer_id uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH RECURSIVE card(id, into_id) AS (
    SELECT c.id, c.merged_into_customer_id FROM public.customers c WHERE c.id = p_customer_id AND c.company_id = p_company_id
    UNION
    SELECT n.id, n.into_id FROM card k CROSS JOIN LATERAL (
      SELECT m.id, m.merged_into_customer_id AS into_id FROM public.customers m WHERE m.id = k.into_id AND m.company_id = p_company_id
      UNION ALL
      SELECT m.id, m.merged_into_customer_id FROM public.customers m WHERE m.merged_into_customer_id = k.id AND m.company_id = p_company_id) n
  )
  SELECT card.id FROM card
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.person_cards_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Samma bolagsgräns för listan över alla skyddade personer. Länken på ett kort kontrolleras inte av databasen, så målkortet
-- måste läsas i samma bolag. Annars hamnar ett annat bolags kort i listan och döljs för det bolaget.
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
      SELECT i.company_id, i.id FROM public.customers m JOIN public.customers i ON i.id = m.merged_into_customer_id AND i.company_id = m.company_id
        WHERE m.id = p.customer_id AND m.company_id = p.company_id) c
  )
  SELECT person.company_id, person.customer_id FROM person
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.person_v1(boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Bolagets skyddade kunder, med alla kort som hör till dem. Utan bolag: alla, för plattformens egna listor.
CREATE FUNCTION public.gridex_protected_customer_ids_v1(p_company_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(DISTINCT p.customer_id), '[]'::jsonb) FROM gridex_protected_customers.person_v1(false) p
  WHERE p_company_id IS NULL OR p.company_id = p_company_id
$$;
REVOKE ALL ON FUNCTION public.gridex_protected_customer_ids_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_protected_customer_ids_v1(uuid) TO service_role;

-- 2 ------------------------------------------------------------------------------------------
-- Alla befintliga rader gäller skyddad folkbokföring; det var det enda registret tog emot.
ALTER TABLE public.customer_protected_identities
  ADD COLUMN protection_class text NOT NULL DEFAULT 'population_registration',
  ADD CONSTRAINT customer_protected_identities_class_check CHECK (
    protection_class IN ('population_registration', 'secrecy_marking', 'fictitious_identity')
    AND (grid_owner_id IS NULL OR protection_class = 'population_registration'));
-- En rad per typ, så att den nya typen kan registreras innan den gamla avslutas och skyddet aldrig saknas däremellan.
DROP INDEX public.customer_protected_identities_protection_uidx;
CREATE UNIQUE INDEX customer_protected_identities_protection_uidx ON public.customer_protected_identities (company_id, customer_id, protection_class)
  WHERE revoked_at IS NULL AND grid_owner_id IS NULL;

UPDATE public.permissions SET name = 'Hantera skyddade kunder',
  description = 'Registrera och följa kunder med skyddad folkbokföring, sekretessmarkering eller fingerade uppgifter och läsa nätföretagets kund-id. Ges till ett fåtal namngivna personer.'
WHERE key = 'customers.protected_identity.manage';

-- Spärrar personens anläggningar och minns vilka spärrar registret själv har satt.
CREATE FUNCTION gridex_protected_customers.flag_sites_v1(p_company_id uuid, p_customer_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_cards uuid[] := ARRAY(SELECT gridex_protected_customers.person_cards_v1(p_company_id, p_customer_id)); v_id uuid; v_sites uuid[];
BEGIN
  SELECT p.id INTO v_id FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.customer_id = ANY (v_cards)
    AND p.revoked_at IS NULL AND p.grid_owner_id IS NULL AND p.protection_class = 'population_registration' ORDER BY p.registered_at DESC, p.id LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  v_sites := ARRAY(SELECT s.id FROM public.customer_sites s WHERE s.company_id = p_company_id AND s.customer_id = ANY (v_cards) AND s.protected_identity IS NOT TRUE);
  IF v_sites = '{}' THEN RETURN; END IF;
  UPDATE public.customer_protected_identities p SET marked_site_ids = p.marked_site_ids || v_sites WHERE p.id = v_id;
  UPDATE public.customer_sites s SET protected_identity = true, updated_at = now() WHERE s.company_id = p_company_id AND s.id = ANY (v_sites);
END $$;
REVOKE ALL ON FUNCTION gridex_protected_customers.flag_sites_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.customer_protected_identity_site_flag_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  IF NEW.protected_identity IS TRUE THEN RETURN NEW; END IF;
  SELECT p.id INTO v_id FROM public.customer_protected_identities p WHERE p.company_id = NEW.company_id AND p.revoked_at IS NULL
    AND p.grid_owner_id IS NULL AND p.protection_class = 'population_registration'
    AND p.customer_id IN (SELECT gridex_protected_customers.person_cards_v1(NEW.company_id, NEW.customer_id)) ORDER BY p.registered_at DESC, p.id LIMIT 1;
  IF v_id IS NOT NULL THEN
    UPDATE public.customer_protected_identities p SET marked_site_ids = array_append(p.marked_site_ids, NEW.id)
      WHERE p.id = v_id AND NOT NEW.id = ANY (p.marked_site_ids);
    NEW.protected_identity := true;
  END IF;
  RETURN NEW;
END $$;

-- 3 ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gridex_protected_customer_access_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_subject text DEFAULT 'card') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_allowed boolean;
BEGIN
  IF p_subject IS NULL OR p_subject NOT IN ('card', 'case', 'invoice', 'document', 'power_of_attorney', 'intake', 'merge') THEN
    RAISE EXCEPTION 'protected_identity_subject_unknown' USING ERRCODE = '22023';
  END IF;
  SELECT p.id INTO v_id FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.revoked_at IS NULL
    AND p.customer_id IN (SELECT gridex_protected_customers.person_cards_v1(p_company_id, p_customer_id))
    ORDER BY (p.grid_owner_id IS NULL) DESC, (p.customer_id = p_customer_id) DESC, p.id LIMIT 1;
  IF v_id IS NULL THEN RETURN 'none'; END IF;
  v_allowed := public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.protected_identity.manage') IS TRUE;
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_id, p_subject || CASE WHEN v_allowed THEN '_viewed' ELSE '_denied' END);
  RETURN CASE WHEN v_allowed THEN 'allowed' ELSE 'denied' END;
END $$;

CREATE OR REPLACE FUNCTION gridex_protected_customers.log_handover_v1(p_company_id uuid, p_actor uuid, p_customers uuid[], p_channel text, p_reference uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action, metadata)
  SELECT p_company_id, p_actor, CASE WHEN p_actor IS NULL THEN 'system' ELSE 'user' END, CASE WHEN p_actor IS NULL THEN 'gridex_billing_partner_transfer' END,
    'customer_protected_identity', p.id::text, 'protected_identity.sent_to_billing_partner',
    jsonb_build_object('rule', 'R19', 'channel', p_channel, 'reference', p_reference)
  FROM public.customer_protected_identities p
  WHERE p.company_id = p_company_id AND p.revoked_at IS NULL AND p.grid_owner_id IS NULL
    AND p.customer_id IN (SELECT card FROM unnest(p_customers) sent CROSS JOIN LATERAL gridex_protected_customers.person_cards_v1(p_company_id, sent) card)
$$;

DROP FUNCTION public.gridex_register_protected_identity_v1(uuid, uuid, uuid, text, date);
CREATE FUNCTION public.gridex_register_protected_identity_v1(
  p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_evidence_reference text, p_evidence_date date,
  p_protection_class text DEFAULT 'population_registration'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM public.gridex_protected_identity_require_v1(p_company_id, p_actor_user_id);
  IF p_protection_class IS NULL OR p_protection_class NOT IN ('population_registration', 'secrecy_marking', 'fictitious_identity') THEN
    RAISE EXCEPTION 'protected_identity_class_required' USING ERRCODE = '22023';
  END IF;
  IF p_evidence_reference IS NULL OR p_evidence_reference <> btrim(p_evidence_reference)
    OR length(p_evidence_reference) NOT BETWEEN 1 AND 200 OR p_evidence_reference ~ '[[:cntrl:]]'
    OR p_evidence_date IS NULL OR p_evidence_date > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'protected_identity_evidence_required' USING ERRCODE = '22023';
  END IF;
  -- Personens alla kort låses i samma ordning som i sammanslagningen.
  PERFORM 1 FROM public.customers c WHERE c.company_id = p_company_id
    AND c.id IN (SELECT gridex_protected_customers.person_cards_v1(p_company_id, p_customer_id)) ORDER BY c.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'protected_identity_customer_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT p.id INTO v_id FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.revoked_at IS NULL
    AND p.grid_owner_id IS NULL AND p.protection_class = p_protection_class
    AND p.customer_id IN (SELECT gridex_protected_customers.person_cards_v1(p_company_id, p_customer_id)) ORDER BY p.id LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('id', v_id, 'replayed', true); END IF;
  INSERT INTO public.customer_protected_identities (company_id, customer_id, protection_class, evidence_reference, evidence_date, registered_by)
    VALUES (p_company_id, p_customer_id, p_protection_class, p_evidence_reference, p_evidence_date, p_actor_user_id) RETURNING id INTO v_id;
  PERFORM gridex_protected_customers.flag_sites_v1(p_company_id, p_customer_id);
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_id, 'registered');
  RETURN jsonb_build_object('id', v_id, 'replayed', false);
END $$;
REVOKE ALL ON FUNCTION public.gridex_register_protected_identity_v1(uuid, uuid, uuid, text, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_register_protected_identity_v1(uuid, uuid, uuid, text, date, text) TO service_role;

-- Kopplingen sparas på det kort som har mätpunkten i dag; skyddet får stå på ett annat av personens kort.
CREATE OR REPLACE FUNCTION public.gridex_bind_protected_identity_v1(
  p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_metering_point_id uuid, p_grid_customer_id text, p_evidence_reference text, p_evidence_date date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid; v_card uuid; v_cards uuid[]; v_row public.customer_protected_identities%rowtype; v_id uuid;
BEGIN
  PERFORM public.gridex_protected_identity_require_v1(p_company_id, p_actor_user_id);
  IF p_evidence_reference IS NULL OR p_evidence_reference <> btrim(p_evidence_reference)
    OR length(p_evidence_reference) NOT BETWEEN 1 AND 200 OR p_evidence_reference ~ '[[:cntrl:]]'
    OR p_evidence_date IS NULL OR p_evidence_date > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'protected_identity_evidence_required' USING ERRCODE = '22023';
  END IF;
  -- PRODAT fält 227: an..35. Värdet skrivs aldrig i felet.
  IF p_grid_customer_id IS NULL OR p_grid_customer_id <> btrim(p_grid_customer_id)
    OR length(p_grid_customer_id) NOT BETWEEN 1 AND 35 OR p_grid_customer_id ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'protected_identity_grid_id_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.customers c WHERE c.company_id = p_company_id
    AND c.id IN (SELECT gridex_protected_customers.person_cards_v1(p_company_id, p_customer_id)) ORDER BY c.id FOR UPDATE;
  v_cards := ARRAY(SELECT gridex_protected_customers.person_cards_v1(p_company_id, p_customer_id));
  -- Kundens eget nummer är just det som nätföretagets kund-id ersätter, oavsett vilket av korten det står på.
  IF EXISTS (SELECT 1 FROM public.customers c WHERE c.id = ANY (v_cards) AND c.company_id = p_company_id
      AND right(regexp_replace(p_grid_customer_id, '[^0-9]', '', 'g'), 10)
        = right(regexp_replace(coalesce(nullif(c.personal_number, ''), c.org_number, ''), '[^0-9]', '', 'g'), 10)
      AND length(regexp_replace(p_grid_customer_id, '[^0-9]', '', 'g')) >= 10) THEN
    RAISE EXCEPTION 'protected_identity_ordinary_number' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.customer_id = ANY (v_cards)
      AND p.revoked_at IS NULL AND p.grid_owner_id IS NULL AND p.protection_class = 'population_registration') THEN
    RAISE EXCEPTION 'protected_identity_registration_required' USING ERRCODE = 'P0002';
  END IF;
  SELECT g.id, m.customer_id INTO v_owner, v_card FROM public.metering_points m JOIN public.grid_owners g ON g.id = m.grid_owner_id AND g.company_id = m.company_id
    WHERE m.id = p_metering_point_id AND m.company_id = p_company_id AND m.customer_id = ANY (v_cards) FOR SHARE OF m;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'protected_identity_point_required' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_row FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.customer_id = ANY (v_cards)
    AND p.grid_owner_id = v_owner AND p.metering_point_id = p_metering_point_id AND p.revoked_at IS NULL LIMIT 1;
  IF v_row.id IS NOT NULL THEN
    IF (v_row.grid_owner_customer_id, v_row.evidence_reference, v_row.evidence_date) IS NOT DISTINCT FROM (p_grid_customer_id, p_evidence_reference, p_evidence_date)
    THEN RETURN jsonb_build_object('id', v_row.id, 'replayed', true); END IF;
    RAISE EXCEPTION 'protected_identity_binding_exists' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.customer_protected_identities
    (company_id, customer_id, grid_owner_id, metering_point_id, grid_owner_customer_id, evidence_reference, evidence_date, registered_by)
    VALUES (p_company_id, v_card, v_owner, p_metering_point_id, p_grid_customer_id, p_evidence_reference, p_evidence_date, p_actor_user_id)
    RETURNING id INTO v_id;
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_id, 'bound');
  RETURN jsonb_build_object('id', v_id, 'replayed', false);
END $$;

-- Kopplingar och spärrar upphör först när personen inte längre har skyddad folkbokföring på något kort.
CREATE OR REPLACE FUNCTION public.gridex_revoke_protected_identity_v1(p_company_id uuid, p_actor_user_id uuid, p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row public.customer_protected_identities%rowtype; v_cards uuid[]; v_each uuid; v_other uuid;
BEGIN
  PERFORM public.gridex_protected_identity_require_v1(p_company_id, p_actor_user_id);
  IF p_reason IS NULL OR p_reason <> btrim(p_reason) OR length(p_reason) NOT BETWEEN 1 AND 200 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'protected_identity_reason_required' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.customers c WHERE c.company_id = p_company_id AND c.id IN (SELECT card FROM public.customer_protected_identities p
    CROSS JOIN LATERAL gridex_protected_customers.person_cards_v1(p.company_id, p.customer_id) card WHERE p.id = p_id AND p.company_id = p_company_id) ORDER BY c.id FOR UPDATE;
  SELECT * INTO v_row FROM public.customer_protected_identities p WHERE p.id = p_id AND p.company_id = p_company_id AND p.revoked_at IS NULL;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'protected_identity_not_found' USING ERRCODE = 'P0002'; END IF;
  v_cards := ARRAY(SELECT gridex_protected_customers.person_cards_v1(p_company_id, v_row.customer_id));
  UPDATE public.customer_protected_identities p SET revoked_at = now(), revoked_by = p_actor_user_id, revoke_reason = p_reason WHERE p.id = v_row.id;
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_row.id, 'revoked');
  IF v_row.grid_owner_id IS NOT NULL OR v_row.protection_class <> 'population_registration' THEN RETURN jsonb_build_object('id', p_id); END IF;

  SELECT p.id INTO v_other FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.customer_id = ANY (v_cards)
    AND p.revoked_at IS NULL AND p.grid_owner_id IS NULL AND p.protection_class = 'population_registration' ORDER BY p.registered_at DESC, p.id LIMIT 1;
  IF v_other IS NOT NULL THEN
    UPDATE public.customer_protected_identities p SET marked_site_ids = p.marked_site_ids || v_row.marked_site_ids WHERE p.id = v_other;
    RETURN jsonb_build_object('id', p_id);
  END IF;
  FOR v_each IN UPDATE public.customer_protected_identities p SET revoked_at = now(), revoked_by = p_actor_user_id, revoke_reason = p_reason
    WHERE p.company_id = p_company_id AND p.customer_id = ANY (v_cards) AND p.revoked_at IS NULL AND p.grid_owner_id IS NOT NULL RETURNING p.id LOOP
    PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_each, 'revoked');
  END LOOP;
  UPDATE public.customer_sites s SET protected_identity = false, updated_at = now()
    WHERE s.company_id = p_company_id AND s.customer_id = ANY (v_cards) AND s.id = ANY (v_row.marked_site_ids);
  RETURN jsonb_build_object('id', p_id);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_read_protected_identities_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.gridex_protected_identity_require_v1(p_company_id, p_actor_user_id);
  SELECT coalesce(jsonb_agg(x.item ORDER BY x.active DESC, x.registered_at DESC, x.id), '[]') INTO v_result FROM (
    SELECT p.id, p.revoked_at IS NULL active, p.registered_at, jsonb_build_object(
      'id', p.id, 'customerId', p.customer_id, 'customerNumber', c.customer_number, 'protectionClass', p.protection_class,
      'evidenceReference', p.evidence_reference, 'evidenceDate', p.evidence_date, 'registeredAt', p.registered_at,
      'registeredBy', p.registered_by, 'revokedAt', p.revoked_at, 'revokeReason', p.revoke_reason,
      -- Nätföretagets kund-id används bara vid skyddad folkbokföring.
      'points', CASE WHEN p.revoked_at IS NOT NULL OR p.protection_class <> 'population_registration' THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'meteringPointId', m.id, 'objectId', coalesce(nullif(m.ediel_metering_point_id, ''), nullif(m.meter_point_id, ''), m.metering_point_id),
          'gridOwnerId', g.id, 'gridOwner', g.name, 'gridEdielId', g.ediel_id,
          'binding', (SELECT jsonb_build_object('id', b.id, 'evidenceReference', b.evidence_reference, 'evidenceDate', b.evidence_date, 'registeredAt', b.registered_at)
            FROM public.customer_protected_identities b WHERE b.company_id = p.company_id AND b.customer_id = ANY (person.cards)
              AND b.revoked_at IS NULL AND b.metering_point_id = m.id AND b.grid_owner_id = g.id ORDER BY b.registered_at DESC, b.id LIMIT 1)) ORDER BY m.id), '[]')
        FROM public.metering_points m LEFT JOIN public.grid_owners g ON g.id = m.grid_owner_id AND g.company_id = m.company_id
        WHERE m.company_id = p.company_id AND m.customer_id = ANY (person.cards)) END,
      'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('action', a.action, 'at', a.created_at, 'by', a.actor_user_id) ORDER BY a.created_at, a.id), '[]')
        FROM public.audit_logs a WHERE a.company_id = p.company_id AND a.entity_type = 'customer_protected_identity'
          AND a.action <> 'protected_identity.list_viewed' AND a.entity_id IN (SELECT h.id::text FROM public.customer_protected_identities h
            WHERE h.company_id = p.company_id AND (h.id = p.id OR (h.customer_id = ANY (person.cards) AND h.grid_owner_id IS NOT NULL
              AND p.protection_class = 'population_registration' AND h.registered_at >= p.registered_at AND (p.revoked_at IS NULL OR h.registered_at <= p.revoked_at)))))
    ) item
    FROM public.customer_protected_identities p JOIN public.customers c ON c.id = p.customer_id AND c.company_id = p.company_id
    CROSS JOIN LATERAL (SELECT ARRAY(SELECT gridex_protected_customers.person_cards_v1(p.company_id, p.customer_id)) cards) person
    WHERE p.company_id = p_company_id AND p.grid_owner_id IS NULL AND (p_customer_id IS NULL OR p_customer_id = ANY (person.cards))
  ) x;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
    VALUES (p_company_id, p_actor_user_id, 'customer_protected_identity', p_company_id::text, 'protected_identity.list_viewed',
      jsonb_build_object('rule', 'R19', 'rows', jsonb_array_length(v_result)));
  RETURN v_result;
END $$;

-- Ett gammalt kort kan anonymiseras medan personen är kund på ett annat. Raderna tas bort med personens sista kort.
CREATE OR REPLACE FUNCTION public.customer_protected_identity_erase_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_cards uuid[] := ARRAY(SELECT gridex_protected_customers.person_cards_v1(NEW.company_id, NEW.id));
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.company_id = NEW.company_id AND c.id = ANY (v_cards) AND c.anonymized_at IS NULL) THEN
    DELETE FROM public.customer_protected_identities p WHERE p.company_id = NEW.company_id AND p.customer_id = ANY (v_cards);
  END IF;
  RETURN NULL;
END $$;

-- 4 ------------------------------------------------------------------------------------------
-- Utgår från den gällande funktionen (20261123221000). En annan kropp i databasen stoppar migreringen.
DO $merge$
DECLARE merger regprocedure := to_regprocedure('public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)');
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_catalog.pg_proc WHERE oid = merger)
      IS DISTINCT FROM 'bf466fd9c2bee22864a5e8af62e58b0634f9c41df8700a0ebd7fd98ba9e3acd6' THEN
    RAISE EXCEPTION 'protected_customer_merge_exact_preimage_required' USING ERRCODE = '55000';
  END IF;
END $merge$;

CREATE OR REPLACE FUNCTION public.gridex_merge_customers_v1(p_company_id uuid, p_primary_customer_id uuid, p_source_customer_ids uuid[], p_actor_user_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
    AS $_$
declare
  -- Customer-scoped tables whose rows follow the surviving customer. Tables
  -- without customer_id/company_id in this database are skipped.
  v_tables constant text[] := array[
    'customer_sites', 'metering_points', 'customer_contacts', 'customer_addresses',
    'customer_contracts', 'customer_contract_events', 'powers_of_attorney',
    'power_of_attorney_scopes', 'authorization_scopes', 'customer_authorization_documents',
    'customer_cases', 'customer_case_events', 'customer_info_requests',
    'customer_info_request_events', 'customer_internal_notes', 'customer_operation_tasks',
    'customer_lifecycle_decisions', 'customer_lifecycle_events',
    'customer_duplicate_resolution_events', 'customer_readiness_snapshots',
    'document_ai_extractions', 'supplier_switch_requests', 'supplier_switch_events',
    'grid_owner_data_requests', 'grid_owner_information_requests', 'outbound_requests', 'outbound_dispatch_events',
    'billing_underlays', 'billing_export_run_items', 'partner_exports',
    'tenant_email_outbox', 'ediel_messages', 'customer_import_rows',
    'customer_case_attachments', 'customer_portal_accounts',
    'customer_portal_identities', 'tenant_portal_customer_links',
    'customer_profiles', 'customer_portal_claims', 'customer_portal_events',
    'customer_portal_requests', 'customer_portal_completions',
    'customer_portal_api_access_logs', 'customer_portal_write_idempotency',
    'customer_events'
  ];
  v_primary public.customers%rowtype;
  v_source public.customers%rowtype;
  v_source_id uuid;
  v_table text;
  v_has_updated_by boolean;
  v_rows integer;
  v_moved jsonb;
  v_snapshot jsonb;
  v_results jsonb := '[]'::jsonb;
  v_protected boolean;
begin
  if auth.role() <> 'service_role' then
    raise exception using errcode = '42501', message = 'customer_merge_service_role_required';
  end if;
  if p_company_id is null or p_primary_customer_id is null or p_actor_user_id is null
     or coalesce(cardinality(p_source_customer_ids), 0) = 0
     or p_primary_customer_id = any (p_source_customer_ids)
     or nullif(btrim(p_reason), '') is null then
    raise exception using errcode = '22023', message = 'customer_merge_payload_invalid';
  end if;

  -- Lock every customer in a stable order to avoid deadlocks between merges.
  perform 1 from public.customers
  where company_id = p_company_id
    and (id = p_primary_customer_id or id = any (p_source_customer_ids))
  order by id
  for update;

  select * into v_primary from public.customers
  where id = p_primary_customer_id and company_id = p_company_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'customer_merge_primary_not_found_for_tenant';
  end if;
  if v_primary.merged_into_customer_id is not null or v_primary.status = 'archived' then
    raise exception using errcode = '23514', message = 'customer_merge_primary_not_mergeable';
  end if;

  -- R19: ett skyddat kort slås bara ihop av den som får hantera skyddade kunder, oavsett vilket av korten som är
  -- skyddat och även när skyddet står på ett kort som redan har slagits ihop. Prövas innan något flyttas.
  v_protected := exists (
    select 1 from unnest(p_source_customer_ids || p_primary_customer_id) as part(id)
    cross join lateral gridex_protected_customers.person_cards_v1(p_company_id, part.id) as card(id)
    join public.customer_protected_identities p on p.company_id = p_company_id and p.customer_id = card.id and p.revoked_at is null);
  if v_protected and public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.protected_identity.manage') is not true then
    raise exception using errcode = '42501', message = 'protected_customer_handler_required';
  end if;

  -- Lock binding rows after the customer graph, in a consistent table/key order.
  perform 1 from public.customer_portal_accounts where company_id = p_company_id
    and (customer_id = p_primary_customer_id or customer_id = any(p_source_customer_ids)) order by id for update;
  perform 1 from public.customer_portal_identities where company_id = p_company_id
    and (customer_id = p_primary_customer_id or customer_id = any(p_source_customer_ids)) order by id for update;
  perform 1 from public.tenant_portal_customer_links where company_id = p_company_id
    and (customer_id = p_primary_customer_id or customer_id = any(p_source_customer_ids)) order by id for update;

  -- The public portal/auth IDs belong to one external subject; native account
  -- user_id has a different namespace and is deliberately not compared with it.
  if exists(select 1 from public.customer_portal_identities where company_id = p_company_id
    and (customer_id = p_primary_customer_id or customer_id = any(p_source_customer_ids))
    and status = 'active' and auth_user_id is not null and customer_portal_user_id is not null
    and auth_user_id <> customer_portal_user_id) then
    raise exception using errcode = '23514', message = 'customer_merge_ambiguous_portal_subject';
  end if;
  -- Header-based identity resolution cannot choose between different providers
  -- presenting the same raw external subject. Never collapse those providers.
  if exists(select 1 from public.customer_portal_identities where company_id = p_company_id
    and (customer_id = p_primary_customer_id or customer_id = any(p_source_customer_ids))
    and status = 'active' and coalesce(customer_portal_user_id, auth_user_id) is not null
    group by coalesce(customer_portal_user_id, auth_user_id) having count(*) > 1) then
    raise exception using errcode = '23514', message = 'customer_merge_ambiguous_portal_subject';
  end if;
  if exists(select 1 from public.customer_portal_identities where company_id = p_company_id
    and (customer_id = p_primary_customer_id or customer_id = any(p_source_customer_ids))
    and status = 'active' and nullif(btrim(external_account_id), '') is not null
    group by external_account_id having count(*) > 1)
    or exists(select 1 from public.customer_portal_accounts where company_id = p_company_id
      and (customer_id = p_primary_customer_id or customer_id = any(p_source_customer_ids))
      and is_active and (nullif(lower(btrim(status)), '') is null or lower(btrim(status)) in ('active','confirmed','enabled'))
      and nullif(btrim(external_account_id), '') is not null
      group by external_account_id having count(*) > 1)
    or exists(select 1 from public.tenant_portal_customer_links where company_id = p_company_id
      and (customer_id = p_primary_customer_id or customer_id = any(p_source_customer_ids))
      and status = 'active' and external_customer_id is not null
      group by external_customer_id having count(*) > 1) then
    raise exception using errcode = '23514', message = 'customer_merge_ambiguous_portal_subject';
  end if;

  set constraints customer_case_attachments_case_owner_fk, customer_case_events_case_owner_fk, customer_contracts_company_customer_customer_site_rel_fkey, customer_contracts_company_customer_site_rel_fkey, customer_info_requests_company_customer_site_rel_fkey, grid_owner_data_requests_company_customer_site_rel_fkey, grid_owner_information_requests_company_customer_site_rel_fkey, metering_points_company_customer_site_rel_fkey, outbound_requests_company_customer_customer_site_rel_fkey, outbound_requests_company_customer_site_rel_fkey, powers_of_attorney_company_customer_customer_site_rel_fkey, powers_of_attorney_company_customer_site_rel_fkey, supplier_switch_requests_company_customer_customer_site_rel_fke, supplier_switch_requests_company_customer_site_rel_fkey deferred;

  foreach v_source_id in array (select array_agg(distinct s) from unnest(p_source_customer_ids) s) loop
    select * into v_source from public.customers
    where id = v_source_id and company_id = p_company_id;
    if not found then
      -- Also the answer for another tenant's customer: never reveal or touch it.
      raise exception using errcode = 'P0002', message = 'customer_merge_source_not_found_for_tenant', detail = v_source_id::text;
    end if;
    if v_source.merged_into_customer_id is not null then
      raise exception using errcode = '23514', message = 'customer_merge_source_already_merged', detail = v_source_id::text;
    end if;

    v_moved := '{}'::jsonb;
    -- Both customer rows are already locked. Transfer only a primary document
    -- whose legal anchor belongs to the exact source before POA ownership moves.
    if exists (
      select 1 from public.customer_documents d
      join public.powers_of_attorney poa on poa.id = d.power_of_attorney_id
        and poa.company_id = d.company_id and poa.customer_id = d.customer_id
      where d.company_id = p_company_id and d.customer_id = v_source_id
    ) then
      perform public.ediel_require_portal_retention_access_v1(p_company_id, v_source_id);
      perform public.ediel_require_portal_retention_access_v1(p_company_id, p_primary_customer_id);
      update public.customer_documents d
      set customer_id = p_primary_customer_id
      from public.powers_of_attorney poa
      where d.company_id = p_company_id and d.customer_id = v_source_id
        and poa.id = d.power_of_attorney_id
        and poa.company_id = d.company_id and poa.customer_id = d.customer_id;
      get diagnostics v_rows = row_count;
      v_moved := jsonb_build_object('customer_documents', v_rows);
    end if;
    foreach v_table in array v_tables loop
      if to_regclass('public.' || v_table) is null
         or not exists (select 1 from pg_attribute where attrelid = to_regclass('public.' || v_table)
                        and attname = 'customer_id' and not attisdropped)
         or not exists (select 1 from pg_attribute where attrelid = to_regclass('public.' || v_table)
                        and attname = 'company_id' and not attisdropped) then
        continue;
      end if;
      v_has_updated_by := v_table <> 'customer_import_rows' and exists (
        select 1 from pg_attribute where attrelid = to_regclass('public.' || v_table)
          and attname = 'updated_by' and not attisdropped);
      execute format(
        'update public.%I set customer_id = $1%s where customer_id = $2 and company_id = $3',
        v_table, case when v_has_updated_by then ', updated_by = $4' else '' end
      ) using p_primary_customer_id, v_source_id, p_company_id, p_actor_user_id;
      get diagnostics v_rows = row_count;
      v_moved := v_moved || jsonb_build_object(v_table, v_rows);
    end loop;

    v_snapshot := jsonb_build_object(
      'id', v_source.id,
      'customer_number', v_source.customer_number,
      'full_name', v_source.full_name,
      'company_name', v_source.company_name,
      'email', v_source.email,
      'status', v_source.status
    );
    -- R19: en skyddad persons namn och adress skrivs inte i händelsen eller loggen.
    if v_protected then v_snapshot := v_snapshot - array['full_name', 'company_name', 'email']; end if;

    update public.customers
    set status = 'inactive',
        merge_status = 'merged',
        merged_into_customer_id = p_primary_customer_id,
        merged_at = now(),
        merged_by = p_actor_user_id,
        duplicate_review_status = 'merged',
        possible_duplicate = false,
        updated_by = p_actor_user_id,
        updated_at = now()
    where id = v_source_id and company_id = p_company_id;

    insert into public.customer_merge_events (
      company_id, primary_customer_id, merged_customer_id, reason, moved_counts, source_snapshot, created_by
    ) values (
      p_company_id, p_primary_customer_id, v_source_id, p_reason, v_moved, v_snapshot, p_actor_user_id
    );

    insert into public.audit_logs (
      actor_user_id, company_id, entity_type, entity_id, action, old_values, new_values, metadata
    ) values (
      p_actor_user_id, p_company_id, 'customer_merge', p_primary_customer_id::text, 'customers_merged',
      jsonb_build_object('source', v_snapshot),
      jsonb_build_object('primaryCustomerId', p_primary_customer_id, 'mergedCustomerId', v_source_id, 'moved', v_moved),
      jsonb_build_object('reason', p_reason, 'crossTenantBlocked', false, 'source', 'gridex_merge_customers_v1')
    );

    v_results := v_results || jsonb_build_array(jsonb_build_object('merged_customer_id', v_source_id, 'moved', v_moved));
  end loop;

  set constraints customer_case_attachments_case_owner_fk, customer_case_events_case_owner_fk, customer_contracts_company_customer_customer_site_rel_fkey, customer_contracts_company_customer_site_rel_fkey, customer_info_requests_company_customer_site_rel_fkey, grid_owner_data_requests_company_customer_site_rel_fkey, grid_owner_information_requests_company_customer_site_rel_fkey, metering_points_company_customer_site_rel_fkey, outbound_requests_company_customer_customer_site_rel_fkey, outbound_requests_company_customer_site_rel_fkey, powers_of_attorney_company_customer_customer_site_rel_fkey, powers_of_attorney_company_customer_site_rel_fkey, supplier_switch_requests_company_customer_customer_site_rel_fke, supplier_switch_requests_company_customer_site_rel_fkey immediate;

  -- R19: skyddet gäller nu alla personens kort. Anläggningar som inte var spärrade spärras, och händelsen loggas.
  if v_protected then
    perform gridex_protected_customers.flag_sites_v1(p_company_id, p_primary_customer_id);
    perform public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, p.id, 'merged')
    from public.customer_protected_identities p
    where p.company_id = p_company_id and p.revoked_at is null and p.grid_owner_id is null
      and p.customer_id in (select card from gridex_protected_customers.person_cards_v1(p_company_id, p_primary_customer_id) card);
  end if;

  return jsonb_build_object('primary_customer_id', p_primary_customer_id, 'merged', v_results);
end
$_$;

DO $merge$
DECLARE merger regprocedure := to_regprocedure('public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)');
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_catalog.pg_proc WHERE oid = merger)
      IS DISTINCT FROM '592e43709c09ea29b3887c66e9f021f20fb0a5cfe350570e7973e36c84617037'
    OR has_function_privilege('anon', merger, 'EXECUTE') OR has_function_privilege('authenticated', merger, 'EXECUTE') THEN
    RAISE EXCEPTION 'protected_customer_merge_not_installed' USING ERRCODE = '55000';
  END IF;
END $merge$;

-- 5 ------------------------------------------------------------------------------------------
UPDATE public.customer_protected_identities p SET marked_site_ids = p.marked_site_ids || ARRAY(
  SELECT s.id FROM public.customer_sites s WHERE s.company_id = p.company_id AND s.protected_identity IS NOT TRUE
    AND s.customer_id IN (SELECT gridex_protected_customers.person_cards_v1(p.company_id, p.customer_id)))
WHERE p.revoked_at IS NULL AND p.grid_owner_id IS NULL AND p.protection_class = 'population_registration';
UPDATE public.customer_sites s SET protected_identity = true, updated_at = now() FROM public.customer_protected_identities p
WHERE p.revoked_at IS NULL AND p.grid_owner_id IS NULL AND p.protection_class = 'population_registration'
  AND s.company_id = p.company_id AND s.id = ANY (p.marked_site_ids) AND s.protected_identity IS NOT TRUE;
COMMIT;
