-- NY.41. Behåll prövning, källordning, lås och signaturkontroller från
-- 20261230000000. Endast aktuell folkbokföringsadress får nya delrader.
BEGIN;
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
   -- NY.41. Klassificera endast de registrerade raderna. Fälten i
   -- signerade deklarationer och bekräftade kundhändelser är redan ordnade.
   DECLARE
    part text;
    slot integer;
    lines text[] := ARRAY['','',''];
    names jsonb;
    given_name text := nullif(btrim(person.first_name),'');
    family_name text := nullif(btrim(person.last_name),'');
    separate_names boolean;
   BEGIN
    FOREACH part IN ARRAY ARRAY[address.street_1,address.street_2] LOOP
     part := nullif(btrim(part),'');
     IF part IS NULL THEN CONTINUE; END IF;
     IF part ~* '^c/o$' OR part ~ '[[:cntrl:]]' THEN
      RETURN jsonb_build_object('status','held','missing',ARRAY['registered_address_parts_invalid']);
     END IF;
     slot := CASE WHEN part ~* '^box +[^ ]' THEN 2 WHEN part ~* '^c/o.' THEN 3 ELSE 1 END;
     IF lines[slot]<>'' THEN
      RETURN jsonb_build_object('status','held','missing',ARRAY['registered_address_parts_ambiguous']);
     END IF;
     lines[slot] := part;
    END LOOP;

    -- Dela aldrig ett fritt angivet namn på blanksteg. Använd separata
    -- personnamn endast när de är fullständiga och stämmer med helnamnet.
    separate_names := person.customer_type='private' AND identity->>'qualifier'='SE2'
      AND nullif(btrim(person.company_name),'') IS NULL
      AND given_name IS NOT NULL AND family_name IS NOT NULL
      AND (name IS NULL OR btrim(name) IN (given_name||' '||family_name,family_name||' '||given_name));
    names := CASE WHEN separate_names THEN jsonb_build_array(family_name,given_name)
      WHEN length(name)<=35 THEN jsonb_build_array(name)
      WHEN length(name)<=70 THEN jsonb_build_array(substr(name,1,35),substr(name,36))
      ELSE '[]'::jsonb END;
    masterdata := jsonb_build_object('nameParts',names,
      'streetParts',lines[1:CASE WHEN lines[3]<>'' THEN 3 WHEN lines[2]<>'' THEN 2 ELSE 1 END],
      'postalCode',address.postal_code,'city',address.city,'country',address.country);
    source_kind:='registered_customer_address';source_reference:=address.id::text;
    source:=jsonb_build_object('customer',jsonb_build_object('id',person.id,'org_number',person.org_number,'personal_number',person.personal_number,'company_name',person.company_name,'full_name',person.full_name,'name',person.name),'address',to_jsonb(address));
    IF separate_names THEN
     source := jsonb_set(source,'{customer}',(source->'customer')||
       jsonb_build_object('first_name',person.first_name,'last_name',person.last_name));
    END IF;
   END;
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
COMMIT;
