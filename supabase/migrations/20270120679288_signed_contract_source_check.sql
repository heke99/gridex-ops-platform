-- EIFS 2025:1 10 kap. 1 §. En behörig handläggare får själv intyga kundens PDF.
-- Bara källor för leverantörsbyte. Ingen ny tilldelning av behörighet, leverans,
-- aktivering, historisk omklassificering eller ändring av gallringsreglerna.
BEGIN;
SET LOCAL check_function_bodies = on;

-- Läs uppgifterna inom samma bolag och utan att ersätta en okänd folkbokföringsadress
-- med fakturaadressen. Ingen fri namnsträng delas upp. Endast en entydig adress.
CREATE FUNCTION gridex_contract_source_intake.facts_v1(ct public.customer_contracts)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 u public.customers%rowtype;
 s public.customer_sites%rowtype;
 m public.metering_points%rowtype;
 a public.customer_addresses%rowtype;
 n text;
 given text;
 family text;
 identity text;
 personal boolean;
 names jsonb;
 lines text[]:=ARRAY['','',''];
 line text;
 slot integer;
 number text;
 day date:=ct.starts_at;
BEGIN
 IF gridex_protected_customers.is_protected_v1(ct.company_id,ct.customer_id) IS DISTINCT FROM false THEN
   RETURN jsonb_build_object('gap','permission');
 END IF;
 SELECT * INTO u FROM public.customers WHERE id=ct.customer_id AND company_id=ct.company_id FOR SHARE;
 SELECT * INTO s FROM public.customer_sites WHERE id=coalesce(ct.customer_site_id,ct.site_id)
    AND customer_id=ct.customer_id AND company_id=ct.company_id FOR SHARE;
 SELECT * INTO m FROM public.metering_points WHERE id=ct.metering_point_id AND company_id=ct.company_id
    AND customer_id=ct.customer_id AND site_id=s.id AND (customer_site_id IS NULL OR customer_site_id=s.id) FOR SHARE;
 IF u.id IS NULL OR u.archived_at IS NOT NULL OR u.anonymized_at IS NOT NULL THEN RETURN '{"gap":"scope"}'; END IF;
 IF s.id IS NULL OR m.id IS NULL OR s.closed_at IS NOT NULL OR m.archived_at IS NOT NULL OR m.closed_at IS NOT NULL OR
    (ct.site_id IS NOT NULL AND ct.site_id<>s.id) THEN RETURN '{"gap":"point"}'; END IF;
 number:=coalesce(nullif(m.ediel_metering_point_id,''),nullif(m.meter_point_id,''));
 IF (number ~ '^[0-9]{18}$') IS NOT TRUE OR s.normalized_facility_id IS DISTINCT FROM number OR
    (nullif(m.metering_point_id,'') IS NOT NULL AND m.metering_point_id<>number) OR
    (nullif(m.meter_point_id,'') IS NOT NULL AND m.meter_point_id<>number) THEN RETURN '{"gap":"point"}'; END IF;
 IF nullif(btrim(m.grid_owner_ediel_id),'') IS NULL OR nullif(btrim(m.grid_area_code),'') IS NULL
    OR (s.grid_owner_id IS NOT NULL AND s.grid_owner_id IS DISTINCT FROM m.grid_owner_id) THEN RETURN '{"gap":"network"}'; END IF;
 IF day IS NULL OR NOT isfinite(day) OR ct.ends_at<day THEN RETURN '{"gap":"date"}'; END IF;
 personal:=u.customer_type='private';
 identity:=public.gridex_normalize_swedish_identity(CASE WHEN personal THEN u.personal_number ELSE u.org_number END,
    CASE WHEN personal THEN 'person' ELSE 'organization' END,(statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
 IF personal IS NULL OR identity IS NULL OR NOT public.gridex_luhn_valid(right(identity,10))
    OR (personal AND nullif(u.org_number,'') IS NOT NULL) THEN RETURN '{"gap":"identity"}'; END IF;
 n:=nullif(btrim(CASE WHEN personal THEN u.full_name ELSE u.company_name END),'');
 given:=nullif(btrim(u.first_name),''); family:=nullif(btrim(u.last_name),'');
 IF personal AND given IS NOT NULL AND family IS NOT NULL THEN
   IF n IS NOT NULL AND n NOT IN (given||' '||family,family||' '||given) THEN RETURN '{"gap":"name"}'; END IF;
   names:=jsonb_build_array(family,given);
 ELSIF n IS NULL OR length(n)>70 THEN RETURN '{"gap":"name"}';
 ELSIF length(n)>35 THEN names:=jsonb_build_array(left(n,35),substr(n,36));
 ELSE names:=jsonb_build_array(n);
 END IF;
 BEGIN
   SELECT * INTO STRICT a FROM public.customer_addresses WHERE customer_id=u.id AND company_id=ct.company_id
     AND type='registered' AND is_active AND (moved_in_at IS NULL OR moved_in_at<=day)
     AND (moved_out_at IS NULL OR day<moved_out_at) FOR SHARE;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN '{"gap":"address"}';
 END;
 FOREACH line IN ARRAY ARRAY[a.street_1,a.street_2] LOOP
   line:=nullif(btrim(line),'');
   IF line IS NULL THEN CONTINUE; END IF;
   slot:=CASE WHEN line ~* '^box +[^ ]' THEN 2 WHEN line ~* '^c/o.+' THEN 3 ELSE 1 END;
   IF lines[slot]<>'' OR line ~* '^c/o$' THEN RETURN '{"gap":"address"}'; END IF;
   lines[slot]:=line;
 END LOOP;
 IF nullif(btrim(a.postal_code),'') IS NULL OR nullif(btrim(a.city),'') IS NULL OR lines=ARRAY['','',''] THEN
   RETURN '{"gap":"address"}';
 END IF;
 RETURN jsonb_build_object('name',names,'identity',jsonb_build_object('agency','260',
      'qualifier',CASE WHEN personal THEN 'SE2' ELSE 'SE1' END,'id',identity),
    'address',jsonb_build_object('streetParts',lines[1:CASE WHEN lines[3]<>'' THEN 3 WHEN lines[2]<>'' THEN 2 ELSE 1 END],
      'city',a.city,'postalCode',a.postal_code,'country',a.country),
    'point',jsonb_build_array(s.id,m.id,number),'network',jsonb_build_array(m.grid_owner_ediel_id,m.grid_area_code),
    'date',day);
END $$;

-- Avtalet binder varje fält till dess värde vid accept. Inga nya kopior av
-- personnummer, namn eller adress i signaturloggen. Ofullständiga avtal kan
-- fortfarande signeras men ger aldrig ett automatiskt intyg i efterhand.
CREATE FUNCTION gridex_contract_source_intake.bound_v1(ct public.customer_contracts, method text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT jsonb_object_agg(k,encode(sha256(convert_to(jsonb_build_array(ct.company_id,ct.id,ct.customer_id,k,v)::text,'UTF8')),'hex'))
    || coalesce(jsonb_object_agg('gap',v) FILTER (WHERE k='gap'),'{}'::jsonb)
    || jsonb_build_object('requestedMethod',CASE WHEN method IN ('Z03','Z04') THEN method END)
 FROM jsonb_each(gridex_contract_source_intake.facts_v1(ct)) f(k,v)
$$;

-- Läs aldrig en ändrad kundrad som om den hade signerats. Den som registrerar
-- ett skannat avtal måste därutöver själv ha jämfört med det signerade originalet.
CREATE FUNCTION gridex_contract_source_intake.check_v1(ct public.customer_contracts, facts jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 sig jsonb:=ct.signature_snapshot;
 expected jsonb;
 k text;
 poa uuid;
 authz public.powers_of_attorney%rowtype;
 official_name text;
 alt_name text;
BEGIN
 IF EXISTS(SELECT FROM public.customer_cases WHERE company_id=ct.company_id AND customer_id=ct.customer_id
    AND case_type='contract_validity_disputed' AND status NOT IN ('resolved','closed','cancelled')
    AND (customer_contract_id IS NULL OR customer_contract_id=ct.id)) THEN RETURN 'dispute'; END IF;
 IF ct.id IS NULL OR (ct.status IN ('signed','active')) IS NOT TRUE OR ct.signed_at IS NULL OR ct.signed_at>statement_timestamp()
    OR nullif(ct.signed_version,'') IS NULL OR ct.signed_version IS DISTINCT FROM ct.contract_version
    OR sig->>'company_id' IS DISTINCT FROM ct.company_id::text OR sig->>'contract_id' IS DISTINCT FROM ct.id::text
    OR sig->>'customer_id' IS DISTINCT FROM ct.customer_id::text OR ct.signature_snapshot_sha256 IS NULL
    OR ct.signature_snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(sig::text,'UTF8')),'hex') THEN RETURN 'signature'; END IF;
 IF facts->>'gap' IS NOT NULL THEN RETURN facts->>'gap'; END IF;
 IF ct.withdrawal_requested_at IS NOT NULL OR ct.ended_at IS NOT NULL OR ct.starts_at IS NULL
    OR ct.starts_at<(ct.signed_at AT TIME ZONE 'Europe/Stockholm')::date THEN RETURN 'date'; END IF;
 IF sig->>'schema' IN ('gridex_imported_signed_contract_v1','gridex_online_contract_signature_v2') THEN
   IF NOT EXISTS(SELECT FROM public.customer_contract_evidence e WHERE e.company_id=ct.company_id AND e.customer_contract_id=ct.id
         AND e.evidence_type=CASE WHEN sig->>'schema'='gridex_imported_signed_contract_v1' THEN 'imported_signed_contract' ELSE 'online_acceptance' END
         AND e.captured_at=ct.signed_at AND e.evidence_snapshot=sig AND e.evidence_sha256=ct.signature_snapshot_sha256)
      THEN RETURN 'signature'; END IF;
   IF sig->>'schema'='gridex_imported_signed_contract_v1' THEN
     IF sig->>'signing_method' IS DISTINCT FROM 'imported_signed_document' OR nullif(sig->>'imported_by','') IS NULL
        OR sig->>'signed_document_sha256' IS DISTINCT FROM ct.document_sha256 THEN RETURN 'signature'; END IF;
     IF (sig->>'declared_signed_date')::date IS NULL OR (sig->>'declared_signed_date')::date>
        (ct.signed_at AT TIME ZONE 'Europe/Stockholm')::date THEN RETURN 'date'; END IF;
   ELSIF NOT EXISTS(SELECT FROM public.customer_contract_signature_requests r WHERE r.company_id=ct.company_id AND r.customer_id=ct.customer_id
     AND r.customer_contract_id=ct.id AND r.id::text=sig->>'signature_request_id' AND r.used_at=ct.signed_at AND r.revoked_at IS NULL)
     THEN RETURN 'signature';
   END IF;
 ELSIF sig->>'schema'='gridex_website_contract_signature_v2' THEN
   IF NOT EXISTS(SELECT FROM public.customer_legal_acceptances l WHERE l.company_id=ct.company_id AND l.customer_id=ct.customer_id
     AND l.contract_id=ct.id AND l.accepted_at=ct.signed_at AND l.contract_application_id::text=sig->>'application_id'
     AND l.legal_bundle_version_document_id IS NOT NULL AND l.acceptance_type='terms') THEN RETURN 'signature'; END IF;
 ELSE RETURN 'signature';
 END IF;
 IF sig#>>'{switch_basis,gap}' IS NOT NULL THEN RETURN sig#>>'{switch_basis,gap}'; END IF;
 IF sig ? 'switch_basis' THEN
   expected:=gridex_contract_source_intake.bound_v1(ct,sig#>>'{switch_basis,requestedMethod}');
   FOREACH k IN ARRAY ARRAY['name','identity','point','network','address','date'] LOOP
     IF sig->'switch_basis'->>k IS DISTINCT FROM expected->>k THEN RETURN k; END IF;
   END LOOP;
 END IF;
 poa:=public.gridex_supplier_switch_power_of_attorney_v1(ct.company_id,ct.id,statement_timestamp());
 IF poa IS NULL OR (sig#>>'{power_of_attorney_snapshot,power_of_attorney_id}' IS NOT NULL AND
     sig#>>'{power_of_attorney_snapshot,power_of_attorney_id}'<>poa::text) THEN RETURN 'poa'; END IF;
 SELECT * INTO authz FROM public.powers_of_attorney WHERE id=poa AND company_id=ct.company_id AND customer_id=ct.customer_id FOR SHARE;
 IF authz.id IS NULL OR (authz.source='ops_online_signature' AND (
   sig->>'schema' IS DISTINCT FROM 'gridex_online_contract_signature_v2'
   OR sig->>'signature_request_id' IS DISTINCT FROM authz.evidence_payload->>'signature_request_id'
   OR authz.document_id IS NULL OR authz.metadata->>'online_signature_archive_pending' IS DISTINCT FROM 'false'
   OR authz.evidence_payload->>'signature_snapshot_sha256' IS DISTINCT FROM ct.signature_snapshot_sha256
   OR authz.fullmakt_snapshot IS DISTINCT FROM sig->'power_of_attorney_snapshot')) THEN RETURN 'poa'; END IF;
 IF facts#>>'{identity,qualifier}'='SE2' THEN
   official_name:=concat_ws(' ',facts#>>'{name,1}',facts#>>'{name,0}');
   alt_name:=concat_ws(' ',facts#>>'{name,0}',facts#>>'{name,1}');
   IF (btrim(authz.signer_name) IN (official_name,alt_name)) IS NOT TRUE THEN RETURN 'name'; END IF;
   IF sig->>'schema'='gridex_online_contract_signature_v2' THEN
     IF sig#>>'{customer_identity_snapshot,customer_id}' IS DISTINCT FROM ct.customer_id::text THEN RETURN 'identity'; END IF;
     IF (btrim(sig#>>'{customer_identity_snapshot,full_name}') IN (official_name,alt_name)) IS NOT TRUE THEN RETURN 'name'; END IF;
   END IF;
   IF nullif(btrim(authz.signer_identity_number),'') IS NULL OR public.gridex_normalize_swedish_identity(
       authz.signer_identity_number,'person',(ct.signed_at AT TIME ZONE 'Europe/Stockholm')::date)
       IS DISTINCT FROM facts#>>'{identity,id}' THEN RETURN 'identity'; END IF;
 END IF;
 RETURN NULL;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN 'signature';
END $$;

-- Ett klick inklusive begärd mätmetod. Behåll v2 och dess ordinarie kö vid
-- väntande ny affär. Samma begäran kan aldrig få ett annat värde vid omförsök.
CREATE FUNCTION public.gridex_finalize_customer_contract_signature_v3(
 p_token_hash text, p_signed_ip_hash text, p_signed_user_agent text, p_signer_ip text,
 p_poa_accepted boolean, p_poa_scopes text[], p_poa_terms_version text, p_requested_method text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE r public.customer_contract_signature_requests%rowtype;
 ct public.customer_contracts%rowtype;
 binding jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR (p_requested_method IN ('Z03','Z04')) IS NOT TRUE THEN
   RAISE EXCEPTION 'signature_method_required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO STRICT r FROM public.customer_contract_signature_requests WHERE token_hash=p_token_hash;
 PERFORM id FROM public.companies WHERE id=r.company_id FOR SHARE;
 SELECT * INTO STRICT ct FROM public.customer_contracts WHERE id=r.customer_contract_id AND company_id=r.company_id FOR UPDATE;
 SELECT * INTO STRICT r FROM public.customer_contract_signature_requests WHERE token_hash=p_token_hash
   AND company_id=ct.company_id AND customer_contract_id=ct.id AND customer_id=ct.customer_id FOR UPDATE;
 IF r.used_at IS NULL THEN
   binding:=gridex_contract_source_intake.bound_v1(ct,p_requested_method);
   IF r.metadata ? 'accepted_switch_basis' AND r.metadata->'accepted_switch_basis' IS DISTINCT FROM binding THEN
     RAISE EXCEPTION 'signature_request_scope_changed' USING ERRCODE='40001';
   END IF;
   UPDATE public.customer_contract_signature_requests SET metadata=coalesce(metadata,'{}'::jsonb)
     ||jsonb_build_object('accepted_switch_basis',binding) WHERE id=r.id AND company_id=r.company_id;
 END IF;
 RETURN public.gridex_finalize_customer_contract_signature_v2(p_token_hash,p_signed_ip_hash,p_signed_user_agent,
     p_signer_ip,p_poa_accepted,p_poa_scopes,p_poa_terms_version);
END $$;
REVOKE ALL ON FUNCTION public.gridex_finalize_customer_contract_signature_v3(text,text,text,text,boolean,text[],text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_finalize_customer_contract_signature_v3(text,text,text,text,boolean,text[],text,text) TO service_role;

-- Ändra bara de namngivna satserna före ordinarie signaturhash, även för
-- väntande avtal. Om webbaccept väntar sparas bindningen vid mottagandet.
DO $bind$
DECLARE
 target constant regprocedure := 'public.gridex_finalize_website_before_new_business_v1(uuid,uuid,uuid,uuid,text,timestamptz,jsonb,jsonb,jsonb,text,text,text)'::regprocedure;
 original text;
 expected text;
 definition text;
 anchor text;
BEGIN
 definition:=pg_get_functiondef('public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)'::regprocedure);
 anchor:='v_signature_hash:=encode(extensions.digest(convert_to(v_signature::text,';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_link_signature'; END IF;
 EXECUTE replace(definition,anchor,$change$
  IF v_request.metadata ? 'accepted_switch_basis' THEN
    v_signature:=v_signature||jsonb_build_object('switch_basis',v_request.metadata->'accepted_switch_basis');
  END IF;
  $change$||anchor);

 definition:=pg_get_functiondef('public.gridex_finalize_website_contract_signature(uuid,uuid,uuid,uuid,text,timestamptz,jsonb,jsonb,jsonb,text,text,text)'::regprocedure);
 anchor:='DECLARE v_hold text;';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_website_signature'; END IF;
 definition:=replace(definition,anchor,anchor||' v_signed public.customer_contracts%rowtype;');
 anchor:=' BEGIN'||chr(10)||'  RETURN public.gridex_finalize_website_before_new_business_v1(';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_website_signature'; END IF;
 EXECUTE replace(definition,anchor,$change$
 IF p_signature_snapshot ? 'switch_basis' THEN RAISE EXCEPTION 'website_signature_derived_fields_only'; END IF;
 IF p_signature_snapshot->>'requested_metering_method' IN ('Z03','Z04') THEN
   SELECT * INTO STRICT v_signed FROM public.customer_contracts WHERE company_id=p_company_id AND id=p_contract_id
     AND customer_id::text=p_signature_snapshot->>'customer_id' FOR UPDATE;
   p_signature_snapshot:=p_signature_snapshot||jsonb_build_object('switch_basis',
     gridex_contract_source_intake.bound_v1(v_signed,p_signature_snapshot->>'requested_metering_method'));
 END IF;
$change$||anchor);
 -- Samma låsta acceptans får aldrig skapa ytterligare en signering.
 -- En redan signerad länk får inte tas över av webbens uppföljning.
 SELECT prosrc INTO STRICT original FROM pg_catalog.pg_proc WHERE oid=target;
 definition:=pg_get_functiondef(target);
 CASE encode(sha256(convert_to(original,'UTF8')),'hex')
 WHEN '9f915bc2ee4bb2599c531185b6e43a0a7c511671a41ba203b9bcb8728219788b' THEN
   expected:='bd97b136158c276549b805bd030184326037f91b8bfe347122869949d45851db';
 anchor:='  insert into public.customer_legal_acceptances(';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_website_acceptance'; END IF;
 definition:=replace(definition,anchor,$change$
  IF v_contract.signed_at IS NOT NULL THEN
    IF v_contract.status IS DISTINCT FROM 'signed' OR v_contract.signed_at IS DISTINCT FROM p_accepted_at
      OR p_signature_snapshot->>'schema' IS DISTINCT FROM 'gridex_website_contract_signature_v2'
      OR p_signature_snapshot->>'application_id' IS DISTINCT FROM p_application_id::text
      OR v_contract.signature_snapshot IS DISTINCT FROM p_signature_snapshot
      OR v_contract.signature_snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(p_signature_snapshot::text,'UTF8')),'hex')
      OR v_contract.legal_versions_snapshot IS DISTINCT FROM p_legal_versions
      OR (SELECT count(DISTINCT l.legal_bundle_version_document_id) FROM public.customer_legal_acceptances l
        WHERE l.company_id=p_company_id AND l.customer_id=v_contract.customer_id AND l.contract_id=p_contract_id
          AND l.contract_application_id=p_application_id AND l.accepted_at=p_accepted_at)<>v_expected_count
    THEN RAISE EXCEPTION 'website_signature_already_bound' USING ERRCODE='23514'; END IF;
    v_signature_sha256:=v_contract.signature_snapshot_sha256;
    v_withdrawal_deadline:=v_contract.withdrawal_deadline_at;
  ELSE
$change$||anchor);
 anchor:='  return jsonb_build_object('||chr(10)||'    ''contract_id'',p_contract_id,';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_website_result'; END IF;
 definition:=replace(definition,anchor,'  END IF;'||chr(10)||anchor);
 anchor:='status=''signed'',signed_at=p_accepted_at,is_distance_agreement=true,';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_website_version'; END IF;
 EXECUTE replace(definition,anchor,anchor||'signed_version=contract_version,');
 WHEN 'dd0cfe1900a3bac8f5a0be7af173f97a403fa4398a1e011c86a012292312ad71' THEN
   -- Den här förlagan låser redan versionen och jämför det kanoniska kvittot.
   -- Lägg bara till kontrollen av webbkälla och exakt rättsligt underlag.
   expected:='29ca1dda2e4ad718e0e33e0b504c518341fa6becda76b97bea6d160abbfd5ae8';
   anchor:=$anchor$  if not v_sealed then
  insert into public.customer_legal_acceptances($anchor$;
   IF cardinality(string_to_array(original,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_website_acceptance'; END IF;
   EXECUTE replace(definition,anchor,$change$  IF v_sealed AND (
      p_signature_snapshot->>'schema' IS DISTINCT FROM 'gridex_website_contract_signature_v2'
      OR p_signature_snapshot->>'application_id' IS DISTINCT FROM p_application_id::text
      OR v_contract.legal_versions_snapshot IS DISTINCT FROM p_legal_versions
      OR (SELECT count(DISTINCT l.legal_bundle_version_document_id) FROM public.customer_legal_acceptances l
        WHERE l.company_id=p_company_id AND l.customer_id=v_contract.customer_id AND l.contract_id=p_contract_id
          AND l.contract_application_id=p_application_id AND l.accepted_at=p_accepted_at)<>v_expected_count
    ) THEN RAISE EXCEPTION 'website_signature_already_bound' USING ERRCODE='23514'; END IF;
$change$||anchor);
 ELSE
   RAISE EXCEPTION 'unexpected_website_signature_source';
 END CASE;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc WHERE oid=target)
     IS DISTINCT FROM expected THEN RAISE EXCEPTION 'unexpected_website_signature_result'; END IF;
END $bind$;

-- Det personliga intyget gäller registrerade avtalsuppgifter, aldrig en
-- utgivarens förklaring eller en annan typ av underlag. Varken uppdrag,
-- inloggning, aktuella rättigheter, PDF-kontroll eller originalhash ersätts.
CREATE FUNCTION gridex_contract_source_intake.single_gap_v1(a gridex_contract_source_intake.artifacts)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 ct public.customer_contracts%rowtype;
 facts jsonb;
 problem text;
 method text;
BEGIN
 IF gridex_contract_source_intake.registered_v1(a) IS NULL THEN RETURN 'review'; END IF;
 SELECT * INTO STRICT ct FROM public.customer_contracts WHERE company_id=a.company_id AND id=a.contract_id FOR SHARE;
 facts:=gridex_contract_source_intake.facts_v1(ct);
 problem:=gridex_contract_source_intake.check_v1(ct,facts);
 IF problem IS NOT NULL THEN RETURN problem; END IF;
 method:=ct.signature_snapshot#>>'{switch_basis,requestedMethod}';
 IF a.kind='contract_requested_method' THEN
   IF method IS NOT NULL AND method IS DISTINCT FROM a.claims->>'requestedMethod' THEN RETURN 'method'; END IF;
 ELSIF a.kind='masterdata_declaration' THEN
   IF a.claims->'customerIdentity' IS DISTINCT FROM facts->'identity' THEN RETURN 'identity'; END IF;
   IF a.claims#>'{endUserMasterdata,nameParts}' IS DISTINCT FROM facts->'name' THEN RETURN 'name'; END IF;
   IF (a.claims->'endUserMasterdata')-'nameParts' IS DISTINCT FROM facts->'address' THEN RETURN 'address'; END IF;
   IF NOT isfinite((a.claims->>'validFrom')::timestamptz) OR (a.claims->>'validFrom')::timestamptz>
        (ct.starts_at::timestamp AT TIME ZONE 'Etc/GMT-1') THEN RETURN 'date'; END IF;
 ELSE RETURN 'review';
 END IF;
 RETURN NULL;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN 'date';
END $$;

DO $review$
DECLARE definition text;
 anchor text;
BEGIN
 definition:=pg_get_functiondef('gridex_contract_source_intake.terminal_read_body_v1(uuid,uuid,uuid)'::regprocedure);
 anchor:='''submittedBy'',a.submitted_by';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_contract_read'; END IF;
 EXECUTE replace(definition,anchor,anchor||',''registeredFromContract'',gridex_contract_source_intake.registered_v1(a) IS NOT NULL');

 definition:=pg_get_functiondef('gridex_contract_source_intake.current_v1(uuid,text,uuid)'::regprocedure);
 anchor:='OR r.actor_user_id=a.submitted_by OR';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_contract_consumer'; END IF;
 EXECUTE replace(definition,anchor,'OR (r.actor_user_id=a.submitted_by AND gridex_contract_source_intake.single_gap_v1(a) IS NOT NULL) OR');

 definition:=pg_get_functiondef('gridex_contract_source_intake.terminal_review_body_v1(uuid,uuid,uuid,jsonb)'::regprocedure);
 anchor:='IF p_actor_user_id=a.submitted_by OR (SELECT array_agg';
 IF cardinality(string_to_array(definition,anchor))<>2 THEN RAISE EXCEPTION 'unexpected_contract_review'; END IF;
 EXECUTE replace(definition,anchor,$change$
 IF p_actor_user_id=a.submitted_by AND (p_review->>'decision' IS DISTINCT FROM 'approve'
   OR left(coalesce(p_review->>'reason',''),length('Kontrollerat mot signerat original. '))<>'Kontrollerat mot signerat original. '
   OR nullif(btrim(substr(p_review->>'reason',length('Kontrollerat mot signerat original. ')+1)),'') IS NULL
   OR gridex_contract_source_intake.registered_v1(a) IS NULL
   OR EXISTS(SELECT FROM gridex_contract_source_intake.reviews history WHERE history.artifact_id=a.id AND history.outcome IN ('held','rejected'))) THEN
   RAISE EXCEPTION 'contract_intake_independent_exact_hash_bound_review_required';
 END IF;
 IF p_actor_user_id=a.submitted_by THEN
   PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'archive',a.kind);
   IF gridex_contract_source_intake.single_gap_v1(a) IS NOT NULL THEN
     RAISE EXCEPTION 'contract_check_%',gridex_contract_source_intake.single_gap_v1(a);
   END IF;
 END IF;
 IF (SELECT array_agg$change$);
END $review$;

-- Automatiskt underlag kan enbart hämtas ur ett digitalt avtal. Båda
-- arkivposterna, kontrollerna och journalen ligger i samma transaktion.
CREATE FUNCTION gridex_contract_source_intake.persist_signed_v1(
 ct public.customer_contracts, actor uuid, env text, k text, pdf bytea, claims jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET timezone TO 'UTC' AS $$
DECLARE
 s jsonb;
 packet bytea;
 a gridex_contract_source_intake.artifacts%rowtype;
 r uuid;
 digest text;
 instant timestamptz;
BEGIN
 PERFORM gridex_contract_source_intake.actor_v1(ct.company_id,actor,'archive',k,false);
 PERFORM gridex_contract_source_intake.actor_v1(ct.company_id,actor,'review',k,false);
 s:=gridex_contract_source_intake.scope_v1(ct.company_id,ct.id,env,k);
 IF (octet_length(pdf) BETWEEN 5 AND 10485760) IS NOT TRUE OR substring(pdf FROM 1 FOR 5)<>convert_to('%PDF-','UTF8')
   OR encode(sha256(pdf),'hex') IS DISTINCT FROM s->>'agreementHash' THEN RAISE EXCEPTION 'contract_check_evidence'; END IF;
 packet:=convert_to(jsonb_build_object('format','ediel_contract_registered_source_v1','kind',k,'environment',env,
   'contractId',ct.id,'agreementHash',s->>'agreementHash','claims',claims)::text,'UTF8');
 INSERT INTO gridex_contract_source_intake.artifacts(company_id,environment,kind,contract_id,contract_document_id,
    native_scope,claims,agreement_original,agreement_sha256,source_original,source_sha256,claims_hash,submitted_by)
 VALUES(ct.company_id,env,k,ct.id,(s->>'contractDocumentId')::uuid,s,claims,pdf,s->>'agreementHash',
    packet,encode(sha256(packet),'hex'),encode(sha256(convert_to(claims::text,'UTF8')),'hex'),actor)
 RETURNING * INTO a;
 IF gridex_contract_source_intake.single_gap_v1(a) IS NOT NULL OR gridex_contract_source_intake.receipt_v1(a) IS NULL
   OR gridex_contract_source_intake.claims_valid_v1(a) IS NOT TRUE THEN RAISE EXCEPTION 'contract_check_evidence'; END IF;
 instant:=clock_timestamp();
 digest:=gridex_contract_source_intake.materialize_v1(a,actor,instant);
 INSERT INTO gridex_contract_source_intake.reviews(artifact_id,company_id,actor_user_id,outcome,reason,missing)
 VALUES(a.id,ct.company_id,actor,'approved','Automatisk kontroll av kundens digitala avtal, utan manuell attest.','[]') RETURNING id INTO r;
 INSERT INTO gridex_contract_source_intake.qualifications(artifact_id,target_id,review_id,company_id,kind,row_hash,approved_by,approved_at)
 VALUES(a.id,a.target_id,r,ct.company_id,k,digest,actor,instant);
 IF gridex_contract_source_intake.current_v1(ct.company_id,k,a.target_id) IS NOT TRUE THEN
   RAISE EXCEPTION 'contract_check_review';
 END IF;
 INSERT INTO public.audit_logs(actor_user_id,company_id,entity_type,entity_id,action,metadata)
 SELECT actor,ct.company_id,'ediel_contract_source',a.id,event,jsonb_build_object('kind',k,'contractId',ct.id,
   'mode','automatic_signed_contract','sourceHash',a.source_sha256,'agreementHash',a.agreement_sha256,
   'signatureHash',ct.signature_snapshot_sha256,'claimsHash',a.claims_hash,'reviewId',r,'outcome','approved')
 FROM unnest(ARRAY['ediel.contract_original.archived','ediel.contract_original.reviewed']) AS events(event);
END $$;

CREATE FUNCTION public.ediel_ensure_signed_contract_sources_v1(
 p_company_id uuid, p_contract_id uuid, p_customer_id uuid, p_site_id uuid, p_point_id uuid,
 p_actor_user_id uuid, p_environment text, p_at timestamptz, p_check_only boolean, p_agreement_base64 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET timezone TO 'UTC' AS $$
DECLARE
 ct public.customer_contracts%rowtype;
 s jsonb; facts jsonb; base jsonb; reason text; method text; pdf bytea;
 k text;
 response jsonb;
 exists_method boolean;
 exists_identity boolean;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_check_only IS NULL OR (p_environment IN ('test','production')) IS NOT TRUE
    OR (p_check_only AND p_agreement_base64 IS NOT NULL) THEN RAISE EXCEPTION 'contract_check_permission' USING ERRCODE='42501'; END IF;
 PERFORM gridex_contract_source_intake.lock_graph_v1();
 -- Bekräfta uppdraget under lås innan vi läser någon avtalsrad.
 IF NOT EXISTS(SELECT FROM public.company_memberships WHERE company_id=p_company_id AND user_id=p_actor_user_id
    AND is_active AND status='active' AND accepted_at IS NOT NULL) THEN RETURN '{"ok":false,"status":"held","reason":"permission"}'; END IF;
 SELECT * INTO ct FROM public.customer_contracts WHERE id=p_contract_id AND company_id=p_company_id AND customer_id=p_customer_id
    AND coalesce(customer_site_id,site_id)=p_site_id AND metering_point_id=p_point_id FOR UPDATE;
 IF ct.id IS NULL OR ct.energy_direction IS DISTINCT FROM 'consumption' THEN RETURN '{"status":"held","reason":"scope"}'; END IF;
 IF isfinite(p_at) IS NOT TRUE OR (p_at AT TIME ZONE 'Etc/GMT-1')::date IS DISTINCT FROM ct.starts_at THEN
    RETURN '{"status":"held","reason":"date"}';
 END IF;
 IF EXISTS(SELECT FROM public.customer_cases WHERE company_id=p_company_id AND customer_id=p_customer_id
    AND case_type='contract_validity_disputed' AND status NOT IN ('resolved','closed','cancelled')
    AND (customer_contract_id IS NULL OR customer_contract_id=ct.id)) THEN RETURN '{"status":"held","reason":"dispute"}'; END IF;
 response:=jsonb_build_object('companyId',ct.company_id,'contractId',ct.id,'customerId',ct.customer_id,'siteId',p_site_id,
    'meteringPointId',ct.metering_point_id,'environment',p_environment,'actorUserId',p_actor_user_id,'at',p_at);
 PERFORM pg_advisory_xact_lock(hashtextextended('contract-original-intake:'||p_company_id::text||':'||ct.id::text,0));
 SELECT coalesce(bool_or(kind='contract_requested_method'),false),coalesce(bool_or(kind='masterdata_declaration'),false)
 INTO exists_method,exists_identity FROM gridex_contract_source_intake.artifacts
 WHERE company_id=p_company_id AND contract_id=ct.id AND environment=p_environment;
 -- Befintliga utgivarkällor, spärrade versioner och rättelser avgörs av
 -- ordinarie urval, aldrig genom att byta ut dem mot en ny automatisk källa.
 IF exists_method OR exists_identity THEN
   IF NOT EXISTS(SELECT FROM gridex_contract_source_intake.artifacts a
      WHERE a.company_id=p_company_id AND a.contract_id=ct.id AND a.environment=p_environment AND a.issuer_key_id IS NULL
        AND a.kind IN ('masterdata_declaration','contract_requested_method')) THEN
     RETURN response||'{"status":"ready"}'::jsonb;
   END IF;
 END IF;
 facts:=gridex_contract_source_intake.facts_v1(ct);
 reason:=gridex_contract_source_intake.check_v1(ct,facts);
 IF reason IS NOT NULL THEN RETURN jsonb_build_object('status','held','reason',reason); END IF;
 IF exists_method OR exists_identity THEN
    IF NOT exists_method THEN RETURN '{"status":"held","reason":"method"}'; END IF;
    RETURN response||'{"status":"ready"}'::jsonb;
 END IF;
 IF ct.signature_snapshot->>'schema' NOT IN ('gridex_website_contract_signature_v2','gridex_online_contract_signature_v2')
    OR p_check_only THEN RETURN '{"status":"held","reason":"review"}'; END IF;
 method:=ct.signature_snapshot#>>'{switch_basis,requestedMethod}';
 IF (method IN ('Z03','Z04')) IS NOT TRUE THEN RETURN '{"status":"held","reason":"method"}'; END IF;
 FOREACH k IN ARRAY ARRAY['masterdata_declaration','contract_requested_method'] LOOP
   PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'archive',k,false);
   PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'review',k,false);
 END LOOP;
 s:=gridex_contract_source_intake.scope_v1(p_company_id,ct.id,p_environment,'contract_requested_method');
 IF p_agreement_base64 IS NULL THEN
   RETURN response||jsonb_build_object('status','pdf_required','sha',s->>'agreementHash','bucket',s->>'storageBucket','path',s->>'storagePath');
 END IF;
 IF length(p_agreement_base64)>13981016 THEN RETURN '{"status":"held","reason":"evidence"}'; END IF;
 pdf:=decode(p_agreement_base64,'base64');
 IF replace(encode(pdf,'base64'),E'\n','') IS DISTINCT FROM p_agreement_base64 THEN RETURN '{"status":"held","reason":"evidence"}'; END IF;
 base:=jsonb_build_object('sourceReference','Signerat avtal '||ct.id::text,'sourceVersion',ct.signature_snapshot_sha256);
 PERFORM gridex_contract_source_intake.persist_signed_v1(ct,p_actor_user_id,p_environment,'masterdata_declaration',pdf,
   base||jsonb_build_object('customerIdentity',facts->'identity','endUserMasterdata',(facts->'address')||jsonb_build_object('nameParts',facts->'name'),
     'validFrom',ct.starts_at::text||'T00:00:00+01:00','validTo',NULL));
 PERFORM gridex_contract_source_intake.persist_signed_v1(ct,p_actor_user_id,p_environment,'contract_requested_method',pdf,
   base||jsonb_build_object('requestedMethod',method,'previousDeclarationId',NULL));
 RETURN response||'{"status":"ready"}'::jsonb;
EXCEPTION
 WHEN insufficient_privilege THEN RETURN '{"status":"held","reason":"permission"}';
 WHEN raise_exception THEN
   RETURN jsonb_build_object('status','held','reason',CASE SQLERRM
    WHEN 'contract_intake_current_company_network_source_required' THEN 'network'
    WHEN 'contract_intake_actual_signed_contract_tuple_required' THEN 'signature'
    WHEN 'contract_check_review' THEN 'review' ELSE 'evidence' END);
 WHEN invalid_text_representation OR invalid_parameter_value OR unique_violation OR check_violation OR foreign_key_violation THEN
   RETURN '{"status":"held","reason":"evidence"}';
END $$;
REVOKE ALL ON FUNCTION gridex_contract_source_intake.facts_v1(public.customer_contracts) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_contract_source_intake.bound_v1(public.customer_contracts,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_contract_source_intake.check_v1(public.customer_contracts,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_contract_source_intake.single_gap_v1(gridex_contract_source_intake.artifacts) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_contract_source_intake.persist_signed_v1(public.customer_contracts,uuid,text,text,bytea,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_ensure_signed_contract_sources_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,timestamptz,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_ensure_signed_contract_sources_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,timestamptz,boolean,text) TO service_role;
COMMIT;
