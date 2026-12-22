-- R44.5.6 PB.03, NY.53, NY.63: rätta, förnya och återkalla kunduppgifter ur kundens signerade avtal,
-- och intyga utdrag ur PDF-original för Z08H (SV.07).
--
-- 1. En ny godkänd version av kunduppgifterna avslutar den förra från sin egen startdag. Startdagen
--    får vara samma eller senare än den förras. Raderna ändras aldrig; vilken som gäller räknas ut.
-- 2. En person kan återkalla en version. Det stoppar bara. En äldre version börjar aldrig gälla igen;
--    det krävs en ny version som två personer har registrerat och godkänt efter återkallelsen.
-- 3. Nätägaren i en leverans prövas mot varje riktning för sig, så att ett byte av balansansvarig för
--    produktion inte stoppar förbrukning och tvärtom.
--
-- 4. Z08H: utdraget ur en PDF måste alltid intygas med sida av granskaren, och sidan får inte vara
--    högre än filens sidantal när det går att läsa säkert. Textfiler prövas maskinellt som förut.
--
-- Uppgifter som har lagts in utan arkiverat original och granskning får som förut inte överlappa.
-- Inget sänds härifrån.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Vilken version av kunduppgifterna som gäller
-- ---------------------------------------------------------------------------

-- Senaste startdag avgör, och vid samma startdag den som godkändes sist. Är en version som skulle ha gått
-- före återkallad efter att den här godkändes gäller ingen: svaret är tomt tills en ny version är godkänd.
CREATE FUNCTION gridex_customer_masterdata.declaration_at_v1(c uuid, customer uuid, env text, at timestamptz)
RETURNS gridex_customer_masterdata.signed_declarations LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT latest.* FROM (
    SELECT d.* FROM gridex_customer_masterdata.signed_declarations d
    WHERE d.company_id = c AND d.customer_id = customer AND d.environment = env AND d.approved_at <= statement_timestamp() AND d.valid_from <= at
      AND NOT EXISTS (SELECT FROM gridex_customer_masterdata.revocations r WHERE r.declaration_id = d.id)
    ORDER BY d.valid_from DESC, d.approved_at DESC LIMIT 1) latest
  WHERE NOT EXISTS (SELECT FROM gridex_customer_masterdata.signed_declarations w
    JOIN gridex_customer_masterdata.revocations r ON r.declaration_id = w.id
    WHERE w.company_id = c AND w.customer_id = customer AND w.environment = env AND w.valid_from <= at
      AND (w.valid_from, w.approved_at) > (latest.valid_from, latest.approved_at) AND r.revoked_at >= latest.approved_at)
$$;

-- Dagen då en senare godkänd version tar över. NULL när ingen gör det.
CREATE FUNCTION gridex_customer_masterdata.replaced_from_v1(p_declaration uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT min(n.valid_from) FROM gridex_customer_masterdata.signed_declarations d
  JOIN gridex_customer_masterdata.signed_declarations n ON (n.company_id, n.customer_id, n.environment) = (d.company_id, d.customer_id, d.environment)
    AND (n.valid_from, n.approved_at) > (d.valid_from, d.approved_at) AND (d.valid_to IS NULL OR n.valid_from < d.valid_to)
  WHERE d.id = p_declaration
    AND NOT EXISTS (SELECT FROM gridex_customer_masterdata.revocations r WHERE r.declaration_id = n.id AND r.revoked_at < d.approved_at)
$$;

-- Bara en version som har arkiverats och granskats av två personer får ta över från en annan,
-- och då från samma eller en senare startdag. Allt annat överlapp avvisas som förut.
CREATE OR REPLACE FUNCTION gridex_customer_masterdata.reject_overlapping_declaration_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  reviewed boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'customer-masterdata:' || NEW.company_id::text || ':' || NEW.customer_id::text,
    0
  ));

  -- A tuple write serializes snapshots that predate a competing declaration.
  INSERT INTO gridex_customer_masterdata.declaration_write_scopes(company_id,customer_id,environment)
    VALUES (NEW.company_id,NEW.customer_id,NEW.environment)
  ON CONFLICT (company_id,customer_id,environment) DO UPDATE
    SET environment = EXCLUDED.environment;

  reviewed := EXISTS (
    SELECT FROM gridex_contract_source_intake.artifacts a
    WHERE a.target_id = NEW.id AND a.company_id = NEW.company_id AND a.kind = 'masterdata_declaration'
  );

  IF EXISTS (
    SELECT 1
    FROM gridex_customer_masterdata.signed_declarations existing
    WHERE (existing.company_id, existing.customer_id, existing.environment) =
      (NEW.company_id, NEW.customer_id, NEW.environment)
      AND tstzrange(existing.valid_from, existing.valid_to, '[)') &&
          tstzrange(NEW.valid_from, NEW.valid_to, '[)')
      AND NOT (reviewed AND (NEW.valid_from, NEW.approved_at) > (existing.valid_from, existing.approved_at))
      AND NOT EXISTS (
        SELECT 1
        FROM gridex_customer_masterdata.revocations revocation
        WHERE revocation.declaration_id = existing.id
      )
  ) THEN
    RAISE EXCEPTION 'customer_masterdata_declaration_validity_overlaps'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION gridex_customer_masterdata.basis_v1(c uuid, customer uuid, actor uuid, at timestamp with time zone, env text, phase text, observed timestamp with time zone DEFAULT statement_timestamp(), expected_sources jsonb DEFAULT NULL::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE person public.customers%rowtype;address public.customer_addresses%rowtype;declaration gridex_customer_masterdata.signed_declarations%rowtype;contract public.customer_contracts%rowtype;identity jsonb;masterdata jsonb;life jsonb;source_kind text;source_reference text;source_digest text;source jsonb;day date;name text;source_ids jsonb;revoked boolean:=false;BEGIN PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 PERFORM gridex_customer_life_events.require_actor_v1(c,actor,phase);
 IF at IS NULL OR observed IS NULL OR NOT isfinite(at) OR NOT isfinite(observed) OR observed>statement_timestamp() OR (env IS NOT NULL AND (env IN('test','production')) IS NOT TRUE) THEN RAISE EXCEPTION 'customer_masterdata_scope_required';END IF;
 -- All immutable customer-event sources precede mutable customer/address locks.
 SELECT coalesce(jsonb_agg(id ORDER BY id),'[]') INTO source_ids FROM(SELECT DISTINCT source_message_id id FROM gridex_customer_life_events.customer_versions WHERE company_id=c AND customer_id=customer) ids;
 PERFORM m.id FROM public.ediel_messages m WHERE m.company_id=c AND m.id IN(SELECT value::uuid FROM jsonb_array_elements_text(coalesce(expected_sources,source_ids))) ORDER BY m.id FOR UPDATE;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('customer-masterdata:'||c::text||':'||customer::text,0));
 PERFORM ct.id FROM public.customer_contracts ct WHERE ct.company_id=c AND ct.id IN(SELECT d.contract_id FROM gridex_customer_masterdata.signed_declarations d WHERE d.company_id=c AND d.customer_id=customer AND (env IS NULL OR d.environment=env)) ORDER BY ct.id FOR SHARE;
 SELECT * INTO person FROM public.customers WHERE id=customer AND company_id=c FOR UPDATE;
 IF coalesce(expected_sources,source_ids) IS DISTINCT FROM(SELECT coalesce(jsonb_agg(id ORDER BY id),'[]') FROM(SELECT DISTINCT source_message_id id FROM gridex_customer_life_events.customer_versions WHERE company_id=c AND customer_id=customer) ids) THEN RAISE EXCEPTION 'customer_masterdata_source_epoch_changed' USING ERRCODE='40001';END IF;
 IF person.id IS NULL THEN RAISE EXCEPTION 'customer_masterdata_tenant_required' USING ERRCODE='42501';END IF;
 life:=public.ediel_customer_life_event_export_at_v1(c,customer,actor,at);
 day:=(at AT TIME ZONE 'Etc/GMT-1')::date;
 -- Future-only E effects have not altered today's observed customer/address.
 -- This current-day source is not a reconstruction of an earlier unknown day.
 IF life->>'status'='held' THEN
  IF day=(observed AT TIME ZONE 'Etc/GMT-1')::date AND NOT EXISTS(SELECT FROM gridex_customer_life_events.customer_versions v WHERE v.company_id=c AND v.customer_id=customer AND v.effective_at<=at) THEN life:=NULL;
  ELSE RETURN life;END IF;
 END IF;
 -- A mutable identity without its own dated source is observed current data,
 -- not a statement about a different historical/future market day.
 IF day=(observed AT TIME ZONE 'Etc/GMT-1')::date THEN
  PERFORM id FROM public.customer_addresses WHERE company_id=c AND customer_id=customer AND type='registered' ORDER BY id FOR SHARE;
  IF (SELECT count(*) FROM public.customer_addresses a WHERE a.company_id=c AND a.customer_id=customer AND a.type='registered' AND a.is_active IS TRUE AND (a.moved_in_at IS NULL OR a.moved_in_at<=day) AND (a.moved_out_at IS NULL OR day<a.moved_out_at))>1 THEN RETURN jsonb_build_object('status','held','missing',ARRAY['unique_owned_registered_customer_address']);END IF;
  SELECT * INTO address FROM public.customer_addresses a WHERE a.company_id=c AND a.customer_id=customer AND a.type='registered' AND a.is_active IS TRUE AND (a.moved_in_at IS NULL OR a.moved_in_at<=day) AND (a.moved_out_at IS NULL OR day<a.moved_out_at);
  IF address.id IS NOT NULL THEN
   identity:=CASE WHEN nullif(person.org_number,'') IS NOT NULL THEN jsonb_build_object('id',person.org_number,'qualifier','SE1','agency','260') WHEN nullif(person.personal_number,'') IS NOT NULL THEN jsonb_build_object('id',person.personal_number,'qualifier','SE2','agency','260') END;
   name:=coalesce(nullif(person.company_name,''),nullif(person.full_name,''),nullif(person.name,''));
   masterdata:=jsonb_build_object('nameParts',CASE WHEN length(name)<=35 THEN jsonb_build_array(name) WHEN length(name)<=70 THEN jsonb_build_array(substr(name,1,35),substr(name,36)) ELSE '[]'::jsonb END,'streetParts',CASE WHEN nullif(address.street_2,'') IS NULL THEN jsonb_build_array(coalesce(address.street_1,'')) ELSE jsonb_build_array(coalesce(address.street_1,''),address.street_2) END,'postalCode',address.postal_code,'city',address.city,'country',address.country);
   source_kind:='registered_customer_address';source_reference:=address.id::text;
   source:=jsonb_build_object('customer',jsonb_build_object('id',person.id,'org_number',person.org_number,'personal_number',person.personal_number,'company_name',person.company_name,'full_name',person.full_name,'name',person.name),'address',to_jsonb(address));
  END IF;
 END IF;
 IF masterdata IS NULL OR gridex_customer_masterdata.identity_v1(identity) IS NOT TRUE OR gridex_customer_masterdata.literal_masterdata_v1(masterdata) IS NOT TRUE THEN
  IF env IS NOT NULL THEN
   PERFORM id FROM gridex_customer_masterdata.signed_declarations d WHERE d.company_id=c AND d.customer_id=customer AND d.environment=env ORDER BY id FOR SHARE;
   -- Den senast godkända versionen gäller från sin startdag. En återkallad eller utgången version lämnar aldrig över till en äldre.
   declaration:=gridex_customer_masterdata.declaration_at_v1(c,customer,env,at);
   IF declaration.valid_to<=at THEN declaration:=NULL;END IF;
   revoked:=declaration.id IS NULL AND EXISTS(SELECT FROM gridex_customer_masterdata.signed_declarations d JOIN gridex_customer_masterdata.revocations r ON r.declaration_id=d.id WHERE d.company_id=c AND d.customer_id=customer AND d.environment=env AND d.valid_from<=at AND (d.valid_to IS NULL OR at<d.valid_to));
   IF declaration.id IS NOT NULL THEN
    SELECT * INTO contract FROM public.customer_contracts WHERE id=declaration.contract_id AND company_id=c FOR SHARE;
    IF contract.id IS NULL OR contract.customer_id IS DISTINCT FROM customer OR (contract.status IN('signed','active')) IS NOT TRUE OR contract.signed_at IS NULL OR contract.signed_version IS DISTINCT FROM declaration.contract_revision OR contract.document_sha256 IS DISTINCT FROM declaration.agreement_sha256 OR gridex_received_sources.production_contract_hash_v1(contract) IS DISTINCT FROM declaration.contract_hash THEN RETURN jsonb_build_object('status','held','missing',ARRAY['same_authentic_signed_masterdata_customer_contract']);END IF;
    IF gridex_ediel_retention.contract_copy_source_current_v1(c,'gridex_customer_masterdata','signed_declarations',declaration.id) IS NOT TRUE THEN RETURN jsonb_build_object('status','held','missing',ARRAY['current_unpurged_signed_masterdata_originals']);END IF; identity:=declaration.customer_identity;masterdata:=declaration.end_user_masterdata;source_kind:='signed_contract_masterdata';source_reference:=declaration.source_reference;source:=to_jsonb(declaration);
   END IF;
  END IF;
 END IF;
 -- E owns each changed field. Its qualified effective projection overlays the
 -- end-user source, without ever falling back field-by-field to IT/IV.
 IF life->>'status'='authorized' AND (life->>'effectiveVersionCount')::integer>0 THEN
  IF life#>>'{customerFields,org_number}' IS NOT NULL THEN identity:=jsonb_build_object('id',life#>>'{customerFields,org_number}','qualifier','SE1','agency','260');ELSIF life#>>'{customerFields,personal_number}' IS NOT NULL THEN identity:=jsonb_build_object('id',life#>>'{customerFields,personal_number}','qualifier','SE2','agency','260');END IF;
  masterdata:=coalesce(masterdata,'{}')||jsonb_strip_nulls(jsonb_build_object('nameParts',life#>'{endUserMasterdata,name}','streetParts',life#>'{endUserMasterdata,street}','postalCode',life#>'{endUserMasterdata,postCode}','city',life#>'{endUserMasterdata,city}','country',life#>'{endUserMasterdata,country}'));
  source:=jsonb_build_object('base',source,'customerHistory',life);source_kind:='confirmed_customer_history';source_reference:=life->>'sourceMessageId';
 END IF;
 -- The projected identity is sent as NAD+UD: SE1 as 10 digits, SE2 as 12 (P 26.A Bil. 4, field 227).
 -- An invalid value becomes null, so identity_v1 holds the projection.
 IF identity IS NOT NULL THEN identity:=jsonb_set(identity,'{id}',coalesce(to_jsonb(public.gridex_normalize_swedish_identity(identity->>'id',CASE identity->>'qualifier' WHEN 'SE1' THEN 'organization' ELSE 'person' END,(statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)),'null'::jsonb));END IF;
 IF gridex_customer_masterdata.identity_v1(identity) IS NOT TRUE OR gridex_customer_masterdata.literal_masterdata_v1(masterdata) IS NOT TRUE THEN RETURN jsonb_build_object('status','held','missing',ARRAY[CASE WHEN revoked THEN 'registered_masterdata_revoked' ELSE 'source_qualified_customer_identity_registered_address_at_requested_time' END]);END IF;
 source_digest:=encode(sha256(convert_to(source::text,'UTF8')),'hex');
 RETURN jsonb_build_object('status','authorized','companyId',c,'customerId',customer,'environment',env,'asOf',at,'sourceKind',source_kind,'sourceReference',source_reference,'sourceDigest',source_digest,'customerIdentity',identity,'endUserMasterdata',masterdata,'sourceProof',jsonb_build_object('rowProof',source,'sourceIds',source_ids));
END$$;

-- ---------------------------------------------------------------------------
-- 2. Återkallelse
-- ---------------------------------------------------------------------------

-- Tar tillbaka ogranskade kunduppgifter eller återkallar godkända. Det stoppar bara; ingen annan version börjar gälla.
CREATE FUNCTION public.ediel_revoke_customer_masterdata_source_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE
  a gridex_contract_source_intake.artifacts%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_reason text := nullif(btrim(p_reason), '');
  v_hash text;
  v_declaration uuid;
  v_at timestamptz;
BEGIN
  -- Tas i samma ordning som granskningen, och tabellen direkt i den starkare formen så att två samtidiga återkallelser väntar på varandra.
  PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
  LOCK TABLE gridex_contract_source_intake.revocations IN SHARE ROW EXCLUSIVE MODE;
  PERFORM gridex_contract_source_intake.actor_v1(p_company_id, p_actor_user_id, 'archive', 'masterdata_declaration', false);
  SELECT * INTO a FROM gridex_contract_source_intake.artifacts x WHERE x.id = p_artifact_id AND x.company_id = p_company_id AND x.kind = 'masterdata_declaration';
  IF a.id IS NULL THEN RAISE EXCEPTION 'contract_intake_artifact_scope_required' USING ERRCODE = 'P0002'; END IF;
  IF v_reason IS NULL OR length(v_reason) > 2000 THEN RAISE EXCEPTION 'contract_intake_revocation_reason_required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_contract FROM public.customer_contracts x WHERE x.id = a.contract_id AND x.company_id = p_company_id FOR UPDATE;
  IF gridex_protected_customers.is_protected_v1(p_company_id, v_contract.customer_id)
     AND public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.protected_identity.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'protected_customer_handler_required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('contract-original-intake:' || p_company_id::text || ':' || a.contract_id::text, 0));
  IF EXISTS (SELECT FROM gridex_contract_source_intake.revocations r WHERE r.target_kind = 'artifact' AND r.target_id = a.id) THEN
    RAISE EXCEPTION 'contract_intake_already_revoked' USING ERRCODE = '55000';
  END IF;
  v_hash := encode(sha256(convert_to(v_reason, 'UTF8')), 'hex');
  SELECT q.target_id INTO v_declaration FROM gridex_contract_source_intake.qualifications q WHERE q.artifact_id = a.id AND q.company_id = p_company_id;
  IF v_declaration IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('customer-masterdata:' || p_company_id::text || ':' || v_contract.customer_id::text, 0));
  END IF;
  -- Tiden tas efter låsen, så att den går att jämföra med godkännandet av en ny version.
  v_at := clock_timestamp();
  INSERT INTO gridex_contract_source_intake.revocations (target_kind, target_id, source_reference, source_hash, actor_user_id, revoked_at)
  VALUES ('artifact', a.id, v_reason, v_hash, p_actor_user_id, v_at);
  IF v_declaration IS NOT NULL THEN
    INSERT INTO gridex_customer_masterdata.revocations (declaration_id, source_reference, source_sha256, actor_user_id, revoked_at)
    VALUES (v_declaration, v_reason, v_hash, p_actor_user_id, v_at);
  END IF;
  INSERT INTO public.audit_logs (actor_user_id, company_id, entity_type, entity_id, action, metadata)
  VALUES (p_actor_user_id, p_company_id, 'ediel_contract_source', a.id,
    CASE WHEN v_declaration IS NULL THEN 'ediel.contract_original.withdrawn' ELSE 'ediel.contract_original.revoked' END,
    jsonb_build_object('kind', a.kind, 'sourceHash', a.source_sha256, 'declarationId', v_declaration, 'reason', v_reason));
  RETURN jsonb_build_object('status', CASE WHEN v_declaration IS NULL THEN 'withdrawn' ELSE 'revoked' END, 'artifactId', a.id);
END
$$;

-- Läsningen visar att en uppgift är återkallad och från vilken dag en nyare version tar över.
CREATE OR REPLACE FUNCTION gridex_contract_source_intake.terminal_read_body_v1(p_company_id uuid, p_actor_user_id uuid, p_artifact_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE a gridex_contract_source_intake.artifacts%rowtype;q gridex_contract_source_intake.qualifications%rowtype;r gridex_contract_source_intake.reviews%rowtype;current boolean:=false;revoked boolean;
BEGIN
 SELECT * INTO a FROM gridex_contract_source_intake.artifacts WHERE id=p_artifact_id AND company_id=p_company_id;IF a.id IS NULL THEN RAISE EXCEPTION 'contract_intake_artifact_scope_required';END IF;
 PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'read',a.kind);
 SELECT * INTO q FROM gridex_contract_source_intake.qualifications WHERE artifact_id=a.id;
 SELECT * INTO r FROM gridex_contract_source_intake.reviews WHERE artifact_id=a.id ORDER BY reviewed_at DESC,id DESC LIMIT 1;
 revoked:=EXISTS(SELECT FROM gridex_contract_source_intake.revocations x WHERE x.target_kind='artifact' AND x.target_id=a.id);
 IF q.artifact_id IS NOT NULL AND NOT revoked THEN current:=gridex_contract_source_intake.current_v1(p_company_id,a.kind,q.target_id);END IF;
 RETURN jsonb_build_object('status',CASE WHEN revoked THEN 'revoked' WHEN current THEN 'authorized' WHEN q.artifact_id IS NOT NULL THEN 'held' WHEN r.outcome='rejected' THEN 'rejected' WHEN r.id IS NOT NULL THEN 'held' ELSE 'archived' END,'artifactId',a.id,'kind',a.kind,'contractId',a.contract_id,'environment',a.environment,'sourceHash',a.source_sha256,'agreementHash',a.agreement_sha256,'claimsHash',a.claims_hash,'nativeScope',a.native_scope,'claims',a.claims,'submittedBy',a.submitted_by,'capturedAt',a.captured_at,'sourceId',CASE WHEN current THEN q.target_id ELSE NULL END,'replacedFrom',gridex_customer_masterdata.replaced_from_v1(q.target_id),'missing',CASE WHEN revoked OR current THEN '[]'::jsonb WHEN q.artifact_id IS NOT NULL THEN '["current_qualified_contract_original"]'::jsonb ELSE coalesce(r.missing,'["independent_current_source_review"]'::jsonb) END);
END$$;

-- ---------------------------------------------------------------------------
-- 3. Nätägaren prövas per riktning
-- ---------------------------------------------------------------------------

-- Vem som är balansansvarig för avtalets egen riktning prövas alltid för sig, i registered_brp_v1.
CREATE OR REPLACE FUNCTION gridex_brp_changes.supply_network_v1(c uuid, env text, network text, grid text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  g gridex_brp_changes.registry_grounds%rowtype;
  changed boolean := false;
BEGIN
  IF NOT EXISTS (SELECT FROM gridex_network_registry_sources.origins o JOIN gridex_network_registry_sources.artifacts a ON a.id = o.artifact_id
      WHERE o.company_id = c AND o.environment = env AND a.claims ->> 'networkEdielId' = network) THEN
    -- Uppgiften måste vara den som avgör för sin riktning, i dag eller den dag den börjar gälla. Varje riktning
    -- prövas för sig: är en av dem inte längre giltig räcker en annan, för nätägaren är densamma för båda.
    FOR g IN SELECT x.* FROM gridex_brp_changes.registry_grounds x
      CROSS JOIN LATERAL gridex_brp_changes.registered_ground_v1(c, env, grid, x.direction, greatest(statement_timestamp(), x.valid_from)) decides
      WHERE x.company_id = c AND x.environment = env AND x.dso_ediel_id = network AND x.grid_area_code = grid AND x.registration_id IS NOT NULL
        AND (x.valid_to IS NULL OR statement_timestamp() < x.valid_to) AND decides.id = x.id
      ORDER BY x.valid_from DESC, x.direction LOOP
      IF gridex_brp_sources.registry_basis_v1(c, env, network, grid, g.brp_ediel_id, greatest(statement_timestamp(), g.valid_from), g.id) IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'authorized', 'basis', jsonb_build_object('sourceKind', 'registered_company_brp',
          'companyId', c, 'environment', env, 'networkActorId', g.dso_actor_id, 'networkEdielId', network, 'gridArea', grid));
      END IF;
      changed := true;
    END LOOP;
    IF changed THEN RETURN jsonb_build_object('status', 'held', 'blocker', 'registered_brp_market_registry_changed'); END IF;
  END IF;
  RETURN gridex_network_registry_sources.network_for_company_v1(c, network, env);
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Z08H: utdraget ur en PDF intygas alltid, och sidnumret prövas när det går
-- ---------------------------------------------------------------------------

-- Antal sidor i en enkel PDF. NULL när det inte går att läsa säkert: sidorna ligger komprimerade, filen är
-- krypterad eller ändrad i efterhand, eller sidträdets eget antal är ett annat än de sidor som finns.
CREATE FUNCTION gridex_supply_rescission.pdf_page_count_v1(p_bytes bytea)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN f.body ~ '^%PDF-' AND f.body !~ '/(ObjStm|Encrypt|Prev)' AND f.ends = 1 AND f.pages BETWEEN 1 AND 9999 AND f.pages = f.counted THEN f.pages::integer END
  FROM (SELECT b.body,
      (SELECT count(*) FROM regexp_matches(b.body, '%%EOF', 'g')) AS ends,
      (SELECT count(*) FROM regexp_matches(b.body, '/Type\s*/Page(?![A-Za-z0-9#])', 'g')) AS pages,
      (SELECT max(m[1]::bigint) FROM regexp_matches(b.body, '/Count\s+([0-9]{1,9})', 'g') m) AS counted
    FROM (SELECT encode(p_bytes, 'escape') AS body) b) f
$$;

CREATE FUNCTION public.ediel_supply_rescission_page_count_v1(p_company_id uuid, p_artifact_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT gridex_supply_rescission.pdf_page_count_v1(a.source_bytes) FROM gridex_supply_rescission.artifacts a
  WHERE a.id = p_artifact_id AND a.company_id = p_company_id AND a.mime_type = 'application/pdf'
$$;

-- 'found' när citatet står ordagrant i en textfil. 'attested' när originalet är en PDF och granskaren
-- intygar sidan; att citatet råkar finnas i filens kod räcker inte. Annars koden för det som saknas.
-- En fil som bara är PDF till namnet eller bara till innehållet godtas inte på något av sätten.
CREATE OR REPLACE FUNCTION gridex_supply_rescission.clause_basis_v1(a gridex_supply_rescission.artifacts, review jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE
    WHEN nullif(btrim(review ->> 'sourceClauseLocator'), '') IS NULL OR length(review ->> 'sourceClauseLocator') > 2000
      OR nullif(btrim(review ->> 'sourceClauseQuote'), '') IS NULL OR length(review ->> 'sourceClauseQuote') > 2000
      OR (CASE WHEN a.mime_type = 'application/pdf' THEN substring(a.source_bytes FROM 1 FOR 5) = convert_to('%PDF-', 'UTF8')
        ELSE position(convert_to('%PDF-', 'UTF8') IN substring(a.source_bytes FROM 1 FOR 1024)) = 0 END) IS NOT TRUE THEN 'actual_original_legal_source_clause_required'
    WHEN a.mime_type IS DISTINCT FROM 'application/pdf' OR position(convert_to(review ->> 'sourceClauseQuote', 'UTF8') IN a.source_bytes) > 0 THEN
      CASE WHEN position(convert_to(review ->> 'sourceClauseQuote', 'UTF8') IN a.source_bytes) > 0 THEN 'found' ELSE 'actual_original_legal_source_clause_required' END
    WHEN gridex_supply_rescission.clause_attested_page_v1(review) IS NULL THEN 'registered_rescission_clause_attestation_required'
    WHEN gridex_supply_rescission.clause_attested_page_v1(review) > gridex_supply_rescission.pdf_page_count_v1(a.source_bytes) THEN 'registered_rescission_clause_page_outside_original'
    ELSE 'attested' END
$$;

-- ---------------------------------------------------------------------------
-- Behörigheter: bara servern kör kommandot, de interna funktionerna når ingen klient.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION gridex_customer_masterdata.declaration_at_v1(uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_customer_masterdata.replaced_from_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_revoke_customer_masterdata_source_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION gridex_supply_rescission.pdf_page_count_v1(bytea) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_supply_rescission_page_count_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_supply_rescission_page_count_v1(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.ediel_revoke_customer_masterdata_source_v1(uuid, uuid, uuid, text) TO service_role;
