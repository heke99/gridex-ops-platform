-- Får bolaget göra nya affärer? (NY.68, R5.18, NY.34)
--
-- Registret är ediel_agt_readiness: en rad per bolag, roll och meddelandetyp. Här får raden portalens
-- status, beviset, uppgifterna som beviset gäller, vem som registrerade och vem som godkände.
-- Händelserna i ediel_retest_invalidations säger när ett godkännande föll bort.
--
-- 1. Godkänd gäller först när portalens status är registrerad med bevis och godkänd av en andra person.
-- 2. Ändras ombud, Ediel-adress, id i UNB, system eller version sätts Under test här i databasen, för de
--    bolag, roller och meddelandetyper som använder uppgiften. Delade uppgifter träffar alla som delar dem.
-- 3. Under test hävs bara av ett nytt bevis, daterat efter ändringen. Triggern nekar varje annan väg.
-- 4. company_new_business_decision_v1 svarar tillåt, stoppa eller handlägg. Alla kanaler ska fråga den.
-- 5. Spärren ligger sist före utskick, i båda sändningsvägarna. Den är AV tills en
--    plattformsadministratör slår på den och har bekräftat vilka bolag som då stoppas.
--    Funktionen räknar ut och visar rätt svar även när spärren är av.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- En enda rad. Bara spara-funktionerna skriver, och de loggar i audit_logs.
CREATE TABLE public.ediel_new_business_gate_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enforcement_enabled boolean NOT NULL DEFAULT false,
  enforcement_changed_by uuid,
  enforcement_changed_at timestamptz,
  enforcement_reason text,
  -- System och version som de är registrerade i Edielportalen. En driftsättning ändrar dem inte.
  prodat_system_name text,
  prodat_system_version text,
  utilts_system_name text,
  utilts_system_version text,
  system_changed_by uuid,
  system_changed_at timestamptz,
  CONSTRAINT ediel_new_business_gate_enabled_logged_check CHECK (NOT enforcement_enabled
    OR (enforcement_changed_by IS NOT NULL AND enforcement_changed_at IS NOT NULL AND enforcement_reason IS NOT NULL)),
  CONSTRAINT ediel_new_business_gate_prodat_system_check CHECK ((prodat_system_name IS NULL) = (prodat_system_version IS NULL)),
  CONSTRAINT ediel_new_business_gate_utilts_system_check CHECK ((utilts_system_name IS NULL) = (utilts_system_version IS NULL))
);
ALTER TABLE public.ediel_new_business_gate_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_new_business_gate_settings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_new_business_gate_settings TO service_role;
CREATE POLICY ediel_new_business_gate_settings_service_role_read ON public.ediel_new_business_gate_settings FOR SELECT TO service_role USING (true);
INSERT INTO public.ediel_new_business_gate_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_new_business_gate_settings', 'platform_shared',
  'Om spärren för nya affärer är på, och vilket system och vilken version som är registrerade i Edielportalen. En enda rad. Bara spara-funktionerna skriver, och bara tjänsterollen läser.',
  NULL, 'migration:20261226400000')
ON CONFLICT (table_name) DO NOTHING;

ALTER TABLE public.ediel_agt_readiness
  ADD COLUMN portal_status text,
  ADD COLUMN portal_status_at timestamptz,
  ADD COLUMN evidence_reference text,
  ADD COLUMN portal_legal_ediel_id text,
  ADD COLUMN portal_unb_ediel_id text,
  ADD COLUMN portal_transport_agent_ediel_id text,
  ADD COLUMN portal_ediel_address text,
  ADD COLUMN portal_system_name text,
  ADD COLUMN portal_system_version text,
  ADD COLUMN evidence_registered_by uuid,
  ADD COLUMN evidence_registered_at timestamptz,
  ADD COLUMN evidence_approved_by uuid,
  ADD COLUMN evidence_approved_at timestamptz,
  ADD COLUMN previously_approved_at timestamptz,
  ADD COLUMN evidence_links jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN identity_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD CONSTRAINT ediel_agt_readiness_portal_status_check CHECK (portal_status IS NULL OR portal_status IN ('approved','under_test','not_approved')),
  ADD CONSTRAINT ediel_agt_readiness_portal_registered_check CHECK ((portal_status IS NULL) = (portal_status_at IS NULL)
    AND (portal_status IS NULL) = (evidence_registered_by IS NULL) AND (portal_status IS NULL) = (evidence_registered_at IS NULL)),
  ADD CONSTRAINT ediel_agt_readiness_evidence_reference_check CHECK (evidence_reference IS NULL
    OR (evidence_reference = btrim(evidence_reference) AND length(evidence_reference) BETWEEN 3 AND 500)),
  -- Portalens Godkänd kan inte sparas utan bevis och utan de uppgifter som beviset gäller.
  ADD CONSTRAINT ediel_agt_readiness_portal_evidence_check CHECK (portal_status IS DISTINCT FROM 'approved' OR (evidence_reference IS NOT NULL
    AND portal_legal_ediel_id IS NOT NULL AND portal_unb_ediel_id IS NOT NULL AND portal_ediel_address IS NOT NULL
    AND portal_system_name IS NOT NULL AND portal_system_version IS NOT NULL)),
  -- Två olika personer. Samma mönster som actor_test_manual_attestations.
  ADD CONSTRAINT ediel_agt_readiness_two_persons_check CHECK ((evidence_approved_by IS NULL) = (evidence_approved_at IS NULL)
    AND (evidence_approved_by IS NULL OR (portal_status = 'approved' AND evidence_registered_by <> evidence_approved_by))),
  -- Ett bevis gäller ett bolag. Samma bevis kan visa flera roller och meddelandetyper för det bolaget.
  ADD CONSTRAINT ediel_agt_readiness_evidence_one_company_excl EXCLUDE USING gist (evidence_reference WITH =, company_id WITH <>)
    WHERE (evidence_reference IS NOT NULL);
COMMENT ON COLUMN public.ediel_agt_readiness.portal_unb_ediel_id IS 'Avsändarens id i UNB som beviset gäller. Subadress står efter kolon när en sådan används.';
COMMENT ON COLUMN public.ediel_agt_readiness.portal_transport_agent_ediel_id IS 'Ombudets Ediel-id som beviset gäller. NULL betyder att bolaget sänder utan ombud.';
COMMENT ON COLUMN public.ediel_agt_readiness.identity_snapshot IS 'Senast kända uppgifter i drift. Triggrarna jämför med dem för att se en ändring.';
COMMENT ON COLUMN public.ediel_agt_readiness.evidence_links IS 'När varje bevislänk registrerades första gången. En länk från före den senaste ändringen eller det senaste godkännandet är ett gammalt bevis och kan inte användas igen. Bara triggern skriver.';

-- Rollen skrivs på flera sätt i databasen. Registret använder supplier och esco.
CREATE FUNCTION gridex_ediel_readiness.new_business_role_v1(p_role text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT CASE lower(btrim(p_role)) WHEN 'supplier' THEN 'supplier' WHEN 'electricity_supplier' THEN 'supplier' WHEN 'ddq' THEN 'supplier'
  WHEN 'esco' THEN 'esco' WHEN 'energy_service_company' THEN 'esco' WHEN 'dgi' THEN 'esco' END
$$;

-- Bolagets uppgifter i drift vid en tidpunkt. En uppgift som inte går att avgöra utelämnas.
-- Ombudet är NULL när bolaget sänder själv. unbEdielIds och edielAddresses är alla som kan gälla.
CREATE FUNCTION gridex_ediel_readiness.current_portal_identity_v1(p_company_id uuid, p_actor_role text, p_message_family text, p_at timestamptz DEFAULT clock_timestamp()) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 result jsonb:=jsonb_build_object('takenAt',p_at); v_role text:=gridex_ediel_readiness.new_business_role_v1(p_actor_role); legal text[]; agents uuid[]; agent_ids text[]; unb text;
 setting_in_use boolean; subaddresses text[]; addresses text[]; s public.ediel_new_business_gate_settings%rowtype; system_name text; system_version text;
BEGIN
 SELECT array_agg(DISTINCT btrim(i.identifier_value)) INTO legal
 FROM public.tenant_actor_identifiers i WHERE i.company_id=p_company_id AND i.environment='production' AND i.identifier_type='EdielId'
  AND i.valid_from<=p_at AND (i.valid_to IS NULL OR i.valid_to>p_at);
 IF cardinality(legal)=1 THEN result:=result||jsonb_build_object('legalEdielId',legal[1]); END IF;

 SELECT array_agg(DISTINCT r.counterparty_actor_id) INTO agents FROM public.tenant_counterparty_relations r
 WHERE r.company_id=p_company_id AND r.environment='production' AND r.relation_type='ediel_transport_agent' AND r.is_enabled
  AND r.valid_from<=p_at AND (r.valid_to IS NULL OR r.valid_to>p_at)
  AND EXISTS(SELECT FROM unnest(r.mandate_roles) m(role) WHERE gridex_ediel_readiness.new_business_role_v1(m.role)=v_role);
 IF agents IS NULL THEN
  result:=result||jsonb_build_object('transportAgentEdielId',NULL);
  unb:=result->>'legalEdielId';
 ELSIF cardinality(agents)=1 THEN
  SELECT array_agg(DISTINCT btrim(i.identifier_value)) INTO agent_ids FROM public.platform_actor_identifiers i
  WHERE i.actor_id=agents[1] AND i.identifier_type='EdielId' AND (i.valid_from IS NULL OR i.valid_from<=p_at::date) AND (i.valid_to IS NULL OR i.valid_to>=p_at::date);
  IF cardinality(agent_ids)=1 THEN unb:=agent_ids[1];result:=result||jsonb_build_object('transportAgentEdielId',unb); END IF;
 END IF;

 -- Alla subadresser som sändningen kan använda. Z08, Z09, Z13 och Z18 läser ruttens först och annars avsändarinställningens
 -- (routeRegistry.ts, actorRegistry.ts). Z03 läser inställningens först (routeDecisionEngine.ts). Därför räknas inställningens
 -- alltid och ruttens när den har en egen. Kolumnerna läses i samma ordning som där.
 SELECT coalesce(bool_or(x.in_use),true),array_agg(DISTINCT x.subaddress) FILTER (WHERE x.in_use AND x.subaddress IS NOT NULL) INTO setting_in_use,subaddresses FROM (
  SELECT a.is_active AND (a.valid_from IS NULL OR a.valid_from<=p_at::date) AND (a.valid_to IS NULL OR a.valid_to>=p_at::date) AS in_use,
   coalesce(nullif(btrim(CASE p_message_family WHEN 'PRODAT' THEN a.sender_subaddress_prodat WHEN 'UTILTS' THEN a.sender_subaddress_utilts END),''),
    nullif(btrim(a.sender_subaddress),''),nullif(btrim(a.sender_sub_address),'')) AS subaddress
  FROM public.ediel_actor_settings a WHERE a.company_id=p_company_id AND a.environment='production' AND gridex_ediel_readiness.new_business_role_v1(a.actor_role)=v_role) x;
 IF setting_in_use THEN
  SELECT array_agg(y.item) INTO subaddresses FROM (
   SELECT unnest(subaddresses) AS item
   UNION SELECT coalesce(x.own,'') FROM (SELECT coalesce(nullif(btrim(p.sender_subaddress),''),nullif(btrim(p.sender_sub_address),'')) AS own
     FROM public.ediel_route_profiles p WHERE p.company_id=p_company_id AND p.environment='production' AND p.is_enabled AND p.is_active IS NOT FALSE
      AND (p.message_family IS NULL OR p.message_family=p_message_family)
      AND NOT (p.application_reference LIKE '23-DDQ-%' AND v_role='esco' OR p.application_reference LIKE '23-DGI-%' AND v_role='supplier') IS TRUE) x
    WHERE x.own IS NOT NULL OR subaddresses IS NULL) y;
 END IF;
 -- En avstängd inställning eller rutt säger inget om subadressen. Den senast kända gäller tills en ny används.
 IF subaddresses IS NOT NULL THEN result:=result||jsonb_build_object('unbSubaddresses',to_jsonb(subaddresses));
 ELSE
  SELECT array_agg(DISTINCT k.item) INTO subaddresses FROM public.ediel_agt_readiness r CROSS JOIN LATERAL jsonb_array_elements_text(r.identity_snapshot->'unbSubaddresses') k(item)
  WHERE r.company_id=p_company_id AND gridex_ediel_readiness.new_business_role_v1(r.actor_role)=v_role AND r.message_family=p_message_family;
 END IF;
 IF unb IS NOT NULL THEN
  result:=result||jsonb_build_object('unbEdielIds',(SELECT jsonb_agg(unb||coalesce(':'||nullif(x.item,''),'') ORDER BY x.item) FROM unnest(coalesce(subaddresses,ARRAY[''])) x(item)));
 END IF;

 -- Samma urval som avsändaren vid sändning: bolagets egen brevlåda, annars den delade.
 SELECT coalesce(array_agg(DISTINCT lower(btrim(b.email_address)) ORDER BY lower(btrim(b.email_address))) FILTER (WHERE b.company_id=p_company_id),
   array_agg(DISTINCT lower(btrim(b.email_address)) ORDER BY lower(btrim(b.email_address))) FILTER (WHERE b.company_id IS NULL)) INTO addresses
 FROM public.ediel_mailboxes b WHERE b.environment='production' AND b.is_active AND nullif(btrim(b.email_address),'') IS NOT NULL
  AND (b.company_id=p_company_id OR (b.company_id IS NULL AND b.is_shared_platform_mailbox));
 IF addresses IS NOT NULL THEN result:=result||jsonb_build_object('edielAddresses',to_jsonb(addresses)); END IF;

 SELECT * INTO s FROM public.ediel_new_business_gate_settings;
 IF p_message_family='PRODAT' THEN system_name:=s.prodat_system_name;system_version:=s.prodat_system_version;
 ELSIF p_message_family='UTILTS' THEN system_name:=s.utilts_system_name;system_version:=s.utilts_system_version; END IF;
 IF system_name IS NOT NULL THEN result:=result||jsonb_build_object('systemName',system_name,'systemVersion',system_version); END IF;
 RETURN result;
END $$;

-- Uppgifterna som beviset gäller, i samma form.
CREATE FUNCTION gridex_ediel_readiness.portal_evidence_identity_v1(r public.ediel_agt_readiness) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT jsonb_build_object('legalEdielId',r.portal_legal_ediel_id,'unbEdielId',r.portal_unb_ediel_id,'transportAgentEdielId',r.portal_transport_agent_ediel_id,
  'edielAddress',r.portal_ediel_address,'systemName',r.portal_system_name,'systemVersion',r.portal_system_version)
$$;

-- Uppgifter i beviset som inte stämmer med driften, och uppgifter som inte går att avgöra.
-- Id i UNB och Ediel-adress kan vara flera. Beviset ska gälla en av dem.
CREATE FUNCTION gridex_ediel_readiness.portal_identity_gaps_v1(p_evidence jsonb, p_current jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT jsonb_build_object(
  'unresolved',coalesce(jsonb_agg(k ORDER BY k) FILTER (WHERE NOT known),'[]'),
  'different',coalesce(jsonb_agg(k ORDER BY k) FILTER (WHERE known AND NOT same),'[]'))
 FROM (SELECT k,p_current ? coalesce(candidates,k) AS known,
   CASE WHEN candidates IS NULL THEN p_evidence->>k IS NOT DISTINCT FROM p_current->>k ELSE coalesce(p_current->candidates ? (p_evidence->>k),false) END AS same
  FROM (VALUES ('legalEdielId',NULL),('unbEdielId','unbEdielIds'),('transportAgentEdielId',NULL),('edielAddress','edielAddresses'),('systemName',NULL),('systemVersion',NULL)) v(k,candidates)) x
$$;

-- Adressen i ett avsändarfält: "Namn <adress>" eller bara adressen, med små bokstäver. Ett fält som inte har exakt en
-- adress lämnas som det är och är därför aldrig lika med bevisets adress.
CREATE FUNCTION gridex_ediel_readiness.mail_address_v1(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT nullif(lower(btrim(coalesce(substring(p_value FROM '^\s*(?:"[^"]*"|[^"<>@,;]*)\s*<([^<>@,;]+@[^<>@,;]+)>\s*$'),p_value))),'')
$$;

-- Vad som har ändrats mellan två tidpunkter. En uppgift som är okänd vid någon av dem räknas inte.
-- Ett nytt id i UNB är en ändring även om det gamla finns kvar. Ediel-adressen har ändrats när ingen av de gamla finns kvar.
-- Att just bevisets id eller adress försvinner är alltid en ändring.
CREATE FUNCTION gridex_ediel_readiness.portal_identity_changes_v1(p_previous jsonb, p_present jsonb, p_evidence jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT array_agg(k) FROM (
  SELECT k FROM unnest(ARRAY['legalEdielId','transportAgentEdielId','systemName','systemVersion']) k
   WHERE p_previous ? k AND p_present ? k AND p_previous->k IS DISTINCT FROM p_present->k
  UNION SELECT 'unbEdielId' WHERE NOT (p_previous->'unbEdielIds') @> (p_present->'unbEdielIds')
  UNION SELECT 'edielAddress' WHERE NOT (p_previous->'edielAddresses') ?| ARRAY(SELECT jsonb_array_elements_text(p_present->'edielAddresses')) AND p_present ? 'edielAddresses'
  UNION SELECT k FROM (VALUES ('unbEdielId','unbEdielIds'),('edielAddress','edielAddresses')) v(k,candidates)
   WHERE (p_previous->candidates) ? (p_evidence->>k) AND NOT (p_present->candidates) ? (p_evidence->>k)) x
$$;

-- Tidpunkter då bolagets id eller ombud byttes för att ett datum passerade. Ingen skriver något då.
CREATE FUNCTION gridex_ediel_readiness.scheduled_identity_changes_v1(r public.ediel_agt_readiness) RETURNS SETOF timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE boundary timestamptz; known jsonb:='{}'; present jsonb;
BEGIN
 FOR boundary IN
  WITH agents AS (SELECT t.* FROM public.tenant_counterparty_relations t WHERE t.company_id=r.company_id AND t.environment='production' AND t.relation_type='ediel_transport_agent' AND t.is_enabled)
  SELECT DISTINCT x.at FROM (
   SELECT unnest(ARRAY[i.valid_from,i.valid_to]) FROM public.tenant_actor_identifiers i WHERE i.company_id=r.company_id AND i.environment='production' AND i.identifier_type='EdielId'
   UNION ALL SELECT unnest(ARRAY[t.valid_from,t.valid_to]) FROM agents t
   -- De här är hela dagar. Den sista dagen räknas in, så bytet sker dagen efter.
   UNION ALL SELECT unnest(ARRAY[i.valid_from,i.valid_to+1])::timestamptz FROM public.platform_actor_identifiers i WHERE i.identifier_type='EdielId' AND i.actor_id IN (SELECT t.counterparty_actor_id FROM agents t)
   UNION ALL SELECT unnest(ARRAY[a.valid_from,a.valid_to+1])::timestamptz FROM public.ediel_actor_settings a WHERE a.company_id=r.company_id AND a.environment='production' AND a.is_active) x(at)
  WHERE isfinite(x.at) AND x.at<=clock_timestamp() ORDER BY x.at
 LOOP
  present:=gridex_ediel_readiness.current_portal_identity_v1(r.company_id,r.actor_role,r.message_family,boundary);
  IF gridex_ediel_readiness.portal_identity_changes_v1(known,present,gridex_ediel_readiness.portal_evidence_identity_v1(r)) IS NOT NULL THEN RETURN NEXT boundary; END IF;
  known:=known||present;
 END LOOP;
END $$;

CREATE FUNCTION gridex_ediel_readiness.is_portal_lapse_source_v1(p_source_type text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT p_source_type IN ('production_transport_agent_change','production_unb_identity_change','production_ediel_address_change','portal_system_change','portal_status_change')
$$;

-- Alla tidpunkter då ett godkännande föll bort: händelser, en satt flagga, ombudets start och slut och byten på ett bestämt datum.
-- known_change är falskt när vi bara vet vad portalen visade, inte vad som ändrades.
CREATE FUNCTION gridex_ediel_readiness.portal_lapses_v1(p_company_id uuid, p_actor_role text, p_message_family text) RETURNS TABLE(at timestamptz, known_change boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 WITH wanted AS (SELECT gridex_ediel_readiness.new_business_role_v1(p_actor_role) AS role)
 SELECT e.created_at,e.source_type<>'portal_status_change' FROM public.ediel_retest_invalidations e,wanted w WHERE e.company_id=p_company_id
  AND gridex_ediel_readiness.is_portal_lapse_source_v1(e.source_type)
  AND (e.actor_role IS NULL OR gridex_ediel_readiness.new_business_role_v1(e.actor_role)=w.role)
  AND (e.message_family IS NULL OR e.message_family=p_message_family)
 UNION ALL
 SELECT r.invalidated_at,r.invalidation_source IS DISTINCT FROM 'portal_status_change' FROM public.ediel_agt_readiness r,wanted w WHERE r.company_id=p_company_id AND r.needs_retest
  AND r.invalidated_at IS NOT NULL AND gridex_ediel_readiness.new_business_role_v1(r.actor_role)=w.role AND r.message_family=p_message_family
 UNION ALL
 SELECT b.at,true FROM public.tenant_counterparty_relations t CROSS JOIN wanted w CROSS JOIN LATERAL (VALUES (t.valid_from),(t.valid_to)) b(at)
 WHERE t.company_id=p_company_id AND t.environment='production' AND t.relation_type='ediel_transport_agent' AND t.is_enabled AND b.at<=now()
  AND EXISTS(SELECT FROM unnest(t.mandate_roles) m(role) WHERE gridex_ediel_readiness.new_business_role_v1(m.role)=w.role)
 UNION ALL
 SELECT c.at,true FROM public.ediel_agt_readiness r CROSS JOIN wanted w CROSS JOIN LATERAL gridex_ediel_readiness.scheduled_identity_changes_v1(r) c(at)
 WHERE r.company_id=p_company_id AND gridex_ediel_readiness.new_business_role_v1(r.actor_role)=w.role AND r.message_family=p_message_family
$$;
-- Ett nytt bevis måste vara nyare än den senaste.
CREATE FUNCTION gridex_ediel_readiness.last_portal_lapse_v1(p_company_id uuid, p_actor_role text, p_message_family text) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT max(l.at) FROM gridex_ediel_readiness.portal_lapses_v1(p_company_id,p_actor_role,p_message_family) l
$$;

-- Reglerna gäller varje skrivning, även från tjänsterollen.
CREATE FUNCTION gridex_ediel_readiness.guard_portal_status_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE evidence_changed boolean; approving boolean; lapsed timestamptz; first_registered timestamptz;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.evidence_approved_by IS NOT NULL THEN RAISE EXCEPTION 'ediel_portal_approval_requires_second_step' USING ERRCODE='23514'; END IF;
  NEW.identity_snapshot:=gridex_ediel_readiness.current_portal_identity_v1(NEW.company_id,NEW.actor_role,NEW.message_family);
  NEW.evidence_links:=CASE WHEN NEW.evidence_reference IS NULL THEN '{}' ELSE jsonb_build_object(NEW.evidence_reference,clock_timestamp()) END;
  RETURN NEW;
 END IF;
 IF OLD.portal_status IS NOT NULL AND (OLD.company_id,OLD.actor_role,OLD.message_family) IS DISTINCT FROM (NEW.company_id,NEW.actor_role,NEW.message_family) THEN
  RAISE EXCEPTION 'ediel_portal_status_belongs_to_one_company' USING ERRCODE='23514';
 END IF;
 evidence_changed:=(OLD.portal_status,OLD.portal_status_at,OLD.evidence_reference,OLD.evidence_registered_by,OLD.evidence_registered_at)
   IS DISTINCT FROM (NEW.portal_status,NEW.portal_status_at,NEW.evidence_reference,NEW.evidence_registered_by,NEW.evidence_registered_at)
  OR gridex_ediel_readiness.portal_evidence_identity_v1(OLD) IS DISTINCT FROM gridex_ediel_readiness.portal_evidence_identity_v1(NEW);
 approving:=OLD.evidence_approved_by IS NULL AND NEW.evidence_approved_by IS NOT NULL;
 IF NEW.evidence_approved_by IS NOT NULL AND (evidence_changed
   OR NOT approving AND (OLD.evidence_approved_by,OLD.evidence_approved_at) IS DISTINCT FROM (NEW.evidence_approved_by,NEW.evidence_approved_at)) THEN
  RAISE EXCEPTION 'ediel_portal_evidence_changed_after_approval' USING ERRCODE='23514';
 END IF;
 -- Datumet på beviset skriver person 1 själv. Därför räknas också när länken först registrerades hos bolaget.
 NEW.evidence_links:=OLD.evidence_links;
 IF evidence_changed AND NEW.evidence_reference IS NOT NULL THEN
  SELECT min((x.evidence_links->>NEW.evidence_reference)::timestamptz) INTO first_registered FROM public.ediel_agt_readiness x WHERE x.company_id=NEW.company_id;
  IF NEW.portal_status='approved' AND first_registered<=greatest(OLD.evidence_approved_at,OLD.previously_approved_at,
    gridex_ediel_readiness.last_portal_lapse_v1(OLD.company_id,OLD.actor_role,OLD.message_family)) THEN
   RAISE EXCEPTION 'ediel_portal_evidence_already_used' USING ERRCODE='23514';
  END IF;
  NEW.evidence_links:=jsonb_build_object(NEW.evidence_reference,clock_timestamp())||OLD.evidence_links;
 END IF;
 IF approving THEN
  lapsed:=gridex_ediel_readiness.last_portal_lapse_v1(OLD.company_id,OLD.actor_role,OLD.message_family);
  IF NEW.portal_status_at<=lapsed THEN RAISE EXCEPTION 'ediel_portal_evidence_older_than_change' USING ERRCODE='23514'; END IF;
 ELSIF OLD.needs_retest AND NOT NEW.needs_retest THEN
  RAISE EXCEPTION 'ediel_retest_requires_new_evidence' USING ERRCODE='23514';
 END IF;
 -- Tidpunkten för ändringen får inte flyttas bakåt eller tappas medan omtestet gäller.
 IF NEW.needs_retest THEN
  NEW.invalidated_at:=coalesce(CASE WHEN OLD.needs_retest THEN greatest(OLD.invalidated_at,NEW.invalidated_at) ELSE NEW.invalidated_at END,clock_timestamp());
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ediel_agt_readiness_portal_status_guard BEFORE INSERT OR UPDATE ON public.ediel_agt_readiness
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.guard_portal_status_v1();

-- Varje ändring som räknas sätter Under test på de rader den gäller. Ett bevis som är nyare än ändringen rörs inte.
CREATE FUNCTION gridex_ediel_readiness.apply_portal_lapse_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF NOT gridex_ediel_readiness.is_portal_lapse_source_v1(NEW.source_type) THEN RETURN NULL; END IF;
 UPDATE public.ediel_agt_readiness r SET needs_retest=true,retest_reason=NEW.reason,invalidated_at=greatest(r.invalidated_at,NEW.created_at),
  invalidated_by=NEW.created_by,invalidation_source=NEW.source_type,updated_at=clock_timestamp(),
  identity_snapshot=r.identity_snapshot||gridex_ediel_readiness.current_portal_identity_v1(r.company_id,r.actor_role,r.message_family)
 WHERE r.company_id=NEW.company_id
  AND (NEW.actor_role IS NULL OR gridex_ediel_readiness.new_business_role_v1(NEW.actor_role)=gridex_ediel_readiness.new_business_role_v1(r.actor_role))
  AND (NEW.message_family IS NULL OR NEW.message_family=r.message_family)
  AND (r.portal_status_at IS NULL OR r.portal_status_at<=NEW.created_at);
 RETURN NULL;
END $$;
CREATE TRIGGER ediel_retest_invalidations_portal_lapse AFTER INSERT ON public.ediel_retest_invalidations
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.apply_portal_lapse_v1();

-- Jämför driften med senast kända uppgifter och skriver en händelse per ändring. p_company_id NULL: alla bolag.
-- p_written: anropet kommer av en skrivning som just gjordes. Då räknas ändringen också från nu.
-- En uppgift som tillfälligt inte går att avgöra är ingen ändring; den gamla ligger kvar tills en ny finns.
CREATE FUNCTION gridex_ediel_readiness.reconcile_portal_identity_v1(p_company_id uuid, p_written boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE r public.ediel_agt_readiness%rowtype; present jsonb; changed text[]; lapsed integer:=0; approved_before boolean;
BEGIN
 FOR r IN SELECT x.* FROM public.ediel_agt_readiness x WHERE (p_company_id IS NULL OR x.company_id=p_company_id)
   AND EXISTS(SELECT FROM public.companies c WHERE c.id=x.company_id) ORDER BY x.company_id,x.actor_role,x.message_family FOR UPDATE LOOP
  present:=gridex_ediel_readiness.current_portal_identity_v1(r.company_id,r.actor_role,r.message_family);
  changed:=gridex_ediel_readiness.portal_identity_changes_v1(r.identity_snapshot,present,gridex_ediel_readiness.portal_evidence_identity_v1(r));
  approved_before:=coalesce(r.evidence_approved_at,r.previously_approved_at) IS NOT NULL;
  IF r.portal_status IS NOT NULL AND changed IS NOT NULL THEN
   -- En ändring på ett bestämt datum räknas från det datumet, inte från när den upptäcktes. Annars blir varje nytt bevis för gammalt.
   -- En ändring utan känd tidpunkt finns när en uppgift sparades i samma ögonblick som den första registreringen. Bolaget har då
   -- aldrig varit godkänt, så inget faller bort. Uppgifterna uppdateras bara, och beviset jämförs med dem.
   INSERT INTO public.ediel_retest_invalidations(company_id,actor_role,message_family,source_type,source_id,reason,created_at)
   SELECT r.company_id,r.actor_role,r.message_family,v.source_type,r.id,v.reason,coalesce(c.at,clock_timestamp()) FROM (VALUES
     ('production_unb_identity_change',ARRAY['legalEdielId','unbEdielId','transportAgentEdielId'],'Bolagets Ediel-id, ombud eller id i UNB har ändrats. Nytt aktörstest krävs.'),
     ('production_ediel_address_change',ARRAY['edielAddress'],'Ediel-adressen har ändrats. Nytt aktörstest krävs.'),
     ('portal_system_change',ARRAY['systemName','systemVersion'],'Systemet eller versionen i Edielportalen har ändrats. Nytt aktörstest krävs.')) v(source_type,keys,reason)
    LEFT JOIN LATERAL (SELECT x.at FROM gridex_ediel_readiness.scheduled_identity_changes_v1(r) x(at) WHERE v.source_type='production_unb_identity_change' AND x.at>(r.identity_snapshot->>'takenAt')::timestamptz
     UNION ALL SELECT clock_timestamp() WHERE p_written) c ON true
    WHERE v.keys && changed AND (c.at IS NOT NULL OR approved_before);
   lapsed:=lapsed+1;
  END IF;
  -- Beviset kan vara nyare än en ändring på ett bestämt datum. Uppgifterna ska ändå följa med.
  IF r.identity_snapshot||(present-'takenAt') IS DISTINCT FROM r.identity_snapshot THEN
   UPDATE public.ediel_agt_readiness SET identity_snapshot=r.identity_snapshot||present WHERE id=r.id;
  END IF;
 END LOOP;
 RETURN lapsed;
END $$;

CREATE FUNCTION gridex_ediel_readiness.portal_identity_changed_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE before_row jsonb; after_row jsonb; company uuid; companies uuid[]; everyone boolean:=false;
BEGIN
 IF TG_OP<>'INSERT' THEN before_row:=to_jsonb(OLD); END IF;
 IF TG_OP<>'DELETE' THEN after_row:=to_jsonb(NEW); END IF;
 IF TG_TABLE_NAME='platform_actor_identifiers' THEN
  -- Ombudets id delas av alla bolag som har ombudet.
  SELECT array_agg(DISTINCT r.company_id) INTO companies FROM public.tenant_counterparty_relations r WHERE r.environment='production'
   AND r.relation_type='ediel_transport_agent' AND r.is_enabled AND r.counterparty_actor_id::text IN (before_row->>'actor_id',after_row->>'actor_id');
 ELSE
  SELECT array_agg(DISTINCT (x.item->>'company_id')::uuid) FILTER (WHERE x.item->>'company_id' IS NOT NULL),
   coalesce(bool_or(x.item->>'company_id' IS NULL AND TG_TABLE_NAME='ediel_mailboxes' AND x.item->>'is_shared_platform_mailbox'='true'),false)
   INTO companies,everyone FROM (VALUES (before_row),(after_row)) x(item) WHERE x.item->>'environment'='production';
 END IF;
 IF everyone THEN PERFORM gridex_ediel_readiness.reconcile_portal_identity_v1(NULL,true);RETURN NULL; END IF;
 FOREACH company IN ARRAY coalesce(companies,ARRAY[]::uuid[]) LOOP PERFORM gridex_ediel_readiness.reconcile_portal_identity_v1(company,true); END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER ediel_portal_identity_changed AFTER INSERT OR DELETE OR UPDATE ON public.tenant_actor_identifiers
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.portal_identity_changed_v1();
CREATE TRIGGER ediel_portal_identity_changed AFTER INSERT OR DELETE OR UPDATE OF actor_id,identifier_type,identifier_value,valid_from,valid_to ON public.platform_actor_identifiers
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.portal_identity_changed_v1();
-- Hämtningen av mejl skriver ofta på raden. Bara kolumner som avgör adressen räknas.
CREATE TRIGGER ediel_portal_identity_changed AFTER INSERT OR DELETE OR UPDATE OF company_id,environment,email_address,is_active,is_shared_platform_mailbox ON public.ediel_mailboxes
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.portal_identity_changed_v1();

-- Bolagets subadress i UNB kommer från avsändarinställningen eller rutten. Även en ny rutt och en rutt som slås på räknas.
CREATE TRIGGER ediel_portal_identity_changed AFTER INSERT OR DELETE OR UPDATE OF company_id,environment,is_enabled,is_active,message_family,application_reference,sender_subaddress,sender_sub_address
 ON public.ediel_route_profiles FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.portal_identity_changed_v1();
CREATE TRIGGER ediel_portal_identity_changed AFTER INSERT OR DELETE OR UPDATE OF company_id,environment,is_active,actor_role,valid_from,valid_to,sender_subaddress,sender_sub_address,sender_subaddress_prodat,sender_subaddress_utilts
 ON public.ediel_actor_settings FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.portal_identity_changed_v1();

CREATE FUNCTION gridex_ediel_readiness.new_business_gate_enabled_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce((SELECT s.enforcement_enabled FROM public.ediel_new_business_gate_settings s),false)
$$;
CREATE FUNCTION gridex_ediel_readiness.not_new_business_v1(p_company_id uuid, p_actor_role text, p_message_family text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT jsonb_build_object('rule','NY.68','companyId',p_company_id,'actorRole',p_actor_role,'messageFamily',p_message_family,'outcome','tillåt',
  'enforced',gridex_ediel_readiness.new_business_gate_enabled_v1(),'proceed',true,'status',NULL,'reasonCode','not_new_business','message','Meddelandet är ingen ny affär.',
  'approvedAt',NULL,'lapsedAt',NULL,'deadlineAt',NULL,'evidenceAfter',NULL,'evidenceReference',NULL,'missing','[]'::jsonb,'differs','[]'::jsonb,'unresolved','[]'::jsonb)
$$;

-- Sista stunden för ett nytt godkännande, räknat från när det gamla föll bort. Längden är regeln
-- AGT-OMTEST-FRIST i regelregistret (20261226410000). Dagsfrister slutar vid dygnets slut i svensk tid.
CREATE FUNCTION gridex_ediel_readiness.portal_retest_until_v1(p_from timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF p_from IS NULL THEN RETURN NULL; END IF;
 IF gridex_ediel_rules.param('AGT-OMTEST-FRIST','enhet',p_from)#>>'{}' IS DISTINCT FROM 'kalenderdagar' THEN
  RAISE EXCEPTION 'ediel_retest_window_unit_unsupported' USING ERRCODE='55000';
 END IF;
 RETURN ((p_from AT TIME ZONE 'Europe/Stockholm')::date+(gridex_ediel_rules.param('AGT-OMTEST-FRIST','langd',p_from)#>>'{}')::integer+time '23:59:59.999') AT TIME ZONE 'Europe/Stockholm';
END $$;

-- Svaret för en roll och en meddelandetyp. Bara den här migreringens egna funktioner anropar den; kanalerna frågar
-- company_new_business_decision_v1. PRODAT (nya affärer) och UTILTS (E66) har var sin status och påverkar inte varandra.
--   p_message   NULL för avtal. Annars code, variant, followsZ04d och unbSender: filens avsändare i UNB (id, och subadress
--               efter kolon), som ska vara bevisets. smtpFrom är mejlets avsändare. NULL: inte känd än, prövas inte. Tom: saknas.
--   outcome     tillåt | stoppa | handlägg. Alltid det rätta svaret, även när spärren är av.
--   enforced    om spärren är på.
--   proceed     om anroparen får gå vidare: outcome är tillåt eller spärren är av.
--   deadlineAt  slutet av den dag då ett nytt aktörstest senast ska vara godkänt, två veckor efter ändringen.
--               Finns bara när ett tidigare godkännande har fallit bort.
--   evidenceAfter  ett nytt bevis måste vara daterat efter den här tidpunkten.
CREATE FUNCTION gridex_ediel_readiness.new_business_status_v1(p_company_id uuid, p_actor_role text, p_message_family text, p_message jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 v_role text:=gridex_ediel_readiness.new_business_role_v1(p_actor_role); v_family text:=p_message_family; v_code text:=p_message->>'code'; v_variant text:=upper(btrim(p_message->>'variant'));
 r public.ediel_agt_readiness%rowtype; gaps jsonb:='{"unresolved":[],"different":[]}'; v_from text:=p_message->>'smtpFrom'; v_status text; v_reason text; v_text text; v_outcome text; lapsed timestamptz;
 missing text[]:=ARRAY[]::text[]; enforced boolean; lapse_start timestamptz;
BEGIN
 IF p_company_id IS NULL OR v_role IS NULL OR v_family IS NULL OR v_family NOT IN ('PRODAT','UTILTS') THEN
  RAISE EXCEPTION 'company_new_business_input_invalid' USING ERRCODE='22023';
 END IF;
 enforced:=gridex_ediel_readiness.new_business_gate_enabled_v1();
 SELECT x.* INTO r FROM public.ediel_agt_readiness x WHERE x.company_id=p_company_id AND x.message_family=v_family
  AND gridex_ediel_readiness.new_business_role_v1(x.actor_role)=v_role ORDER BY (x.portal_status IS NOT NULL) DESC,(x.actor_role=v_role) DESC,x.id LIMIT 1;
 lapsed:=gridex_ediel_readiness.last_portal_lapse_v1(p_company_id,v_role,v_family);
 IF r.portal_status='approved' THEN
  gaps:=gridex_ediel_readiness.portal_identity_gaps_v1(gridex_ediel_readiness.portal_evidence_identity_v1(r),gridex_ediel_readiness.current_portal_identity_v1(p_company_id,r.actor_role,v_family));
  -- Bolaget kan ha flera rutter. En fil med en annan avsändare än bevisets omfattas inte av godkännandet.
  IF p_message->>'unbSender'<>r.portal_unb_ediel_id AND NOT (gaps->'different') ? 'unbEdielId' THEN gaps:=jsonb_set(gaps,'{different}',(gaps->'different')||'["unbEdielId"]'); END IF;
 END IF;
 IF r.portal_status IS NULL THEN
  v_status:=CASE WHEN r.needs_retest THEN 'under_test' ELSE 'not_approved' END;v_reason:='portal_status_missing';
  v_text:='Portalens status Godkänd är inte registrerad med bevis.';missing:=ARRAY['portal_approved_with_evidence','second_person_approval'];
 ELSIF r.portal_status='not_approved' THEN
  v_status:='not_approved';v_reason:='portal_not_approved';v_text:='Edielportalen visar Ej godkänd.';missing:=ARRAY['portal_approved_with_evidence','second_person_approval'];
 ELSIF r.portal_status='under_test' THEN
  v_status:='under_test';v_reason:='portal_under_test';v_text:='Edielportalen visar Under test.';missing:=ARRAY['portal_approved_with_evidence','second_person_approval'];
 ELSIF r.portal_status_at<=lapsed OR (r.needs_retest AND r.evidence_approved_at IS NOT NULL) THEN
  v_status:='under_test';v_reason:='evidence_older_than_change';v_text:=coalesce(CASE WHEN r.needs_retest THEN r.retest_reason END,'Uppgifterna har ändrats efter beviset. Nytt aktörstest krävs.');
  missing:=ARRAY['portal_approved_with_evidence_after_change','second_person_approval'];
 ELSIF jsonb_array_length(gaps->'different')>0 THEN
  v_status:='under_test';v_reason:='identity_differs_from_evidence';v_text:='Bolagets uppgifter i drift stämmer inte med beviset. Nytt aktörstest krävs.';
  missing:=ARRAY['portal_approved_with_evidence_after_change','second_person_approval'];
 ELSIF r.evidence_approved_at IS NULL THEN
  v_status:=CASE WHEN r.needs_retest THEN 'under_test' ELSE 'not_approved' END;v_reason:='second_person_missing';
  v_text:='Beviset är registrerat men inte godkänt av en andra person.';missing:=ARRAY['second_person_approval'];
 ELSIF jsonb_array_length(gaps->'unresolved')>0 THEN
  v_status:='under_test';v_reason:='identity_unresolved';v_text:='Bolagets uppgifter i drift går inte att avgöra. Kontrollera Ediel-id, ombud, brevlåda och registrerat system.';missing:=ARRAY['production_identity'];
 ELSIF v_from IS NOT NULL AND gridex_ediel_readiness.mail_address_v1(v_from) IS NULL THEN
  v_status:='under_test';v_reason:='sender_address_missing';v_text:='Mejlets avsändaradress saknas. Den måste vara den Ediel-adress som beviset gäller.';missing:=ARRAY['production_identity'];
 ELSIF gridex_ediel_readiness.mail_address_v1(v_from)<>r.portal_ediel_address THEN
  -- En ny brevlåda bredvid den gamla, eller ett bytt SMTP-konto, syns bara här.
  v_status:='under_test';v_reason:='sender_address_differs_from_evidence';gaps:=jsonb_set(gaps,'{different}','["edielAddress"]');
  v_text:='Mejlet sänds från en annan adress än den Ediel-adress som beviset gäller. Rätta avsändaren eller registrera ett nytt aktörstest.';missing:=ARRAY['portal_approved_with_evidence_after_change','second_person_approval'];
 ELSE
  v_status:='approved';v_reason:='approved';v_text:='Godkänd med bevis från två personer.';
 END IF;
 -- Tidsgränsen räknas från den första ändringen efter det senaste godkännandet. Den flyttas inte av en senare ändring
 -- eller av att någon registrerar något. Saknas ett godkännande hos oss räknas den senast kända ändringen, annars portalens datum.
 IF v_status='under_test' THEN
  IF coalesce(r.evidence_approved_at,r.previously_approved_at) IS NOT NULL THEN
   SELECT min(l.at) INTO lapse_start FROM gridex_ediel_readiness.portal_lapses_v1(p_company_id,v_role,v_family) l
    WHERE l.at>=CASE WHEN r.evidence_approved_at IS NOT NULL THEN r.portal_status_at ELSE r.previously_approved_at END;
  ELSIF r.portal_status='under_test' THEN
   SELECT coalesce(max(l.at) FILTER (WHERE l.known_change AND l.at<=r.portal_status_at),r.portal_status_at) INTO lapse_start FROM gridex_ediel_readiness.portal_lapses_v1(p_company_id,v_role,v_family) l;
  END IF;
 END IF;
 -- Ett avtal stoppas, och det gör de varianter som står här. Återtagande (Z03C), hävning och uppsägning (Z08) och mottagningsplikt
 -- (Z09D, och Z09B efter Z04D) har egna frister och går till en handläggare. Dit går också en tom eller okänd kod eller variant,
 -- och Z09B när det inte går att avgöra om en Z04D har kommit, så att ingen frist passerar i tysthet.
 v_outcome:=CASE WHEN v_status='approved' THEN 'tillåt'
  WHEN p_message IS NULL OR v_code||':'||v_variant IN ('Z03:L','Z03:LK','Z03:H','Z09:E','Z09:F','Z09:G','Z13:V','Z13:VH','Z13:S','Z18:V','Z18:S')
   OR (v_code='Z09' AND v_variant='B' AND NOT (p_message->>'followsZ04d')::boolean) THEN 'stoppa'
  ELSE 'handlägg' END;
 RETURN jsonb_build_object('rule','NY.68','companyId',p_company_id,'actorRole',v_role,'messageFamily',v_family,'outcome',v_outcome,'enforced',enforced,
  'proceed',v_outcome='tillåt' OR NOT enforced,'status',v_status,'reasonCode',v_reason,'message',v_text,'approvedAt',CASE WHEN v_status='approved' THEN r.portal_status_at END,
  'lapsedAt',lapse_start,'deadlineAt',gridex_ediel_readiness.portal_retest_until_v1(lapse_start),
  'evidenceAfter',CASE WHEN v_status<>'approved' THEN lapsed END,'evidenceReference',r.evidence_reference,'missing',to_jsonb(missing),'differs',gaps->'different','unresolved',gaps->'unresolved');
END $$;

-- Den gemensamma frågan. Avtal, kundportal, API, kundtjänst och Ediel frågar här, ingen räknar själv.
--   p_actor_role  supplier (elhandlare) eller esco (energitjänst). Övriga skrivsätt för samma roller går också.
--   p_action      contract_sign, contract_terminate_by_company, contract_rescind_by_company eller ediel_send.
--   p_message     bara för ediel_send: {"code":"Z09","variant":"B","followsZ04d":true}. Koden är Z03, Z08, Z09, Z13 eller Z18.
-- Ett felaktigt anrop ger ett fel, aldrig ett ja, även när spärren är av. Övriga koder är inga nya affärer och ska inte frågas om;
-- sändningen släpper dem själv i ediel_new_business_message_decision_v1.
CREATE FUNCTION public.company_new_business_decision_v1(p_company_id uuid, p_actor_role text, p_action text, p_message jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_code text:=upper(btrim(p_message->>'code'));
BEGIN
 IF p_action='ediel_send' THEN
  IF v_code IS NULL OR v_code NOT IN ('Z03','Z08','Z09','Z13','Z18') THEN RAISE EXCEPTION 'company_new_business_message_code_invalid' USING ERRCODE='22023'; END IF;
 ELSIF p_action IN ('contract_sign','contract_terminate_by_company','contract_rescind_by_company') THEN
  IF p_message IS NOT NULL THEN RAISE EXCEPTION 'company_new_business_message_not_allowed' USING ERRCODE='22023'; END IF;
 ELSE RAISE EXCEPTION 'company_new_business_action_unknown' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id) THEN RAISE EXCEPTION 'company_new_business_company_unknown' USING ERRCODE='P0002'; END IF;
 RETURN gridex_ediel_readiness.new_business_status_v1(p_company_id,p_actor_role,'PRODAT',p_message||jsonb_build_object('code',v_code));
END $$;

-- Samma fråga för ett färdigt meddelande. Koden, varianten och mottagaren läses i filen som ska sändas.
-- Bara Z03, Z08, Z09, Z13 och Z18 i drift prövas. Kvittenser, UTILTS-ERR och trafik till 91100 går alltid igenom.
--   p_smtp_from   mejlets avsändare, som sändningen vet. NULL: frågan ställs före utskick och svaret säger inget om avsändaren.
CREATE FUNCTION public.ediel_new_business_message_decision_v1(p_company_id uuid, p_message_id uuid, p_smtp_from text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 m public.ediel_messages%rowtype; tokens jsonb; wire_code text; wire_receiver text; wire_sender text; wire_reasons text[]; code text; variant text; follows boolean; roles text[]; candidate text; found_decision jsonb; decision jsonb;
BEGIN
 SELECT x.* INTO m FROM public.ediel_messages x WHERE x.id=p_message_id AND x.company_id=p_company_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'company_new_business_message_unknown' USING ERRCODE='P0002'; END IF;
 -- Kvittenser, UTILTS-ERR, inkommande och testmiljön avgörs på raden. Filen behöver inte läsas.
 IF m.direction<>'outbound' OR m.environment<>'production' OR m.message_family<>'PRODAT' THEN
  RETURN gridex_ediel_readiness.not_new_business_v1(p_company_id,NULL,m.message_family)||jsonb_build_object('messageCode',m.message_code,'variant',NULL);
 END IF;
 IF m.message_standard='edifact' THEN tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload); END IF;
 SELECT max(upper(btrim(t#>>'{elements,1,0}'))) FILTER (WHERE t->>'tag'='BGM'),max(t#>>'{elements,3,0}') FILTER (WHERE t->>'tag'='UNB'),
  max((t#>>'{elements,2,0}')||coalesce(':'||nullif(t#>>'{elements,2,2}',''),'')) FILTER (WHERE t->>'tag'='UNB') INTO wire_code,wire_receiver,wire_sender
 FROM jsonb_array_elements(coalesce(tokens,'[]')) t;
 code:=CASE WHEN wire_code IN ('Z03','Z08','Z09','Z13','Z18') THEN wire_code ELSE upper(btrim(m.message_code)) END;
 -- Övriga PRODAT är inga nya affärer. En tom eller okänd kod är inte en av dem, och prövas.
 IF code IN ('Z01','Z02','Z04','Z05','Z06','Z10','Z14','Z15') OR coalesce(wire_receiver,m.receiver_ediel_id)='91100' THEN
  RETURN gridex_ediel_readiness.not_new_business_v1(p_company_id,NULL,m.message_family)||jsonb_build_object('messageCode',code,'variant',NULL);
 END IF;
 SELECT array_agg(DISTINCT cav.token#>>'{elements,1,0}') INTO wire_reasons FROM jsonb_array_elements(tokens) WITH ORDINALITY cci(token,n)
  JOIN jsonb_array_elements(tokens) WITH ORDINALITY cav(token,n) ON cav.n=cci.n+1
  WHERE cci.token->>'tag'='CCI' AND cci.token#>>'{elements,2,0}'='Z13' AND cav.token->>'tag'='CAV';
 -- Raden används bara när filen saknar transaktionstyp. En okänd typ, eller flera olika, ger ingen variant.
 variant:=CASE WHEN wire_reasons IS NULL THEN CASE WHEN split_part(m.rule_profile_key,':',2)=code THEN nullif(split_part(m.rule_profile_key,':',3),'') END
  WHEN cardinality(wire_reasons)=1 THEN CASE wire_reasons[1] WHEN 'Z22' THEN 'L' WHEN 'Z23' THEN 'LK' WHEN 'Z24' THEN 'C' WHEN 'Z25' THEN 'H' WHEN 'Z27' THEN 'B' WHEN 'Z70' THEN 'D'
   WHEN 'E34' THEN 'E' WHEN 'E64' THEN 'F' WHEN 'E32' THEN 'G' WHEN 'S17' THEN 'V' WHEN 'S18' THEN 'VH' WHEN 'S19' THEN 'S' END END;
 IF code='Z09' AND variant='B' AND m.metering_point_id IS NOT NULL THEN
  -- NULL: det går inte att avgöra. En Z04D saknar kopplad mätpunkt, eller en Z04 saknar både variant på raden och läsbar fil.
  SELECT CASE WHEN bool_or(x.linked AND x.is_d) THEN true WHEN bool_or(x.is_d IS NOT FALSE) THEN NULL ELSE false END INTO follows FROM (
   SELECT i.metering_point_id IS NOT NULL AS linked,CASE WHEN i.rule_profile_key LIKE 'PRODAT:Z04:D:%' OR w.reasons ? 'Z70' THEN true
     WHEN i.rule_profile_key LIKE 'PRODAT:Z04:_%:%' OR w.reasons ?| ARRAY['Z22','Z23','Z24','Z25','Z27'] THEN false END AS is_d
   FROM public.ediel_messages i CROSS JOIN LATERAL (SELECT coalesce(jsonb_agg(t#>>'{elements,1,0}') FILTER (WHERE t->>'tag'='CAV'),'[]') AS reasons
     FROM jsonb_array_elements(coalesce(gridex_utilts_binding.wire_tokens_v1(i.raw_payload),'[]')) t) w
   WHERE i.company_id=p_company_id AND i.environment='production' AND i.direction='inbound' AND i.message_family='PRODAT' AND i.message_code='Z04'
    AND (i.metering_point_id=m.metering_point_id OR i.metering_point_id IS NULL)) x;
 END IF;
 -- Z03, Z08 och Z09 hör till elhandlaren. Z13 och Z18 har samma kod i båda rollerna; adressen i filen skiljer dem åt.
 roles:=CASE WHEN code IN ('Z03','Z08','Z09') OR m.application_reference LIKE '23-DDQ-%' THEN ARRAY['supplier'] WHEN m.application_reference LIKE '23-DGI-%' THEN ARRAY['esco'] END;
 IF roles IS NULL THEN
  SELECT array_agg(DISTINCT gridex_ediel_readiness.new_business_role_v1(t.role_code)) INTO roles FROM public.tenant_actor_roles t WHERE t.company_id=p_company_id AND t.environment='production'
   AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now()) AND gridex_ediel_readiness.new_business_role_v1(t.role_code) IS NOT NULL;
 END IF;
 -- Går rollen inte att avgöra måste alla bolagets roller vara godkända.
 FOREACH candidate IN ARRAY coalesce(roles,ARRAY['supplier']) LOOP
  found_decision:=gridex_ediel_readiness.new_business_status_v1(p_company_id,candidate,'PRODAT',jsonb_build_object('code',code,'variant',variant,'followsZ04d',follows,'unbSender',wire_sender,'smtpFrom',p_smtp_from));
  IF decision IS NULL OR decision->>'outcome'='tillåt' THEN decision:=found_decision; END IF;
 END LOOP;
 RETURN decision||jsonb_build_object('messageCode',code,'variant',variant);
END $$;

-- Sista kontrollen före utskick. Gör ingenting när spärren är av. En avsändare som saknas (NULL) stoppar en ny affär.
CREATE FUNCTION gridex_ediel_readiness.require_new_business_v1(p_company_id uuid, p_message_id uuid, p_smtp_from text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE d jsonb;
BEGIN
 IF NOT gridex_ediel_readiness.new_business_gate_enabled_v1() THEN RETURN; END IF;
 -- Trafik som inte är en ny affär passerar utan att låsa registret.
 IF public.ediel_new_business_message_decision_v1(p_company_id,p_message_id)->>'reasonCode'='not_new_business' THEN RETURN; END IF;
 -- En pågående ändring av samma bolag blir klar före prövningen.
 PERFORM FROM public.ediel_agt_readiness r WHERE r.company_id=p_company_id FOR SHARE;
 d:=public.ediel_new_business_message_decision_v1(p_company_id,p_message_id,coalesce(p_smtp_from,''));
 IF d->'proceed'='true'::jsonb THEN RETURN; END IF;
 RAISE EXCEPTION USING ERRCODE='GX168',MESSAGE=CASE d->>'outcome' WHEN 'handlägg' THEN 'ediel_new_business_handler_required' ELSE 'ediel_new_business_stopped' END,
  DETAIL=jsonb_build_object('reasonCode',d->'reasonCode','status',d->'status','lapsedAt',d->'lapsedAt','deadlineAt',d->'deadlineAt')::text,HINT=d->>'message';
END $$;

-- Prövningen sker efter alla befintliga kontroller, vid både reservation och start. Inget av dem försvagas.
-- Mejlets avsändare finns i anropet vid reservationen. Vid starten läses den från det sparade försöket.
ALTER FUNCTION gridex_ediel_transport.mutate_v1(jsonb) RENAME TO mutate_before_new_business_v1;
CREATE FUNCTION gridex_ediel_transport.mutate_v1(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE r jsonb;
BEGIN
 r:=gridex_ediel_transport.mutate_before_new_business_v1(p_input);
 IF p_input->>'action' IN ('prepare','enter') AND r->>'proceed'='true' THEN
  PERFORM gridex_ediel_readiness.require_new_business_v1((p_input->>'companyId')::uuid,(p_input->>'messageId')::uuid,CASE p_input->>'action' WHEN 'prepare' THEN p_input#>>'{binding,from}'
   ELSE (SELECT a.binding->>'from' FROM gridex_ediel_transport.attempts a WHERE a.id=(p_input->>'attemptId')::uuid AND a.message_id=(p_input->>'messageId')::uuid AND a.company_id=(p_input->>'companyId')::uuid) END);
 END IF;
 RETURN r;
END $$;
-- Z08 har en egen sändningsväg och behöver samma kontroll.
ALTER FUNCTION gridex_outbound_dispatch.mutate_v1(jsonb) RENAME TO mutate_before_new_business_v1;
CREATE FUNCTION gridex_outbound_dispatch.mutate_v1(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE r jsonb;
BEGIN
 r:=gridex_outbound_dispatch.mutate_before_new_business_v1(p_input);
 IF p_input->>'action' IN ('prepare','enter') AND r->>'proceed'='true' THEN
  PERFORM gridex_ediel_readiness.require_new_business_v1((p_input->>'companyId')::uuid,(p_input->>'messageId')::uuid,CASE p_input->>'action' WHEN 'prepare' THEN p_input#>>'{binding,from}'
   ELSE (SELECT a.binding->>'from' FROM gridex_outbound_dispatch.attempts a WHERE a.id=(p_input->>'attemptId')::uuid AND a.message_id=(p_input->>'messageId')::uuid AND a.company_id=(p_input->>'companyId')::uuid) END);
 END IF;
 RETURN r;
END $$;

-- Raden i loggen: status, bevis och personer, men inga kontaktuppgifter.
CREATE FUNCTION gridex_ediel_readiness.portal_status_log_v1(r public.ediel_agt_readiness) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT jsonb_build_object('actorRole',r.actor_role,'messageFamily',r.message_family,'portalStatus',r.portal_status,'portalStatusAt',r.portal_status_at,'evidenceReference',r.evidence_reference,
  'evidence',gridex_ediel_readiness.portal_evidence_identity_v1(r),'registeredBy',r.evidence_registered_by,'registeredAt',r.evidence_registered_at,
  'approvedBy',r.evidence_approved_by,'approvedAt',r.evidence_approved_at,'needsRetest',r.needs_retest,'invalidatedAt',r.invalidated_at)
$$;

-- Person 1 registrerar vad Edielportalen visar. Under test och Ej godkänd gäller direkt. Godkänd gäller först när person 2 har godkänt.
CREATE FUNCTION public.ediel_register_portal_status_v1(p_company_id uuid, p_actor_user_id uuid, p_actor_role text, p_message_family text, p_evidence jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 v_role text:=gridex_ediel_readiness.new_business_role_v1(p_actor_role); v_status text:=p_evidence->>'portalStatus'; v_at timestamptz; v_reference text:=nullif(btrim(p_evidence->>'evidenceReference'),'');
 given jsonb; present jsonb; gaps jsonb; r public.ediel_agt_readiness%rowtype; v_id uuid;
BEGIN
 IF p_company_id IS NULL OR NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id)
   OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'ediel_testing.write'),false) THEN
  RAISE EXCEPTION 'ediel_portal_status_forbidden' USING ERRCODE='42501';
 END IF;
 IF v_role IS NULL OR p_message_family IS NULL OR p_message_family NOT IN ('PRODAT','UTILTS') OR v_status IS NULL OR v_status NOT IN ('approved','under_test','not_approved')
  OR nullif(btrim(p_evidence->>'portalStatusAt'),'') IS NULL OR NOT EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id) THEN
  RAISE EXCEPTION 'ediel_portal_status_input_invalid' USING ERRCODE='22023';
 END IF;
 BEGIN v_at:=(p_evidence->>'portalStatusAt')::timestamptz;EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'ediel_portal_status_input_invalid' USING ERRCODE='22023'; END;
 IF NOT isfinite(v_at) OR v_at>clock_timestamp() THEN RAISE EXCEPTION 'ediel_portal_status_date_in_future' USING ERRCODE='22023'; END IF;
 IF v_reference IS NULL AND v_status='approved' THEN RAISE EXCEPTION 'ediel_portal_evidence_required' USING ERRCODE='22023'; END IF;
 SELECT jsonb_object_agg(k,CASE k WHEN 'edielAddress' THEN lower(nullif(btrim(p_evidence->>k),'')) ELSE nullif(btrim(p_evidence->>k),'') END) INTO given
  FROM unnest(ARRAY['legalEdielId','unbEdielId','transportAgentEdielId','edielAddress','systemName','systemVersion']) k;

 -- En schemalagd ändring som har börjat gälla noteras först. Annars kunde ett äldre bevis godtas.
 PERFORM gridex_ediel_readiness.reconcile_portal_identity_v1(p_company_id,false);
 -- Raden skapas en gång och låses sedan. Bolagets andra roller och meddelandetyper rörs inte.
 INSERT INTO public.ediel_agt_readiness(company_id,actor_role,message_family,created_by) SELECT p_company_id,v_role,p_message_family,p_actor_user_id
  WHERE NOT EXISTS(SELECT FROM public.ediel_agt_readiness x WHERE x.company_id=p_company_id AND x.message_family=p_message_family AND gridex_ediel_readiness.new_business_role_v1(x.actor_role)=v_role)
  ON CONFLICT (company_id,actor_role,message_family) DO NOTHING;
 SELECT x.* INTO STRICT r FROM public.ediel_agt_readiness x WHERE x.company_id=p_company_id AND x.message_family=p_message_family AND gridex_ediel_readiness.new_business_role_v1(x.actor_role)=v_role
  ORDER BY (x.portal_status IS NOT NULL) DESC,(x.actor_role=v_role) DESC,x.id LIMIT 1 FOR UPDATE;
 IF v_at<r.portal_status_at THEN RAISE EXCEPTION 'ediel_portal_status_older_than_registered' USING ERRCODE='23514'; END IF;
 present:=gridex_ediel_readiness.current_portal_identity_v1(p_company_id,r.actor_role,p_message_family);
 IF v_status='approved' THEN
  IF gridex_ediel_readiness.new_business_status_v1(p_company_id,v_role,p_message_family)->>'outcome'='tillåt' THEN RAISE EXCEPTION 'ediel_portal_status_already_approved' USING ERRCODE='23514'; END IF;
  gaps:=gridex_ediel_readiness.portal_identity_gaps_v1(given,present);
  IF jsonb_array_length(gaps->'unresolved')>0 THEN RAISE EXCEPTION 'ediel_portal_identity_unresolved' USING ERRCODE='23514',DETAIL=(gaps->'unresolved')::text; END IF;
  IF jsonb_array_length(gaps->'different')>0 THEN RAISE EXCEPTION 'ediel_portal_evidence_identity_mismatch' USING ERRCODE='23514',DETAIL=(gaps->'different')::text; END IF;
  IF v_at<=gridex_ediel_readiness.last_portal_lapse_v1(p_company_id,v_role,p_message_family) THEN RAISE EXCEPTION 'ediel_portal_evidence_older_than_change' USING ERRCODE='23514'; END IF;
 END IF;
 BEGIN
  UPDATE public.ediel_agt_readiness x SET portal_status=v_status,portal_status_at=v_at,evidence_reference=v_reference,portal_legal_ediel_id=given->>'legalEdielId',
   portal_unb_ediel_id=given->>'unbEdielId',portal_transport_agent_ediel_id=given->>'transportAgentEdielId',portal_ediel_address=given->>'edielAddress',
   portal_system_name=given->>'systemName',portal_system_version=given->>'systemVersion',evidence_registered_by=p_actor_user_id,evidence_registered_at=clock_timestamp(),
   previously_approved_at=coalesce(x.evidence_approved_at,x.previously_approved_at),evidence_approved_by=NULL,evidence_approved_at=NULL,
   identity_snapshot=x.identity_snapshot||present,updated_by=p_actor_user_id,updated_at=clock_timestamp()
  WHERE x.id=r.id;
 EXCEPTION WHEN exclusion_violation THEN RAISE EXCEPTION 'ediel_portal_evidence_belongs_to_other_company' USING ERRCODE='23514'; END;
 v_id:=r.id;
 IF v_status<>'approved' THEN
  INSERT INTO public.ediel_retest_invalidations(company_id,actor_role,message_family,source_type,source_id,reason,created_by,created_at)
  VALUES(p_company_id,r.actor_role,p_message_family,'portal_status_change',v_id,CASE v_status WHEN 'under_test' THEN 'Edielportalen visar Under test.' ELSE 'Edielportalen visar Ej godkänd.' END,p_actor_user_id,v_at);
 END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
 SELECT p_company_id,p_actor_user_id,'ediel_agt_readiness',v_id::text,'ediel_portal_status_registered',gridex_ediel_readiness.portal_status_log_v1(r),gridex_ediel_readiness.portal_status_log_v1(x),jsonb_build_object('rule','NY.68')
 FROM public.ediel_agt_readiness x WHERE x.id=v_id;
 RETURN gridex_ediel_readiness.new_business_status_v1(p_company_id,v_role,p_message_family);
END $$;

-- Person 2 godkänner det bevis som visades. Har beviset bytts sedan dess nekas godkännandet.
CREATE FUNCTION public.ediel_approve_portal_status_v1(p_company_id uuid, p_actor_user_id uuid, p_actor_role text, p_message_family text, p_evidence_registered_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_role text:=gridex_ediel_readiness.new_business_role_v1(p_actor_role); r public.ediel_agt_readiness%rowtype; gaps jsonb; present jsonb;
BEGIN
 IF p_company_id IS NULL OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'ediel_testing.attest') IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_portal_status_forbidden' USING ERRCODE='42501';
 END IF;
 PERFORM gridex_ediel_readiness.reconcile_portal_identity_v1(p_company_id,false);
 SELECT x.* INTO r FROM public.ediel_agt_readiness x WHERE x.company_id=p_company_id AND x.message_family=p_message_family AND x.portal_status IS NOT NULL
  AND gridex_ediel_readiness.new_business_role_v1(x.actor_role)=v_role ORDER BY (x.actor_role=v_role) DESC,x.id LIMIT 1 FOR UPDATE;
 IF NOT FOUND OR r.portal_status<>'approved' OR r.evidence_approved_by IS NOT NULL OR r.evidence_registered_at IS DISTINCT FROM p_evidence_registered_at THEN
  RAISE EXCEPTION 'ediel_portal_status_nothing_to_approve' USING ERRCODE='23514';
 END IF;
 IF r.evidence_registered_by=p_actor_user_id THEN RAISE EXCEPTION 'ediel_portal_approval_requires_second_person' USING ERRCODE='23514'; END IF;
 present:=gridex_ediel_readiness.current_portal_identity_v1(p_company_id,r.actor_role,p_message_family);
 gaps:=gridex_ediel_readiness.portal_identity_gaps_v1(gridex_ediel_readiness.portal_evidence_identity_v1(r),present);
 IF jsonb_array_length(gaps->'unresolved')>0 THEN RAISE EXCEPTION 'ediel_portal_identity_unresolved' USING ERRCODE='23514',DETAIL=(gaps->'unresolved')::text; END IF;
 IF jsonb_array_length(gaps->'different')>0 THEN RAISE EXCEPTION 'ediel_portal_evidence_identity_mismatch' USING ERRCODE='23514',DETAIL=(gaps->'different')::text; END IF;
 UPDATE public.ediel_agt_readiness x SET evidence_approved_by=p_actor_user_id,evidence_approved_at=clock_timestamp(),needs_retest=false,retest_reason=NULL,invalidated_at=NULL,
  invalidated_by=NULL,invalidation_source=NULL,identity_snapshot=x.identity_snapshot||present,updated_by=p_actor_user_id,updated_at=clock_timestamp()
 WHERE x.id=r.id;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
 SELECT p_company_id,p_actor_user_id,'ediel_agt_readiness',r.id::text,'ediel_portal_status_approved',gridex_ediel_readiness.portal_status_log_v1(r),
  gridex_ediel_readiness.portal_status_log_v1(x),jsonb_build_object('rule','NY.68') FROM public.ediel_agt_readiness x WHERE x.id=r.id;
 RETURN gridex_ediel_readiness.new_business_status_v1(p_company_id,v_role,p_message_family);
END $$;

-- System och version som de står i Edielportalen. Den första registreringen är ingen ändring.
-- En senare ändring sätter Under test för alla bolag som har ett bevis för meddelandetypen.
CREATE FUNCTION public.ediel_save_portal_system_v1(p_actor_user_id uuid, p_message_family text, p_system_name text, p_system_version text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_name text:=nullif(btrim(p_system_name),''); v_version text:=nullif(btrim(p_system_version),''); s public.ediel_new_business_gate_settings%rowtype; before_name text; before_version text; affected integer;
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_new_business_gate_forbidden' USING ERRCODE='42501'; END IF;
 IF p_message_family IS NULL OR p_message_family NOT IN ('PRODAT','UTILTS') OR v_name IS NULL OR v_version IS NULL OR length(v_name)>200 OR length(v_version)>100 THEN
  RAISE EXCEPTION 'ediel_portal_system_invalid' USING ERRCODE='22023';
 END IF;
 SELECT * INTO STRICT s FROM public.ediel_new_business_gate_settings FOR UPDATE;
 before_name:=CASE p_message_family WHEN 'PRODAT' THEN s.prodat_system_name ELSE s.utilts_system_name END;
 before_version:=CASE p_message_family WHEN 'PRODAT' THEN s.prodat_system_version ELSE s.utilts_system_version END;
 IF (before_name,before_version) IS NOT DISTINCT FROM (v_name,v_version) THEN RETURN 0; END IF;
 UPDATE public.ediel_new_business_gate_settings SET system_changed_by=p_actor_user_id,system_changed_at=clock_timestamp(),
  prodat_system_name=CASE p_message_family WHEN 'PRODAT' THEN v_name ELSE prodat_system_name END,prodat_system_version=CASE p_message_family WHEN 'PRODAT' THEN v_version ELSE prodat_system_version END,
  utilts_system_name=CASE p_message_family WHEN 'UTILTS' THEN v_name ELSE utilts_system_name END,utilts_system_version=CASE p_message_family WHEN 'UTILTS' THEN v_version ELSE utilts_system_version END;
 affected:=gridex_ediel_readiness.reconcile_portal_identity_v1(NULL,true);
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
 VALUES(NULL,p_actor_user_id,'ediel_new_business_gate_settings','platform','ediel_portal_system_saved',jsonb_build_object('messageFamily',p_message_family,'systemName',before_name,'systemVersion',before_version),
  jsonb_build_object('messageFamily',p_message_family,'systemName',v_name,'systemVersion',v_version),jsonb_build_object('rule','NY.68','putUnderTest',affected));
 RETURN affected;
END $$;

-- Aktiva bolag med en marknadsroll i drift, och deras svar per roll.
CREATE FUNCTION gridex_ediel_readiness.new_business_companies_v1() RETURNS TABLE(company_id uuid, company_name text, actor_role text, decision jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT c.id,c.name,x.role,gridex_ediel_readiness.new_business_status_v1(c.id,x.role,'PRODAT') FROM public.companies c
 CROSS JOIN LATERAL (SELECT DISTINCT gridex_ediel_readiness.new_business_role_v1(t.role_code) AS role FROM public.tenant_actor_roles t WHERE t.company_id=c.id AND t.environment='production'
   AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now())
  UNION SELECT 'supplier' WHERE NOT EXISTS(SELECT FROM public.tenant_actor_roles t WHERE t.company_id=c.id AND t.environment='production' AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now()))
   AND EXISTS(SELECT FROM public.tenant_ediel_profiles p WHERE p.company_id=c.id AND p.environment='production' AND p.is_enabled AND p.valid_to IS NULL)) x
 WHERE c.status='active' AND coalesce(c.is_active,true) AND c.archived_at IS NULL AND x.role IS NOT NULL
$$;

-- Slår på eller av spärren. Påslag nekas tills administratören har bekräftat varje bolag som då stoppas.
CREATE FUNCTION public.ediel_set_new_business_gate_v1(p_actor_user_id uuid, p_enabled boolean, p_acknowledged_company_ids uuid[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_reason text:=nullif(btrim(p_reason),''); before_enabled boolean; stopped jsonb; unseen jsonb;
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_new_business_gate_forbidden' USING ERRCODE='42501'; END IF;
 IF p_enabled IS NULL OR v_reason IS NULL OR length(v_reason)<5 OR length(v_reason)>500 THEN RAISE EXCEPTION 'ediel_new_business_gate_reason_required' USING ERRCODE='22023'; END IF;
 SELECT s.enforcement_enabled INTO STRICT before_enabled FROM public.ediel_new_business_gate_settings s FOR UPDATE;
 SELECT coalesce(jsonb_agg(jsonb_build_object('companyId',x.company_id,'companyName',x.company_name,'actorRole',x.actor_role,'reasonCode',x.decision->>'reasonCode') ORDER BY x.company_name,x.actor_role),'[]'),
  coalesce(jsonb_agg(DISTINCT x.company_id) FILTER (WHERE x.company_id<>ALL(coalesce(p_acknowledged_company_ids,ARRAY[]::uuid[]))),'[]') INTO stopped,unseen
 FROM gridex_ediel_readiness.new_business_companies_v1() x WHERE x.decision->>'outcome'<>'tillåt';
 IF p_enabled AND jsonb_array_length(unseen)>0 THEN
  RAISE EXCEPTION 'ediel_new_business_gate_unacknowledged_companies' USING ERRCODE='23514',DETAIL=unseen::text;
 END IF;
 UPDATE public.ediel_new_business_gate_settings SET enforcement_enabled=p_enabled,enforcement_changed_by=p_actor_user_id,enforcement_changed_at=clock_timestamp(),enforcement_reason=v_reason;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
 VALUES(NULL,p_actor_user_id,'ediel_new_business_gate_settings','platform',CASE WHEN p_enabled THEN 'ediel_new_business_gate_enabled' ELSE 'ediel_new_business_gate_disabled' END,
  jsonb_build_object('enforcementEnabled',before_enabled),jsonb_build_object('enforcementEnabled',p_enabled,'reason',v_reason),jsonb_build_object('rule','NY.68','stoppedCompanies',stopped));
 RETURN jsonb_build_object('enforcementEnabled',p_enabled,'stopped',stopped);
END $$;

-- Underlag till adminvyn: spärrens läge, vad som saknas och svaret per bolag, roll och meddelandetyp.
CREATE FUNCTION public.ediel_new_business_overview_v1(p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_new_business_gate_forbidden' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'settings',(SELECT jsonb_build_object('enforcementEnabled',s.enforcement_enabled,'changedAt',s.enforcement_changed_at,'reason',s.enforcement_reason,
    'systems',jsonb_build_object('PRODAT',jsonb_build_object('name',s.prodat_system_name,'version',s.prodat_system_version),'UTILTS',jsonb_build_object('name',s.utilts_system_name,'version',s.utilts_system_version)))
   FROM public.ediel_new_business_gate_settings s),
  'companies',(SELECT coalesce(jsonb_agg(jsonb_build_object('companyId',x.company_id,'companyName',x.company_name,'actorRole',x.actor_role,
     'current',gridex_ediel_readiness.current_portal_identity_v1(x.company_id,x.actor_role,'PRODAT')-'systemName'-'systemVersion'-'takenAt','families',f.items) ORDER BY x.company_name,x.actor_role),'[]')
   FROM gridex_ediel_readiness.new_business_companies_v1() x CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('decision',gridex_ediel_readiness.new_business_status_v1(x.company_id,x.actor_role,fam.family),'portalStatus',r.portal_status,'portalStatusAt',r.portal_status_at,
      'evidenceReference',r.evidence_reference,'evidence',CASE WHEN r.portal_status IS NOT NULL THEN gridex_ediel_readiness.portal_evidence_identity_v1(r) END,
      'registeredBy',r.evidence_registered_by,'registeredByName',(SELECT coalesce(nullif(btrim(u.full_name),''),u.email) FROM public.user_profiles u WHERE u.id=r.evidence_registered_by),'registeredAt',r.evidence_registered_at,
      'approvedBy',r.evidence_approved_by,'approvedByName',(SELECT coalesce(nullif(btrim(u.full_name),''),u.email) FROM public.user_profiles u WHERE u.id=r.evidence_approved_by),'approvedAt',r.evidence_approved_at) ORDER BY fam.family) AS items
    FROM unnest(ARRAY['PRODAT','UTILTS']) fam(family) LEFT JOIN LATERAL (SELECT y.* FROM public.ediel_agt_readiness y WHERE y.company_id=x.company_id AND y.message_family=fam.family
      AND gridex_ediel_readiness.new_business_role_v1(y.actor_role)=x.actor_role ORDER BY (y.portal_status IS NOT NULL) DESC,(y.actor_role=x.actor_role) DESC,y.id LIMIT 1) r ON true) f));
END $$;

-- Rader som redan finns får dagens uppgifter att jämföra med. Inget godkännande skapas.
UPDATE public.ediel_agt_readiness r SET identity_snapshot=gridex_ediel_readiness.current_portal_identity_v1(r.company_id,r.actor_role,r.message_family);

DO $$
DECLARE f regprocedure;
BEGIN
 FOREACH f IN ARRAY ARRAY['gridex_ediel_readiness.new_business_role_v1(text)','gridex_ediel_readiness.current_portal_identity_v1(uuid,text,text,timestamptz)',
  'gridex_ediel_readiness.portal_evidence_identity_v1(public.ediel_agt_readiness)','gridex_ediel_readiness.portal_identity_gaps_v1(jsonb,jsonb)','gridex_ediel_readiness.mail_address_v1(text)','gridex_ediel_readiness.portal_identity_changes_v1(jsonb,jsonb,jsonb)','gridex_ediel_readiness.scheduled_identity_changes_v1(public.ediel_agt_readiness)','gridex_ediel_readiness.is_portal_lapse_source_v1(text)',
  'gridex_ediel_readiness.portal_lapses_v1(uuid,text,text)','gridex_ediel_readiness.last_portal_lapse_v1(uuid,text,text)','gridex_ediel_readiness.portal_retest_until_v1(timestamptz)','gridex_ediel_readiness.guard_portal_status_v1()','gridex_ediel_readiness.apply_portal_lapse_v1()',
  'gridex_ediel_readiness.reconcile_portal_identity_v1(uuid,boolean)','gridex_ediel_readiness.portal_identity_changed_v1()',
  'gridex_ediel_readiness.new_business_gate_enabled_v1()','gridex_ediel_readiness.new_business_status_v1(uuid,text,text,jsonb)','gridex_ediel_readiness.not_new_business_v1(uuid,text,text)','gridex_ediel_readiness.portal_status_log_v1(public.ediel_agt_readiness)','gridex_ediel_readiness.require_new_business_v1(uuid,uuid,text)','gridex_ediel_readiness.new_business_companies_v1()','gridex_ediel_transport.mutate_before_new_business_v1(jsonb)',
  'gridex_outbound_dispatch.mutate_before_new_business_v1(jsonb)']::regprocedure[] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['gridex_ediel_transport.mutate_v1(jsonb)','gridex_outbound_dispatch.mutate_v1(jsonb)','public.company_new_business_decision_v1(uuid,text,text,jsonb)',
  'public.ediel_new_business_message_decision_v1(uuid,uuid,text)','public.ediel_register_portal_status_v1(uuid,uuid,text,text,jsonb)','public.ediel_approve_portal_status_v1(uuid,uuid,text,text,timestamptz)',
  'public.ediel_save_portal_system_v1(uuid,text,text,text)','public.ediel_set_new_business_gate_v1(uuid,boolean,uuid[],text)','public.ediel_new_business_overview_v1(uuid)']::regprocedure[] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END $$;
COMMENT ON FUNCTION public.company_new_business_decision_v1(uuid,text,text,jsonb) IS 'NY.68: får bolaget göra nya affärer? Den gemensamma frågan för Ediel, avtal, kundportal, API och kundtjänst. Använd proceed för att gå vidare, outcome och message för att visa svaret.';

-- The function above reads or changes the wire tokens that decide the message keys, so the ledger of keys from
-- before the reservation is compared again and rebuilt when its fingerprint has changed.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
