-- R44.5.6 PB.03, NY.53, NY.63: rätta, förnya och återkalla kunduppgifter ur kundens signerade avtal,
-- och intyga utdrag ur PDF-original för Z08H (SV.07).
--
-- 1. En ny godkänd version av kunduppgifterna avslutar den förra från sin egen startdag. Startdagen
--    får vara samma eller senare än den förras. Raderna ändras aldrig; vilken som gäller räknas ut.
-- 2. En person kan återkalla en version. Det stoppar bara. En äldre version börjar aldrig gälla igen;
--    det krävs en ny version som två personer har registrerat och godkänt efter återkallelsen.
--    Ett redan sänt Z03 går fortfarande att återta, med de uppgifter det sändes med.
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
    AND NOT EXISTS (SELECT FROM gridex_customer_masterdata.revocations r WHERE r.declaration_id = n.id)
$$;

-- Dagen då versionen slutar gälla för att en senare version har återkallats efter att den här godkändes. NULL när ingen har det.
CREATE FUNCTION gridex_customer_masterdata.stopped_from_v1(p_declaration uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT min(n.valid_from) FROM gridex_customer_masterdata.signed_declarations d
  JOIN gridex_customer_masterdata.signed_declarations n ON (n.company_id, n.customer_id, n.environment) = (d.company_id, d.customer_id, d.environment)
    AND (n.valid_from, n.approved_at) > (d.valid_from, d.approved_at) AND (d.valid_to IS NULL OR n.valid_from < d.valid_to)
  JOIN gridex_customer_masterdata.revocations r ON r.declaration_id = n.id AND r.revoked_at >= d.approved_at
  WHERE d.id = p_declaration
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
DECLARE person public.customers%rowtype;address public.customer_addresses%rowtype;declaration gridex_customer_masterdata.signed_declarations%rowtype;contract public.customer_contracts%rowtype;identity jsonb;masterdata jsonb;life jsonb;source_kind text;source_reference text;source_digest text;source jsonb;day date;name text;source_ids jsonb;revoked boolean:=false;BEGIN PERFORM gridex_contract_source_intake.lock_graph_v1();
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

-- Avtalskopian i ett sparat underlag finns kvar och är oförändrad. Som contract_copy_preparation_current_v1,
-- men utan frågan om uppgiften har återkallats eller ersatts sedan dess. Funktionen får samma
-- ägare som den, eftersom bara den rollen läser gallringens tabeller.
DO $as_retention_owner$
DECLARE
  migration_role CONSTANT name := current_user;
  owner_role CONSTANT name := (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid = 'gridex_ediel_retention.contract_copy_preparation_current_v1(uuid,uuid)'::regprocedure);
  temporary_membership CONSTANT boolean := NOT pg_has_role(current_user, owner_role, 'SET');
  memberships jsonb;
BEGIN
  IF temporary_membership THEN
    SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) INTO memberships FROM pg_auth_members m WHERE m.roleid = owner_role::regrole;
    EXECUTE format('GRANT %I TO %I WITH ADMIN FALSE, INHERIT FALSE, SET TRUE', owner_role, migration_role);
  END IF;
  EXECUTE format('SET LOCAL ROLE %I', owner_role);
  CREATE FUNCTION gridex_ediel_retention.contract_copy_preparation_intact_v1(c uuid, target uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $intact$
  DECLARE r gridex_customer_masterdata.preparations%rowtype; proof jsonb;
  BEGIN
    PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
    SELECT * INTO r FROM gridex_customer_masterdata.preparations WHERE id = target AND company_id = c FOR SHARE;
    IF r.id IS NULL OR EXISTS (SELECT FROM gridex_ediel_retention.contract_copy_revocations v WHERE v.company_id = c AND v.target_id = target AND v.retention_class LIKE 'masterdata_preparation_%') THEN RETURN false; END IF;
    proof := gridex_ediel_retention.contract_copy_prepared_proof_v1(r.basis);
    RETURN proof IS NULL OR (
      encode(sha256(decode(substr(proof ->> 'agreement_original', 3), 'hex')), 'hex') IS NOT DISTINCT FROM proof ->> 'agreement_sha256' AND proof ->> 'agreement_sha256' IS NOT NULL
      AND encode(sha256(decode(substr(proof ->> 'source_original', 3), 'hex')), 'hex') IS NOT DISTINCT FROM proof ->> 'source_sha256' AND proof ->> 'source_sha256' IS NOT NULL
      AND gridex_ediel_retention.contract_copy_source_before_intake_v1(c, 'gridex_customer_masterdata', 'signed_declarations', (proof ->> 'id')::uuid) IS TRUE);
  END
  $intact$;
  REVOKE ALL ON FUNCTION gridex_ediel_retention.contract_copy_preparation_intact_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
  EXECUTE format('GRANT EXECUTE ON FUNCTION gridex_ediel_retention.contract_copy_preparation_intact_v1(uuid, uuid) TO %I', migration_role);
  EXECUTE format('SET LOCAL ROLE %I', migration_role);
  IF temporary_membership THEN
    EXECUTE format('REVOKE %I FROM %I GRANTED BY %I', owner_role, migration_role, migration_role);
    IF (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_auth_members m WHERE m.roleid = owner_role::regrole) IS DISTINCT FROM memberships THEN
      RAISE EXCEPTION 'correct_customer_sources_retention_owner_membership_changed';
    END IF;
  END IF;
END
$as_retention_owner$;

-- Underlaget som ett redan sänt meddelande bär, eller som originalet bär när p hör till ett återtagande av det.
-- NULL när originalet inte är sänt, inte är bolagets eget, inte är bundet till just det underlaget eller när
-- avtalskopian är gallrad. Då gäller den vanliga prövningen mot det som gäller nu.
CREATE FUNCTION gridex_customer_masterdata.sent_basis_v1(p gridex_customer_masterdata.preparations, m public.ediel_messages)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  original public.ediel_messages%rowtype;
  source gridex_customer_masterdata.preparations%rowtype;
BEGIN
  IF p.id IS NULL OR m.id IS NULL OR p.company_id IS DISTINCT FROM m.company_id THEN RETURN NULL; END IF;
  IF p.cancellation_origin_id IS NULL THEN
    original := m;
  ELSE
    SELECT x.* INTO original FROM gridex_switch_cancellations.origins o JOIN public.ediel_messages x ON x.id = o.original_message_id AND x.company_id = o.company_id
      WHERE o.id = p.cancellation_origin_id AND o.company_id = m.company_id AND x.immutable_payload_hash = o.original_hash FOR SHARE OF x;
  END IF;
  IF original.id IS NULL OR gridex_received_sources.sent_source_is_current_v1(original) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT prep.* INTO source FROM gridex_customer_masterdata.originals o JOIN gridex_customer_masterdata.preparations prep ON prep.id = o.preparation_id AND prep.company_id = o.company_id
    WHERE o.company_id = original.company_id AND o.message_id = original.id AND o.payload_hash = original.immutable_payload_hash FOR SHARE OF prep;
  IF source.id IS NULL OR source.customer_id IS DISTINCT FROM original.customer_id OR source.basis IS DISTINCT FROM p.basis OR source.basis_hash IS DISTINCT FROM encode(sha256(convert_to(source.basis::text, 'UTF8')), 'hex')
    OR (source.environment IS NOT NULL AND source.environment IS DISTINCT FROM original.environment)
    OR source.basis ->> 'companyId' IS DISTINCT FROM original.company_id::text OR source.basis ->> 'customerId' IS DISTINCT FROM original.customer_id::text
    OR source.basis ->> 'status' IS DISTINCT FROM 'authorized' THEN RETURN NULL; END IF;
  IF gridex_ediel_retention.contract_copy_preparation_intact_v1(original.company_id, source.id) IS NOT TRUE THEN RETURN NULL; END IF;
  RETURN source.basis;
END
$$;

-- Prövningen före sändning. Ett osänt meddelande stoppas som förut när uppgifterna har ändrats.
CREATE OR REPLACE FUNCTION gridex_customer_masterdata.require_current_v1(c uuid, message uuid, actor uuid, phase text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE m public.ediel_messages%rowtype;p gridex_customer_masterdata.preparations%rowtype;b jsonb;ud jsonb;obj jsonb;q jsonb;sent jsonb;BEGIN PERFORM gridex_contract_source_intake.lock_graph_v1();
 PERFORM gridex_switch_cancellations.prelock_customer_message_v1(c,message); SELECT * INTO m FROM public.ediel_messages WHERE id=message AND company_id=c FOR UPDATE;IF m.id IS NULL THEN RAISE EXCEPTION 'customer_masterdata_message_required';END IF;
 IF m.direction<>'outbound' OR m.message_family<>'PRODAT' OR (m.message_code IN('Z01','Z02','Z03','Z04','Z05','Z06','Z08','Z09')) IS NOT TRUE THEN RETURN;END IF;
 IF m.message_code NOT IN('Z01','Z03') AND nullif(m.parsed_payload->>'customerMasterdataSourceContextId','') IS NULL AND NOT EXISTS(SELECT FROM gridex_customer_masterdata.originals WHERE company_id=c AND message_id=m.id) THEN RETURN;END IF;
 ud:=gridex_customer_masterdata.wire_ud_v1(m.raw_payload);IF ud IS NOT NULL AND jsonb_array_length(ud)=0 AND NOT EXISTS(SELECT FROM gridex_customer_masterdata.originals WHERE company_id=c AND message_id=m.id) THEN RETURN;END IF;
 IF NOT EXISTS(SELECT FROM gridex_customer_masterdata.originals WHERE message_id=m.id AND company_id=c) THEN
  PERFORM gridex_customer_life_events.require_actor_v1(c,actor,phase);
  IF m.execution_context_snapshot->>'sourceQualifiedPositiveFixtureWitnessId' IS NOT NULL AND m.execution_context_snapshot->>'sourceQualifiedNegativeFixtureWitnessId' IS NULL THEN q:=gridex_negative_fixtures.require_positive_message_v1(c,m.id,m.message_code);
  ELSIF m.execution_context_snapshot->>'sourceQualifiedNegativeFixtureWitnessId' IS NOT NULL AND m.execution_context_snapshot->>'sourceQualifiedPositiveFixtureWitnessId' IS NULL THEN q:=gridex_negative_fixtures.require_negative_message_v1(c,m.id,m.message_code);END IF;
  IF q->>'authorizesBusinessEffect'='false' AND q->>'companyId'=c::text AND m.environment='test' THEN RETURN;END IF;
 END IF;
 SELECT prep.* INTO p FROM gridex_customer_masterdata.originals o JOIN gridex_customer_masterdata.preparations prep ON prep.id=o.preparation_id WHERE o.company_id=c AND o.message_id=m.id AND o.payload_hash=m.immutable_payload_hash FOR SHARE OF prep;
 IF p.id IS NULL OR p.customer_id IS DISTINCT FROM m.customer_id OR (p.environment IS NOT NULL AND p.environment IS DISTINCT FROM m.environment) OR m.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') THEN RAISE EXCEPTION 'customer_masterdata_immutable_original_required';END IF;
 -- Ett redan sänt original, och återtagandet av det, bär sitt eget sparade underlag. Allt osänt prövas mot det som gäller nu.
 sent:=gridex_customer_masterdata.sent_basis_v1(p,m);
 IF sent IS NULL AND gridex_ediel_retention.contract_copy_preparation_current_v1(c,p.id) IS NOT TRUE THEN RAISE EXCEPTION 'customer_masterdata_consumed_original_copy_tombstoned';END IF; PERFORM gridex_customer_masterdata.require_recovery_preparation_v1(p,m,actor,phase); PERFORM gridex_customer_masterdata.require_cancellation_preparation_v1(p,m,actor,phase); IF sent IS NOT NULL THEN PERFORM gridex_customer_life_events.require_actor_v1(c,actor,phase);b:=sent;ELSE b:=gridex_customer_masterdata.basis_v1(c,p.customer_id,actor,p.as_of,p.environment,phase,p.observed_at,p.basis#>'{sourceProof,sourceIds}');END IF;
 IF b IS DISTINCT FROM p.basis OR ud IS NULL THEN RAISE EXCEPTION 'customer_masterdata_current_source_changed';END IF;
 FOR obj IN SELECT item FROM jsonb_array_elements(ud)item LOOP IF obj->'customerIdentity' IS DISTINCT FROM b->'customerIdentity' OR obj->'endUserMasterdata' IS DISTINCT FROM gridex_customer_masterdata.wire_masterdata_v1(b->'endUserMasterdata') THEN RAISE EXCEPTION 'customer_masterdata_actual_wire_changed';END IF;END LOOP;
END$$;

CREATE OR REPLACE FUNCTION gridex_customer_masterdata.bind_original_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$DECLARE p gridex_customer_masterdata.preparations%rowtype;b jsonb;obj jsonb;ud jsonb;q jsonb;fixture_actor uuid;sent jsonb;BEGIN PERFORM gridex_contract_source_intake.lock_graph_v1();
 IF NEW.direction<>'outbound' OR NEW.message_family<>'PRODAT' OR (NEW.message_code IN('Z01','Z02','Z03','Z04','Z05','Z06','Z08','Z09')) IS NOT TRUE THEN RETURN NEW;END IF;
 IF NEW.message_code NOT IN('Z01','Z03') AND nullif(NEW.parsed_payload->>'customerMasterdataSourceContextId','') IS NULL THEN RETURN NEW;END IF;
 ud:=gridex_customer_masterdata.wire_ud_v1(NEW.raw_payload);IF ud IS NOT NULL AND jsonb_array_length(ud)=0 THEN RETURN NEW;END IF;
 IF NEW.execution_context_snapshot->>'sourceQualifiedPositiveFixtureWitnessId' IS NOT NULL AND NEW.execution_context_snapshot->>'sourceQualifiedNegativeFixtureWitnessId' IS NULL THEN
  SELECT actor_user_id INTO fixture_actor FROM gridex_negative_fixtures.positive_witnesses WHERE id=(NEW.execution_context_snapshot->>'sourceQualifiedPositiveFixtureWitnessId')::uuid AND company_id=NEW.company_id FOR SHARE;
  q:=gridex_negative_fixtures.prepared_positive_fixture_v1(NEW.company_id,(NEW.execution_context_snapshot->>'sourceQualifiedPositiveFixtureWitnessId')::uuid,NEW.raw_payload,fixture_actor);
 ELSIF NEW.execution_context_snapshot->>'sourceQualifiedNegativeFixtureWitnessId' IS NOT NULL AND NEW.execution_context_snapshot->>'sourceQualifiedPositiveFixtureWitnessId' IS NULL THEN
  SELECT actor_user_id INTO fixture_actor FROM gridex_negative_fixtures.negative_prepared_witnesses WHERE id=(NEW.execution_context_snapshot->>'sourceQualifiedNegativeFixtureWitnessId')::uuid AND company_id=NEW.company_id FOR SHARE;
  q:=gridex_negative_fixtures.prepared_negative_fixture_v1(NEW.company_id,(NEW.execution_context_snapshot->>'sourceQualifiedNegativeFixtureWitnessId')::uuid,NEW.raw_payload,fixture_actor);END IF;
 IF q->>'authorizesBusinessEffect'='false' AND q->>'companyId'=NEW.company_id::text AND NEW.environment='test' THEN RETURN NEW;END IF;
 IF nullif(NEW.parsed_payload->>'customerMasterdataSourceContextId','') IS NULL THEN RAISE EXCEPTION 'customer_masterdata_protected_source_context_required';END IF;
 SELECT * INTO p FROM gridex_customer_masterdata.preparations WHERE id=(NEW.parsed_payload->>'customerMasterdataSourceContextId')::uuid AND company_id=NEW.company_id FOR SHARE;
 IF p.id IS NULL OR p.actor_user_id IS DISTINCT FROM NEW.created_by OR p.customer_id IS DISTINCT FROM NEW.customer_id OR (p.environment IS NOT NULL AND p.environment IS DISTINCT FROM NEW.environment) OR NEW.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(NEW.raw_payload,'UTF8')),'hex') THEN RAISE EXCEPTION 'customer_masterdata_prepared_source_scope_required';END IF;
 sent:=gridex_customer_masterdata.sent_basis_v1(p,NEW);
 IF sent IS NULL AND gridex_ediel_retention.contract_copy_preparation_current_v1(NEW.company_id,p.id) IS NOT TRUE THEN RAISE EXCEPTION 'customer_masterdata_consumed_original_copy_tombstoned';END IF; PERFORM gridex_customer_masterdata.require_recovery_preparation_v1(p,NEW,NEW.created_by,'prepare'); PERFORM gridex_customer_masterdata.require_cancellation_preparation_v1(p,NEW,NEW.created_by,'prepare'); IF sent IS NOT NULL THEN PERFORM gridex_customer_life_events.require_actor_v1(NEW.company_id,p.actor_user_id,'prepare');b:=sent;ELSE b:=gridex_customer_masterdata.basis_v1(NEW.company_id,p.customer_id,p.actor_user_id,p.as_of,p.environment,'prepare',p.observed_at,p.basis#>'{sourceProof,sourceIds}');END IF;
 IF b IS DISTINCT FROM p.basis OR ud IS NULL THEN RAISE EXCEPTION 'customer_masterdata_prepared_source_changed';END IF;
 FOR obj IN SELECT item FROM jsonb_array_elements(ud)item LOOP IF obj->'customerIdentity' IS DISTINCT FROM b->'customerIdentity' OR obj->'endUserMasterdata' IS DISTINCT FROM gridex_customer_masterdata.wire_masterdata_v1(b->'endUserMasterdata') THEN RAISE EXCEPTION 'customer_masterdata_actual_wire_changed';END IF;END LOOP;
 INSERT INTO gridex_customer_masterdata.originals(message_id,company_id,preparation_id,payload_hash) VALUES(NEW.id,NEW.company_id,p.id,NEW.immutable_payload_hash);RETURN NEW;
END$$;

-- Underlaget för att återta ett sänt Z03 (Z03C).
CREATE OR REPLACE FUNCTION gridex_switch_cancellations.customer_source_v1(c uuid, sw uuid, actor uuid, phase text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE q jsonb;m public.ediel_messages%rowtype;p gridex_customer_masterdata.preparations%rowtype;b jsonb;
BEGIN
 IF phase NOT IN('prepare','send') OR phase IS NULL THEN RAISE EXCEPTION 'customer_masterdata_cancellation_phase_required';END IF;
 PERFORM gridex_switch_cancellations.prelock_customer_source_v1(c,sw);
 PERFORM gridex_customer_life_events.require_actor_v1(c,actor,phase);
 q:=gridex_switch_cancellations.context_v1(c,sw,actor,phase='prepare');
 IF q->>'status' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'customer_masterdata_cancellation_source_held';END IF;
 SELECT * INTO m FROM public.ediel_messages WHERE id=(q->>'originalMessageId')::uuid AND company_id=c FOR SHARE;
 SELECT prep.* INTO p FROM gridex_customer_masterdata.originals o JOIN gridex_customer_masterdata.preparations prep ON prep.id=o.preparation_id WHERE o.company_id=c AND o.message_id=m.id AND o.payload_hash=m.immutable_payload_hash FOR SHARE OF prep;
 IF p.id IS NULL OR p.actor_user_id IS DISTINCT FROM m.created_by OR p.customer_id IS DISTINCT FROM m.customer_id OR m.customer_id::text IS DISTINCT FROM q->>'customerId'
  OR p.cancellation_origin_id IS NOT NULL OR (p.environment IS NOT NULL AND p.environment IS DISTINCT FROM m.environment)
  OR m.immutable_payload_hash IS DISTINCT FROM q->>'originalHash' OR m.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
  OR m.intent_id IS NULL OR m.communication_route_id IS NULL THEN RAISE EXCEPTION 'customer_masterdata_cancellation_original_scope_required';END IF;
 -- Återtagandet gäller det som sändes. Uppgifter som har rättats eller återkallats därefter ändrar inte originalet.
 PERFORM gridex_customer_masterdata.require_current_v1(c,m.id,actor,phase);
 b:=gridex_customer_masterdata.sent_basis_v1(p,m);
 IF b IS DISTINCT FROM p.basis THEN RAISE EXCEPTION 'customer_masterdata_cancellation_original_source_changed';END IF;
 RETURN (b-'sourceProof')||jsonb_build_object('sourceContextId',p.id,'messageBinding',jsonb_build_object('id',m.id,'environment',m.environment,'intentId',m.intent_id,'routeId',m.communication_route_id,'payloadHash',m.immutable_payload_hash),
  'cancellationSourceBinding',jsonb_build_object('switchRequestId',sw,'actorUserId',actor,'originalMessageId',m.id,'originalHash',m.immutable_payload_hash,'environment',m.environment,'originalPreparerId',p.actor_user_id));
END$$;

-- Låset tas även när meddelandets källor låses först, så att ordningen alltid är densamma.
CREATE OR REPLACE FUNCTION gridex_customer_masterdata.prelock_message_v1(c uuid, message uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$SELECT gridex_contract_source_intake.lock_graph_v1();
SELECT NULL FROM public.ediel_messages m WHERE m.company_id=c AND m.id IN(SELECT value::uuid FROM gridex_customer_masterdata.originals o JOIN gridex_customer_masterdata.preparations p ON p.id=o.preparation_id CROSS JOIN LATERAL jsonb_array_elements_text(p.basis#>'{sourceProof,sourceIds}') WHERE o.company_id=c AND o.message_id=message) ORDER BY m.id FOR UPDATE$$;

CREATE OR REPLACE FUNCTION gridex_switch_cancellations.prelock_customer_source_v1(c uuid, sw uuid, message uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE original uuid;customer uuid;after_original uuid;after_customer uuid;source_ids jsonb;after_sources jsonb;
BEGIN
 PERFORM gridex_contract_source_intake.lock_graph_v1();
 SELECT outbound_z03_message_id,customer_id INTO original,customer FROM public.supplier_switch_requests WHERE company_id=c AND id=sw;
 SELECT coalesce(jsonb_agg(DISTINCT v.source_message_id ORDER BY v.source_message_id),'[]') INTO source_ids FROM gridex_customer_life_events.customer_versions v WHERE v.company_id=c AND v.customer_id=customer;
 PERFORM m.id FROM public.ediel_messages m WHERE m.company_id=c AND m.id IN(
  SELECT original UNION SELECT message UNION
  SELECT v.source_message_id FROM gridex_customer_life_events.customer_versions v WHERE v.company_id=c AND v.customer_id=customer UNION
  SELECT value::uuid FROM gridex_customer_masterdata.originals o JOIN gridex_customer_masterdata.preparations p ON p.id=o.preparation_id CROSS JOIN LATERAL jsonb_array_elements_text(p.basis#>'{sourceProof,sourceIds}') WHERE o.company_id=c AND o.message_id=original
 ) ORDER BY m.id FOR UPDATE;
 SELECT outbound_z03_message_id,customer_id INTO after_original,after_customer FROM public.supplier_switch_requests WHERE company_id=c AND id=sw;
 SELECT coalesce(jsonb_agg(DISTINCT v.source_message_id ORDER BY v.source_message_id),'[]') INTO after_sources FROM gridex_customer_life_events.customer_versions v WHERE v.company_id=c AND v.customer_id=customer;
 IF ROW(after_original,after_customer) IS DISTINCT FROM ROW(original,customer) OR after_sources IS DISTINCT FROM source_ids THEN RAISE EXCEPTION 'customer_masterdata_cancellation_source_epoch_changed' USING ERRCODE='40001';END IF;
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
DECLARE a gridex_contract_source_intake.artifacts%rowtype;q gridex_contract_source_intake.qualifications%rowtype;r gridex_contract_source_intake.reviews%rowtype;current boolean:=false;revoked boolean;next_from timestamptz;stopped_from timestamptz;
BEGIN
 SELECT * INTO a FROM gridex_contract_source_intake.artifacts WHERE id=p_artifact_id AND company_id=p_company_id;IF a.id IS NULL THEN RAISE EXCEPTION 'contract_intake_artifact_scope_required';END IF;
 PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'read',a.kind);
 SELECT * INTO q FROM gridex_contract_source_intake.qualifications WHERE artifact_id=a.id;
 SELECT * INTO r FROM gridex_contract_source_intake.reviews WHERE artifact_id=a.id ORDER BY reviewed_at DESC,id DESC LIMIT 1;
 revoked:=EXISTS(SELECT FROM gridex_contract_source_intake.revocations x WHERE x.target_kind='artifact' AND x.target_id=a.id);
 IF q.artifact_id IS NOT NULL AND NOT revoked THEN current:=gridex_contract_source_intake.current_v1(p_company_id,a.kind,q.target_id);END IF;
 next_from:=gridex_customer_masterdata.replaced_from_v1(q.target_id);stopped_from:=gridex_customer_masterdata.stopped_from_v1(q.target_id);
 RETURN jsonb_build_object('status',CASE WHEN revoked THEN 'revoked' WHEN current THEN 'authorized' WHEN q.artifact_id IS NOT NULL THEN 'held' WHEN r.outcome='rejected' THEN 'rejected' WHEN r.id IS NOT NULL THEN 'held' ELSE 'archived' END,'artifactId',a.id,'kind',a.kind,'contractId',a.contract_id,'environment',a.environment,'sourceHash',a.source_sha256,'agreementHash',a.agreement_sha256,'claimsHash',a.claims_hash,'nativeScope',a.native_scope,'claims',a.claims,'submittedBy',a.submitted_by,'capturedAt',a.captured_at,'sourceId',CASE WHEN current THEN q.target_id ELSE NULL END,'replacedFrom',CASE WHEN next_from<=coalesce(stopped_from,'infinity') THEN next_from END,'stoppedFrom',CASE WHEN stopped_from<coalesce(next_from,'infinity') THEN stopped_from END,'missing',CASE WHEN revoked OR current THEN '[]'::jsonb WHEN q.artifact_id IS NOT NULL THEN '["current_qualified_contract_original"]'::jsonb ELSE coalesce(r.missing,'["independent_current_source_review"]'::jsonb) END);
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
      CROSS JOIN LATERAL gridex_brp_changes.registered_ground_v1(x.company_id, env, grid, x.direction, greatest(statement_timestamp(), x.valid_from)) decides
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
    WHEN a.mime_type IS DISTINCT FROM 'application/pdf' THEN
      CASE WHEN position(convert_to(review ->> 'sourceClauseQuote', 'UTF8') IN a.source_bytes) > 0 THEN 'found' ELSE 'actual_original_legal_source_clause_required' END
    WHEN gridex_supply_rescission.clause_attested_page_v1(review) IS NULL THEN 'registered_rescission_clause_attestation_required'
    WHEN gridex_supply_rescission.clause_attested_page_v1(review) > gridex_supply_rescission.pdf_page_count_v1(a.source_bytes) THEN 'registered_rescission_clause_page_outside_original'
    ELSE 'attested' END
$$;

-- ---------------------------------------------------------------------------
-- Ett Z03 som är köat men inte skickat kan ersättas av ett nytt i samma ärende.
-- Ett ärende bär ett Z03 åt gången. Därför måste det gamla lämna ärendet i samma steg som det avbryts,
-- annars går det nya aldrig att köa. Bara den valda miljön berörs. Har sändningen börjat ändras ingenting.
-- Det nya meddelandet sparas först som utkast. Sedan byts det gamla mot det nya i en enda transaktion,
-- så ett fel på vägen lämnar alltid det gamla köat.
--   none     - inget avbrutet Z03 finns, första försöket kan fortsätta
--   released - ärendet är fritt för ett nytt försök med egen referens
--   kept     - ärendets Z03 är orört, reason säger varför
-- ---------------------------------------------------------------------------
CREATE FUNCTION gridex_received_sources.release_unsent_switch_z03_v1(p_company_id uuid, p_switch_id uuid, p_environment text, p_actor_user_id uuid, p_new_message_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  s public.supplier_switch_requests%rowtype;
  m public.ediel_messages%rowtype;
  bound gridex_received_sources.switch_originals%rowtype;
  why CONSTANT text := 'Ersatt av ett nytt försök innan det skickades.';
  cancelled uuid[] := '{}';
BEGIN
  -- Samma låsordning som när ett Z03 binds och köas.
  PERFORM gridex_contract_source_intake.lock_graph_v1();
  PERFORM gridex_bilateral_prodat.lock_source_receipts_v1();
  PERFORM gridex_bilateral_prodat.lock_outbound_v1();
  IF p_company_id IS NULL OR p_actor_user_id IS NULL OR NOT EXISTS (SELECT FROM public.user_profiles WHERE id = p_actor_user_id AND user_status = 'active')
    OR NOT EXISTS (SELECT FROM public.company_memberships WHERE company_id = p_company_id AND user_id = p_actor_user_id AND status = 'active' AND is_active IS TRUE AND accepted_at IS NOT NULL)
    OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'communication.write') IS NOT TRUE THEN
    RAISE EXCEPTION 'switch_z03_release_actor_required' USING ERRCODE = '42501';
  END IF;
  IF (p_environment IN ('test', 'production')) IS NOT TRUE THEN RAISE EXCEPTION 'switch_z03_release_environment_required'; END IF;
  PERFORM id FROM public.ediel_messages WHERE company_id = p_company_id AND switch_request_id = p_switch_id AND direction = 'outbound' ORDER BY id FOR UPDATE NOWAIT;
  SELECT * INTO s FROM public.supplier_switch_requests WHERE id = p_switch_id AND company_id = p_company_id FOR UPDATE NOWAIT;
  IF s.id IS NULL THEN RAISE EXCEPTION 'switch_z03_release_scope_required'; END IF;

  -- Ett ärende har högst ett öppet utskick, oavsett miljö.
  IF EXISTS (SELECT FROM public.outbound_requests r WHERE r.company_id = p_company_id AND r.source_type = 'supplier_switch_request' AND r.source_id = s.id AND r.request_type = 'supplier_switch'
    AND r.status IN ('queued', 'prepared', 'sent', 'acknowledged') AND r.payload ->> 'environment' <> p_environment) THEN RETURN jsonb_build_object('status', 'kept', 'reason', 'other_environment'); END IF;
  IF s.outbound_z03_message_id IS NOT NULL THEN
    SELECT * INTO m FROM public.ediel_messages WHERE id = s.outbound_z03_message_id AND company_id = p_company_id;
    SELECT * INTO bound FROM gridex_received_sources.switch_originals WHERE message_id = m.id AND company_id = p_company_id AND switch_id = s.id;
    IF m.environment IS DISTINCT FROM p_environment THEN RETURN jsonb_build_object('status', 'kept', 'reason', 'other_environment'); END IF;
    IF bound.message_id IS NULL OR bound.recovery_operation_id IS NOT NULL OR s.inbound_z04_message_id IS NOT NULL OR (s.status IN ('prepared', 'queued')) IS NOT TRUE
      OR (m.status IN ('draft', 'prepared', 'queued', 'failed', 'validation_failed', 'cancelled')) IS NOT TRUE THEN RETURN jsonb_build_object('status', 'kept', 'reason', 'in_transport'); END IF;
  END IF;

  FOR m IN SELECT * FROM public.ediel_messages x WHERE x.company_id = p_company_id AND x.switch_request_id = s.id AND x.environment = p_environment AND x.direction = 'outbound'
      AND x.message_family = 'PRODAT' AND x.message_code = 'Z03' AND x.original_message_id IS NULL AND x.id IS DISTINCT FROM p_new_message_id
      AND (x.id = s.outbound_z03_message_id OR x.status IN ('draft', 'prepared', 'queued', 'failed', 'validation_failed')) ORDER BY x.id LOOP
    PERFORM id FROM public.ediel_outbox WHERE ediel_message_id = m.id ORDER BY id FOR UPDATE NOWAIT;
    IF EXISTS (SELECT FROM gridex_ediel_transport.attempts WHERE message_id = m.id) OR EXISTS (SELECT FROM gridex_outbound_dispatch.attempts WHERE message_id = m.id)
      OR EXISTS (SELECT FROM gridex_outbound_dispatch.events WHERE message_id = m.id)
      OR EXISTS (SELECT FROM public.ediel_outbox WHERE ediel_message_id = m.id AND ((status IN ('draft', 'prepared', 'queued', 'failed', 'superseded', 'blocked', 'blocked_tenant_state')) IS NOT TRUE
        OR attempts <> 0 OR send_attempt_count <> 0 OR current_send_attempt_id IS NOT NULL OR locked_by IS NOT NULL OR locked_at IS NOT NULL)) THEN
      -- Ett enda påbörjat försök räcker för att ärendet ska lämnas som det är.
      IF cardinality(cancelled) > 0 THEN RAISE EXCEPTION 'switch_z03_release_transport_started'; END IF;
      RETURN jsonb_build_object('status', 'kept', 'reason', 'in_transport');
    END IF;
    UPDATE public.ediel_outbox SET status = 'superseded', updated_by = p_actor_user_id, updated_at = clock_timestamp() WHERE ediel_message_id = m.id AND status <> 'superseded';
    IF m.status <> 'cancelled' THEN
      UPDATE public.ediel_messages SET status = 'cancelled', processing_status = 'cancelled', failure_reason = why, updated_by = p_actor_user_id, updated_at = clock_timestamp() WHERE id = m.id;
      INSERT INTO public.ediel_message_events(company_id, ediel_message_id, message_id, event_type, event_status, message, created_by) VALUES (p_company_id, m.id, m.id, 'cancelled', 'warning', why, p_actor_user_id);
      cancelled := cancelled || m.id;
    END IF;
  END LOOP;

  WITH gone AS (
    UPDATE public.outbound_requests r SET status = 'cancelled', failure_reason = why, updated_by = p_actor_user_id, updated_at = clock_timestamp()
    WHERE r.company_id = p_company_id AND r.source_type = 'supplier_switch_request' AND r.source_id = s.id AND r.request_type = 'supplier_switch'
      AND r.payload ->> 'environment' = p_environment AND (r.status IN ('queued', 'prepared') OR r.status IN ('failed', 'waiting_attention') AND r.sent_at IS NULL)
      AND NOT EXISTS (SELECT FROM public.ediel_messages x WHERE x.outbound_request_id = r.id AND x.status <> 'cancelled')
    RETURNING r.id)
  INSERT INTO public.outbound_dispatch_events(company_id, outbound_request_id, event_type, event_status, message, created_by)
    SELECT p_company_id, gone.id, 'cancelled', 'cancelled', why, p_actor_user_id FROM gone;

  IF s.outbound_z03_message_id IS NOT NULL THEN
    -- Tillbaka till läget före Z03:t, som sparades när det bands.
    UPDATE public.supplier_switch_requests SET outbound_z03_message_id = NULL, rff_li_reference = bound.previous_switch ->> 'rff_li_reference',
      status = CASE WHEN bound.previous_switch ->> 'status' IN ('draft', 'prepared', 'queued') THEN bound.previous_switch ->> 'status' ELSE 'draft' END,
      updated_by = p_actor_user_id, updated_at = clock_timestamp() WHERE id = s.id;
  END IF;
  RETURN jsonb_build_object('cancelledMessageIds', to_jsonb(cancelled), 'replacesMessageId', s.outbound_z03_message_id, 'status', CASE WHEN EXISTS (SELECT FROM public.ediel_messages x WHERE x.company_id = p_company_id AND x.switch_request_id = s.id
    AND x.environment = p_environment AND x.direction = 'outbound' AND x.message_family = 'PRODAT' AND x.message_code = 'Z03' AND x.status = 'cancelled') THEN 'released' ELSE 'none' END);
END
$$;

-- Utan meddelande: prövar bara om bytet går, och ändrar ingenting. Svaret säger vilket Z03 som skulle ersättas.
-- Med meddelande: gör hela bytet, men bara om det fortfarande är samma Z03 som ersätts. Av två samtidiga försök
-- går därför ett igenom, och det andra ändrar ingenting. Det nya utskicket sparas först här, när det gamla är
-- avbrutet: ett ärende har aldrig två levande utskick, och ett avbrutet försök lämnar inget utskick efter sig.
CREATE FUNCTION public.ediel_replace_unsent_switch_z03_v1(p_company_id uuid, p_switch_id uuid, p_environment text, p_actor_user_id uuid, p_message_id uuid DEFAULT NULL, p_expected_payload_hash text DEFAULT NULL, p_replaces_message_id uuid DEFAULT NULL, p_outbound_request jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  result jsonb;
  step jsonb;
  m public.ediel_messages%rowtype;
  request_id uuid;
  blocked_table text;
BEGIN
  BEGIN
    result := gridex_received_sources.release_unsent_switch_z03_v1(p_company_id, p_switch_id, p_environment, p_actor_user_id, p_message_id);
    -- Undantaget återställer allt som steget ovan ändrade. Variabeln result behåller svaret.
    IF result ->> 'status' <> 'kept' AND (p_message_id IS NULL OR result ->> 'replacesMessageId' IS DISTINCT FROM p_replaces_message_id::text) THEN
      RAISE EXCEPTION 'switch_z03_replacement_undone' USING ERRCODE = 'ZZ116';
    END IF;
  EXCEPTION WHEN SQLSTATE 'ZZ116' THEN
    IF p_message_id IS NULL THEN RETURN result - 'cancelledMessageIds'; END IF;
    RETURN jsonb_build_object('status', 'kept', 'reason', 'replaced');
  END;
  IF result ->> 'status' = 'kept' THEN RETURN result; END IF;

  SELECT * INTO m FROM public.ediel_messages WHERE id = p_message_id AND company_id = p_company_id AND switch_request_id = p_switch_id AND environment = p_environment
    AND direction = 'outbound' AND message_family = 'PRODAT' AND message_code = 'Z03' AND status = 'draft';
  IF m.id IS NULL THEN RAISE EXCEPTION 'switch_z03_replacement_draft_required'; END IF;
  request_id := (p_outbound_request ->> 'id')::uuid;
  IF m.outbound_request_id IS NOT NULL OR request_id IS NULL OR (p_outbound_request ->> 'customer_id' = m.customer_id::text
    AND p_outbound_request #>> '{payload,environment}' = p_environment) IS NOT TRUE THEN RAISE EXCEPTION 'switch_z03_replacement_request_required'; END IF;
  INSERT INTO public.outbound_requests(id, company_id, customer_id, site_id, metering_point_id, grid_owner_id, communication_route_id, authorization_document_id, request_type, source_type, source_id, status, channel_type,
      agreement_id, grid_owner_access_agreement_id, ediel_route_profile_id, business_process, message_intent, message_family, message_code, message_version, application_reference, sender_ediel_id, sender_sub_address,
      receiver_ediel_id, receiver_sub_address, ack_policy, blocking_reasons, required_admin_actions, route_decision_payload, payload, period_start, period_end, external_reference, operation_id, dispatch_batch_key,
      automation_origin, automation_key, created_by, updated_by)
    SELECT request_id, p_company_id, r.customer_id, r.site_id, r.metering_point_id, r.grid_owner_id, r.communication_route_id, r.authorization_document_id, 'supplier_switch', 'supplier_switch_request', p_switch_id, 'queued', r.channel_type,
      r.agreement_id, r.grid_owner_access_agreement_id, r.ediel_route_profile_id, r.business_process, r.message_intent, r.message_family, r.message_code, r.message_version, r.application_reference, r.sender_ediel_id, r.sender_sub_address,
      r.receiver_ediel_id, r.receiver_sub_address, r.ack_policy, r.blocking_reasons, r.required_admin_actions, r.route_decision_payload, r.payload, r.period_start, r.period_end, r.external_reference, r.operation_id, r.dispatch_batch_key,
      r.automation_origin, r.automation_key, p_actor_user_id, p_actor_user_id
    FROM jsonb_populate_record(NULL::public.outbound_requests, p_outbound_request) r;
  INSERT INTO public.outbound_dispatch_events(company_id, outbound_request_id, event_type, event_status, message, created_by)
    VALUES (p_company_id, request_id, 'queued', 'queued', 'Ersätter ett tidigare försök som inte skickades.', p_actor_user_id);
  -- Driften har en nyckel från meddelandet till utskicket. Därför länkas utkastet först när utskicket finns.
  UPDATE public.ediel_messages SET outbound_request_id = request_id WHERE id = m.id AND company_id = p_company_id AND outbound_request_id IS NULL;
  UPDATE public.ediel_message_intents SET outbound_request_id = request_id WHERE id = m.intent_id AND company_id = p_company_id AND ediel_message_id = m.id AND outbound_request_id IS NULL;
  step := public.ediel_bind_switch_original_v1(p_company_id, p_switch_id, m.id, p_actor_user_id);
  IF step ->> 'status' IS DISTINCT FROM 'bound' OR step ->> 'messageId' IS DISTINCT FROM m.id::text THEN RAISE EXCEPTION 'switch_z03_replacement_not_bound'; END IF;
  step := public.gridex_enqueue_normal_supplier_switch_v1(p_company_id, p_switch_id, m.intent_id, m.id, request_id, p_actor_user_id, p_expected_payload_hash);
  IF step ->> 'status' IS DISTINCT FROM 'queued' OR step ->> 'messageId' IS DISTINCT FROM m.id::text THEN RAISE EXCEPTION 'switch_z03_replacement_not_queued:%', step ->> 'reason'; END IF;
  RETURN step || jsonb_build_object('cancelledMessageIds', result -> 'cancelledMessageIds');
EXCEPTION
  WHEN lock_not_available THEN
    RETURN jsonb_build_object('status', 'kept', 'reason', 'busy');
  WHEN unique_violation THEN
    -- Ett annat utskick i ärendet är fortfarande levande. Allt ovan är återställt.
    GET STACKED DIAGNOSTICS blocked_table = TABLE_NAME;
    IF blocked_table IS DISTINCT FROM 'outbound_requests' THEN RAISE; END IF;
    RETURN jsonb_build_object('status', 'kept', 'reason', 'open_request');
END
$$;

-- ---------------------------------------------------------------------------
-- Behörigheter: bara servern kör kommandot, de interna funktionerna når ingen klient.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION gridex_customer_masterdata.declaration_at_v1(uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_customer_masterdata.replaced_from_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_customer_masterdata.stopped_from_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_customer_masterdata.sent_basis_v1(gridex_customer_masterdata.preparations, public.ediel_messages) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_revoke_customer_masterdata_source_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION gridex_supply_rescission.pdf_page_count_v1(bytea) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_received_sources.release_unsent_switch_z03_v1(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_replace_unsent_switch_z03_v1(uuid, uuid, text, uuid, uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_revoke_customer_masterdata_source_v1(uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ediel_replace_unsent_switch_z03_v1(uuid, uuid, text, uuid, uuid, text, uuid, jsonb) TO service_role;
