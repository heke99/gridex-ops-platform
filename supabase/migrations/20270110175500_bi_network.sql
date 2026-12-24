-- NY.32, R5.25. Independent BI chain. Keep the existing registry's authenticated
-- source, key, representation, revocation and two-person checks. Separate version
-- heads ensure that a BI approval cannot supersede a supplier's network source.
BEGIN;
SET LOCAL check_function_bodies = on;
CREATE TABLE gridex_network_registry_sources.bi_origins(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),artifact_id uuid NOT NULL UNIQUE REFERENCES gridex_network_registry_sources.artifacts(id),review_id uuid NOT NULL UNIQUE REFERENCES gridex_network_registry_sources.reviews(id),company_id uuid NOT NULL,environment text NOT NULL,network_actor_id uuid NOT NULL,registry_version text NOT NULL,previous_version_id uuid UNIQUE REFERENCES gridex_network_registry_sources.bi_origins(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(company_id,environment,network_actor_id,registry_version));
DO $$DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['bi_origins'] LOOP
 EXECUTE format('ALTER TABLE gridex_network_registry_sources.%I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE gridex_network_registry_sources.%I FORCE ROW LEVEL SECURITY',t);EXECUTE format('REVOKE ALL ON gridex_network_registry_sources.%I FROM PUBLIC,anon,authenticated,service_role',t);
 EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON gridex_network_registry_sources.%I FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1()',t||'_immutable',t);EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON gridex_network_registry_sources.%I FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.permission_transition_immutable_v1()',t||'_no_truncate',t);
END LOOP;END$$;
CREATE FUNCTION gridex_network_registry_sources.bi_scope_v1(c uuid,env text, starts timestamptz, ends timestamptz) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE company public.companies%rowtype;actor uuid;identifier text;n int;
BEGIN
 IF env IS NULL OR env NOT IN('test','production') THEN RAISE EXCEPTION 'ai_purpose_environment_required';END IF;
 SELECT * INTO company FROM public.companies WHERE id=c FOR SHARE;
 IF NOT FOUND OR coalesce(to_jsonb(company)->>'status','') IN('archived','suspended','deleted','pending_deletion') OR coalesce(to_jsonb(company)->>'is_active','true')<>'true' OR nullif(to_jsonb(company)->>'legal_name','') IS NULL OR nullif(to_jsonb(company)->>'org_number','') IS NULL THEN RAISE EXCEPTION 'ai_purpose_current_legal_company_required';END IF;
 PERFORM id FROM public.tenant_actor_identifiers WHERE company_id=c AND environment=env ORDER BY id FOR SHARE;PERFORM id FROM public.tenant_actor_roles WHERE company_id=c AND environment=env ORDER BY id FOR SHARE;PERFORM id FROM public.tenant_ediel_profiles WHERE company_id=c AND environment=env ORDER BY id FOR SHARE;
 SELECT count(*) INTO n FROM public.tenant_actor_identifiers WHERE company_id=c AND environment=env AND identifier_type='EdielId' AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now());
 SELECT actor_id,identifier_value INTO actor,identifier FROM public.tenant_actor_identifiers WHERE company_id=c AND environment=env AND identifier_type='EdielId' AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now()) ORDER BY id LIMIT 1;
 IF n<>1 OR identifier!~'^[0-9]{5}$' OR NOT EXISTS(SELECT FROM public.tenant_actor_roles WHERE company_id=c AND environment=env AND actor_id=actor AND role_code IN ('electricity_supplier','energy_service_company') AND valid_from<ends AND (valid_to IS NULL OR valid_to>starts)) OR NOT EXISTS(SELECT FROM public.tenant_ediel_profiles WHERE company_id=c AND environment=env AND market='electricity' AND is_enabled AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now())) THEN RAISE EXCEPTION 'bi_current_recipient_required';END IF;
 RETURN jsonb_build_object('companyId',c,'environment',env,'legalActorId',actor,'purpose','BI','recipientEdielId',identifier,'legalCompany',jsonb_build_object('name',to_jsonb(company)->>'legal_name','organizationNumber',to_jsonb(company)->>'org_number'),'sourceProfile',gridex_ai_processing.native_profile_v1());
END$$;
CREATE FUNCTION gridex_network_registry_sources.bi_claims_v1(c uuid,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE network public.platform_market_actors%rowtype;identifier public.platform_actor_identifiers%rowtype;role public.platform_actor_roles%rowtype;own_scope jsonb;from_at timestamptz;until_at timestamptz;n int;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR nullif(p->>'networkActorId','') IS NULL OR (p->>'environment' IN('test','production')) IS NOT TRUE THEN RAISE EXCEPTION 'network_registry_claims_required';END IF;
 from_at:=(p->>'validFrom')::timestamptz;until_at:=(p->>'validUntil')::timestamptz;
 IF from_at IS NULL OR until_at IS NULL OR NOT isfinite(from_at) OR NOT isfinite(until_at) OR from_at>=until_at OR until_at<=now() THEN RAISE EXCEPTION 'network_registry_validity_required';END IF;
 own_scope:=gridex_network_registry_sources.bi_scope_v1(c,p->>'environment',from_at,until_at);
 LOCK TABLE public.platform_market_actors IN SHARE MODE;
 SELECT * INTO network FROM public.platform_market_actors WHERE id=(p->>'networkActorId')::uuid FOR SHARE;
 PERFORM id FROM public.platform_actor_identifiers WHERE actor_id=network.id ORDER BY id FOR SHARE;PERFORM id FROM public.platform_actor_roles WHERE actor_id=network.id ORDER BY id FOR SHARE;
 SELECT count(*) INTO n FROM public.platform_actor_identifiers WHERE actor_id=network.id AND lower(identifier_type) IN('edielid','ediel_id') AND is_verified AND (valid_from IS NULL OR valid_from<=current_date) AND (valid_to IS NULL OR valid_to>=current_date);
 SELECT * INTO identifier FROM public.platform_actor_identifiers WHERE actor_id=network.id AND lower(identifier_type) IN('edielid','ediel_id') AND is_verified AND (valid_from IS NULL OR valid_from<=current_date) AND (valid_to IS NULL OR valid_to>=current_date) ORDER BY id LIMIT 1;
 SELECT * INTO role FROM public.platform_actor_roles WHERE actor_id=network.id AND actor_role='grid_owner' AND is_active ORDER BY id LIMIT 1;
 IF network.id IS NULL OR network.status IS DISTINCT FROM 'active' OR n<>1 OR coalesce(identifier.identifier_value,'')!~'^[0-9]{5}$' OR role.id IS NULL OR nullif(network.name,'') IS NULL THEN RAISE EXCEPTION 'network_registry_current_verified_network_scope_required';END IF;
 RETURN own_scope||jsonb_build_object('networkActorId',network.id,'networkEdielId',identifier.identifier_value,'networkName',network.name,'identifierHash',encode(sha256(convert_to((to_jsonb(identifier)-ARRAY['updated_at','created_at'])::text,'UTF8')),'hex'),'roleHash',encode(sha256(convert_to((to_jsonb(role)-ARRAY['updated_at','created_at'])::text,'UTF8')),'hex'),'validFrom',from_at,'validUntil',until_at,'sourceClass','authenticated_original_network_registry');
END$$;
CREATE FUNCTION gridex_network_registry_sources.bi_current_v1(a gridex_network_registry_sources.artifacts) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o gridex_network_registry_sources.bi_origins%rowtype;r gridex_network_registry_sources.reviews%rowtype;receipt jsonb;actual jsonb;
BEGIN
 SELECT * INTO o FROM gridex_network_registry_sources.bi_origins WHERE artifact_id=a.id AND company_id=a.company_id FOR SHARE;SELECT * INTO r FROM gridex_network_registry_sources.reviews WHERE id=o.review_id AND artifact_id=a.id AND company_id=a.company_id FOR SHARE;
 IF o.id IS NULL OR o.environment IS DISTINCT FROM a.environment OR o.network_actor_id IS DISTINCT FROM a.network_actor_id OR o.registry_version IS DISTINCT FROM a.source_version OR r.decision IS DISTINCT FROM 'approved' OR r.reviewer_user_id=a.submitted_by OR gridex_network_registry_sources.actor_v1(a.company_id,r.reviewer_user_id,'review') IS NOT TRUE OR encode(sha256(a.source_bytes),'hex') IS DISTINCT FROM a.source_hash OR encode(sha256(convert_to(a.claims::text,'UTF8')),'hex') IS DISTINCT FROM a.claims_hash OR EXISTS(SELECT FROM gridex_network_registry_sources.bi_origins child WHERE child.previous_version_id=o.id) THEN RETURN NULL;END IF;
 actual:=gridex_network_registry_sources.bi_claims_v1(a.company_id,a.claims);receipt:=gridex_network_registry_sources.receipt_current_v1(a);
 IF actual IS DISTINCT FROM a.claims OR receipt IS NULL OR r.clause IS DISTINCT FROM receipt->'clause' OR now()<(a.claims->>'validFrom')::timestamptz OR now()>=(a.claims->>'validUntil')::timestamptz THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('companyId',a.company_id,'environment',a.environment,'networkActorId',a.network_actor_id,'networkEdielId',a.claims->>'networkEdielId','registryVersionId',o.id,'registryVersion',o.registry_version,'sourceReference',a.source_reference,'sourceSha256',a.source_hash,'claimsHash',a.claims_hash,'artifactId',a.id,'ownerRegistryId',receipt->>'ownerRegistryId','ownerRegistryVersion',receipt->>'ownerRegistryVersion','validFrom',a.claims->>'validFrom','validUntil',a.claims->>'validUntil');
EXCEPTION WHEN raise_exception THEN RETURN NULL;
END$$;
CREATE FUNCTION public.ediel_archive_bi_network_registry_source_v1(p_company_id uuid,p_actor_user_id uuid,p_submission jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a gridex_network_registry_sources.artifacts%rowtype;claims jsonb;bytes bytea;hash text;ch text;missing jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'network_registry_service_required' USING ERRCODE='42501';END IF;
 IF gridex_network_registry_sources.actor_v1(p_company_id,p_actor_user_id,'archive') IS NOT TRUE THEN RAISE EXCEPTION 'network_registry_actor_forbidden' USING ERRCODE='42501';END IF;
 IF jsonb_typeof(p_submission) IS DISTINCT FROM 'object' OR NOT(p_submission ?& ARRAY['environment','networkActorId','validFrom','validUntil','source']) OR EXISTS(SELECT FROM jsonb_object_keys(p_submission) x WHERE x NOT IN('environment','networkActorId','validFrom','validUntil','source','issuerReceipt')) OR jsonb_typeof(p_submission->'source') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_submission->'source'))<>4 OR NOT(p_submission->'source' ?& ARRAY['bytesBase64','mimeType','reference','version']) OR p_submission#>>'{source,mimeType}' IS DISTINCT FROM 'application/pdf' OR length(coalesce(p_submission#>>'{source,bytesBase64}','')) NOT BETWEEN 4 AND 11184812 OR length(coalesce(p_submission#>>'{source,reference}','')) NOT BETWEEN 1 AND 2000 OR length(coalesce(p_submission#>>'{source,version}','')) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'network_registry_submission_shape_required';END IF;
 bytes:=decode(p_submission#>>'{source,bytesBase64}','base64');IF octet_length(bytes) NOT BETWEEN 1 AND 8388608 OR left(convert_from(substring(bytes FROM 1 FOR 5),'UTF8'),5)<>'%PDF-' OR replace(encode(bytes,'base64'),E'\n','') IS DISTINCT FROM p_submission#>>'{source,bytesBase64}' THEN RAISE EXCEPTION 'network_registry_original_pdf_required';END IF;
 claims:=gridex_network_registry_sources.bi_claims_v1(p_company_id,p_submission);hash:=encode(sha256(bytes),'hex');ch:=encode(sha256(convert_to(claims::text,'UTF8')),'hex');LOCK TABLE gridex_network_registry_sources.artifacts IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO a FROM gridex_network_registry_sources.artifacts WHERE company_id=p_company_id AND environment=p_submission->>'environment' AND source_hash=hash AND claims_hash=ch FOR SHARE;
 IF NOT FOUND THEN INSERT INTO gridex_network_registry_sources.artifacts(company_id,environment,network_actor_id,claims,claims_hash,source_bytes,source_hash,source_reference,source_version,issuer_receipt,submitted_by) VALUES(p_company_id,p_submission->>'environment',(claims->>'networkActorId')::uuid,claims,ch,bytes,hash,p_submission#>>'{source,reference}',p_submission#>>'{source,version}',p_submission->'issuerReceipt',p_actor_user_id) RETURNING * INTO a;
 ELSIF a.source_bytes IS DISTINCT FROM bytes OR a.source_reference IS DISTINCT FROM p_submission#>>'{source,reference}' OR a.source_version IS DISTINCT FROM p_submission#>>'{source,version}' OR a.issuer_receipt IS DISTINCT FROM p_submission->'issuerReceipt' OR a.submitted_by IS DISTINCT FROM p_actor_user_id THEN RAISE EXCEPTION 'network_registry_archive_conflict';END IF;
 missing:=CASE WHEN gridex_network_registry_sources.receipt_current_v1(a) IS NULL THEN '["authentic_current_network_registry_issuer_and_representation"]'::jsonb ELSE '[]'::jsonb END;
 RETURN jsonb_build_object('status','archived','artifactId',a.id,'sourceHash',a.source_hash,'claimsHash',a.claims_hash,'missing',missing);
END$$;
CREATE FUNCTION public.ediel_review_bi_network_registry_source_v1(p_company_id uuid,p_actor_user_id uuid,p_artifact_id uuid,p_review jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a gridex_network_registry_sources.artifacts%rowtype;r gridex_network_registry_sources.reviews%rowtype;o gridex_network_registry_sources.bi_origins%rowtype;prior gridex_network_registry_sources.bi_origins%rowtype;actual jsonb;receipt jsonb;missing jsonb:='[]';result text;version_id uuid;n int;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'network_registry_service_required' USING ERRCODE='42501';END IF;
 IF gridex_network_registry_sources.actor_v1(p_company_id,p_actor_user_id,'review') IS NOT TRUE THEN RAISE EXCEPTION 'network_registry_review_actor_forbidden' USING ERRCODE='42501';END IF;
 -- Same central authorization prefix, then stable decision/journal table fence.
 LOCK TABLE gridex_network_registry_sources.bi_origins,gridex_network_registry_sources.reviews IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO a FROM gridex_network_registry_sources.artifacts WHERE id=p_artifact_id AND company_id=p_company_id FOR UPDATE;
 IF NOT FOUND OR jsonb_typeof(p_review) IS DISTINCT FROM 'object' OR NOT(p_review ?& ARRAY['sourceHash','claimsHash','decision','reason']) OR EXISTS(SELECT FROM jsonb_object_keys(p_review) x WHERE x NOT IN('sourceHash','claimsHash','decision','reason','clause')) OR p_review->>'sourceHash' IS DISTINCT FROM a.source_hash OR p_review->>'claimsHash' IS DISTINCT FROM a.claims_hash OR (p_review->>'decision' IN('approve','hold','reject')) IS NOT TRUE OR length(coalesce(p_review->>'reason','')) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'network_registry_actual_archived_candidate_required';END IF;
 IF a.submitted_by=p_actor_user_id THEN RAISE EXCEPTION 'network_registry_separate_reviewer_required' USING ERRCODE='42501';END IF;
 actual:=gridex_network_registry_sources.bi_claims_v1(a.company_id,a.claims);receipt:=gridex_network_registry_sources.receipt_current_v1(a);
 IF actual IS DISTINCT FROM a.claims OR encode(sha256(a.source_bytes),'hex') IS DISTINCT FROM a.source_hash THEN missing:=missing||'"current_exact_archived_claims_required"'::jsonb;END IF;
 IF receipt IS NULL THEN missing:=missing||'"authentic_current_network_registry_issuer_and_representation"'::jsonb;END IF;
 IF p_review->>'decision'='approve' AND (jsonb_typeof(p_review->'clause') IS DISTINCT FROM 'object' OR p_review->'clause' IS DISTINCT FROM receipt->'clause') THEN missing:=missing||'"exact_signed_original_legal_clause_required"'::jsonb;END IF;
 SELECT * INTO o FROM gridex_network_registry_sources.bi_origins WHERE artifact_id=a.id;
 IF FOUND THEN IF gridex_network_registry_sources.bi_current_v1(a) IS NULL THEN RETURN jsonb_build_object('status','held','artifactId',a.id,'missing','["current_network_registry_authority_revoked_or_superseded"]'::jsonb);END IF;RETURN jsonb_build_object('status','authorized','artifactId',a.id,'registryVersionId',o.id);END IF;
 result:=CASE WHEN p_review->>'decision'='reject' THEN 'rejected' WHEN p_review->>'decision'='hold' OR jsonb_array_length(missing)>0 THEN 'held' ELSE 'approved' END;
 INSERT INTO gridex_network_registry_sources.reviews(artifact_id,company_id,reviewer_user_id,decision,reason,clause,missing) VALUES(a.id,a.company_id,p_actor_user_id,result,p_review->>'reason',p_review->'clause',missing) RETURNING * INTO r;
 IF result<>'approved' THEN RETURN jsonb_build_object('status',result,'artifactId',a.id,'missing',missing);END IF;
 SELECT count(*) INTO n FROM gridex_network_registry_sources.bi_origins version WHERE company_id=a.company_id AND environment=a.environment AND network_actor_id=a.network_actor_id AND NOT EXISTS(SELECT FROM gridex_network_registry_sources.bi_origins child WHERE child.previous_version_id=version.id);
 IF n>1 THEN RAISE EXCEPTION 'network_registry_previous_version_ambiguous';END IF;
 SELECT * INTO prior FROM gridex_network_registry_sources.bi_origins version WHERE company_id=a.company_id AND environment=a.environment AND network_actor_id=a.network_actor_id AND NOT EXISTS(SELECT FROM gridex_network_registry_sources.bi_origins child WHERE child.previous_version_id=version.id) FOR SHARE;
 INSERT INTO gridex_network_registry_sources.bi_origins(artifact_id,review_id,company_id,environment,network_actor_id,registry_version,previous_version_id) VALUES(a.id,r.id,a.company_id,a.environment,a.network_actor_id,a.source_version,prior.id) RETURNING id INTO version_id;
 RETURN jsonb_build_object('status','authorized','artifactId',a.id,'registryVersionId',version_id);
END$$;
CREATE FUNCTION gridex_network_registry_sources.bi_network_for_company_v1(c uuid,network_id text,env text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a gridex_network_registry_sources.artifacts%rowtype;basis jsonb;n int;
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 LOCK TABLE gridex_network_registry_sources.artifacts,gridex_network_registry_sources.reviews,gridex_network_registry_sources.bi_origins,gridex_network_registry_sources.issuer_keys,gridex_network_registry_sources.representations,gridex_network_registry_sources.revocations IN SHARE MODE;
 IF (env IN('test','production')) IS NOT TRUE OR coalesce(network_id,'')!~'^[0-9]{5}$' THEN RAISE EXCEPTION 'network_registry_company_environment_required';END IF;
 SELECT count(*) INTO n FROM gridex_network_registry_sources.bi_origins version JOIN gridex_network_registry_sources.artifacts artifact ON artifact.id=version.artifact_id WHERE version.company_id=c AND version.environment=env AND artifact.claims->>'networkEdielId'=network_id AND NOT EXISTS(SELECT FROM gridex_network_registry_sources.bi_origins child WHERE child.previous_version_id=version.id);
 IF n<>1 THEN RETURN jsonb_build_object('status','held','blocker','ai_bi_network_registry_version_unqualified');END IF;
 SELECT artifact.* INTO a FROM gridex_network_registry_sources.bi_origins version JOIN gridex_network_registry_sources.artifacts artifact ON artifact.id=version.artifact_id WHERE version.company_id=c AND version.environment=env AND artifact.claims->>'networkEdielId'=network_id AND NOT EXISTS(SELECT FROM gridex_network_registry_sources.bi_origins child WHERE child.previous_version_id=version.id) FOR SHARE OF artifact;
 basis:=gridex_network_registry_sources.bi_current_v1(a);IF basis IS NULL THEN RETURN jsonb_build_object('status','held','blocker','ai_bi_network_registry_current_source_unqualified');END IF;RETURN jsonb_build_object('status','authorized','basis',basis);
END$$;
REVOKE ALL ON FUNCTION gridex_network_registry_sources.bi_scope_v1(uuid,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_network_registry_sources.bi_claims_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_network_registry_sources.bi_current_v1(gridex_network_registry_sources.artifacts) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_network_registry_sources.bi_network_for_company_v1(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ediel_archive_bi_network_registry_source_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_archive_bi_network_registry_source_v1(uuid,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.ediel_review_bi_network_registry_source_v1(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_review_bi_network_registry_source_v1(uuid,uuid,uuid,jsonb) TO service_role;
-- DDQ uses dated supply evidence. A metering point row on its own is not authority.
CREATE FUNCTION gridex_ai_processing.bi_supplier_point_v1(
  c uuid,env text,actor uuid,network_id text,at_time timestamptz,item jsonb
) RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  day date := (at_time AT TIME ZONE 'Europe/Stockholm')::date;
  period_id uuid;
  evidence jsonb;
BEGIN
  SELECT min(p.id::text)::uuid INTO period_id
  FROM public.customer_supply_periods p
  JOIN public.metering_points m ON m.company_id=p.company_id AND m.id=p.metering_point_id
  WHERE p.company_id=c AND m.grid_owner_ediel_id=network_id AND m.grid_area_code=item->>'area'
    AND coalesce(m.meter_point_id,m.metering_point_id)=item->>'point'
    AND coalesce(p.actual_start_date,p.start_date)<=day
    AND (coalesce(p.actual_end_date,p.end_date) IS NULL OR coalesce(p.actual_end_date,p.end_date)>day)
  HAVING count(*)=1;
  IF period_id IS NULL THEN RETURN false; END IF;
  evidence:=gridex_received_sources.supply_period_source_basis_v1(
    c,period_id,at_time,(day+1)::timestamp AT TIME ZONE 'Europe/Stockholm');
  RETURN (evidence->>'qualified'='true' AND evidence->>'legalActorId'=actor::text
    AND evidence->>'dsoEdielId'=network_id AND EXISTS (
      SELECT FROM public.ediel_messages WHERE company_id=c AND environment=env
        AND id=(evidence->>'initialSourceMessageId')::uuid)
    AND (SELECT count(*) FROM jsonb_array_elements(evidence->'sourceObjects') obj
      WHERE obj->>'point'=item->>'point' AND obj->>'identityAgency'=item->>'agency'
        AND obj->>'gridArea'=item->>'area')=1) IS TRUE;
END $$;
REVOKE ALL ON FUNCTION gridex_ai_processing.bi_supplier_point_v1(uuid,text,uuid,text,timestamptz,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_bi_reconciliation_role_v2(
  p_company_id uuid, p_actor_user_id uuid, p_environment text,
  p_recipient_ediel_id text, p_network_ediel_id text, p_valid_at timestamptz, p_role text, p_points jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog
SET timezone TO 'UTC'
AS $$
DECLARE
  observed timestamptz := statement_timestamp();
  legal_actor uuid;
  legal_id text;
  role_codes text[];
  network jsonb;
  allowed jsonb;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
    RAISE EXCEPTION 'ai_bi_processing_service_required' USING ERRCODE='42501';
  END IF;
  IF (p_role IN ('DDQ','DGI') AND jsonb_typeof(p_points)='array'
      AND jsonb_array_length(p_points)>0 AND p_environment IN ('test','production') AND p_recipient_ediel_id ~ '^[0-9]{5}$'
      AND p_network_ediel_id ~ '^[0-9]{5}$' AND isfinite(p_valid_at)
      AND (p_valid_at AT TIME ZONE 'Europe/Stockholm')::time = time '00:00') IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
  PERFORM gridex_ai_processing.authorize_original_actor_v1(p_company_id,p_actor_user_id);
  IF gridex_bilateral_customer_sources.classified_scoped_permission_wallclock_v1(
       p_company_id,p_actor_user_id,'communication.read') IS NOT TRUE
     OR gridex_bilateral_customer_sources.classified_scoped_permission_wallclock_v1(
       p_company_id,p_actor_user_id,'customers.read') IS NOT TRUE THEN
    RAISE EXCEPTION 'ediel_tenant_actor_forbidden' USING ERRCODE='42501';
  END IF;

  -- Identiteten ska vara entydig både när jämförelsen görs och när ändringen gäller.
  SELECT min(actor_id::text)::uuid,min(identifier_value) INTO legal_actor,legal_id
  FROM public.tenant_actor_identifiers
  WHERE company_id=p_company_id AND environment=p_environment AND identifier_type='EdielId'
    AND ((valid_from<=observed AND (valid_to IS NULL OR observed<valid_to))
      OR (valid_from<=p_valid_at AND (valid_to IS NULL OR p_valid_at<valid_to)))
  HAVING count(DISTINCT actor_id)=1 AND count(DISTINCT identifier_value)=1
    AND bool_or(valid_from<=observed AND (valid_to IS NULL OR observed<valid_to))
    AND bool_or(valid_from<=p_valid_at AND (valid_to IS NULL OR p_valid_at<valid_to));
  IF legal_id IS DISTINCT FROM p_recipient_ediel_id OR NOT EXISTS (
    SELECT FROM public.tenant_ediel_profiles
    WHERE company_id=p_company_id AND environment=p_environment AND market='electricity' AND is_enabled
      AND valid_from<=least(p_valid_at,observed) AND (valid_to IS NULL OR greatest(p_valid_at,observed)<valid_to)
  ) THEN RETURN NULL; END IF;

  SELECT array_agg(DISTINCT role_code ORDER BY role_code) INTO role_codes
  FROM public.tenant_actor_roles
  WHERE company_id=p_company_id AND environment=p_environment AND actor_id=legal_actor
    AND role_code IN ('electricity_supplier','energy_service_company')
    AND valid_from<=p_valid_at AND (valid_to IS NULL OR p_valid_at<valid_to);
  IF role_codes IS NULL THEN RETURN NULL; END IF;

  IF p_role='DDQ' AND 'electricity_supplier'=ANY(role_codes) THEN
    network:=gridex_network_registry_sources.network_for_company_v1(p_company_id,p_network_ediel_id,p_environment);
  ELSIF p_role='DGI' AND 'energy_service_company'=ANY(role_codes) THEN
    network:=gridex_network_registry_sources.bi_network_for_company_v1(p_company_id,p_network_ediel_id,p_environment);
  ELSE
    RETURN NULL;
  END IF;
  IF (network->>'status'='authorized' AND network#>>'{basis,companyId}'=p_company_id::text
      AND network#>>'{basis,environment}'=p_environment
      AND network#>>'{basis,networkEdielId}'=p_network_ediel_id
      AND (network#>>'{basis,validFrom}')::timestamptz<=p_valid_at
      AND p_valid_at<(network#>>'{basis,validUntil}')::timestamptz) IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  -- Index only. No original row, customer data or inferred permission is persisted.
  SELECT coalesce(jsonb_agg(n-1 ORDER BY n),'[]'::jsonb) INTO allowed
  FROM jsonb_array_elements(p_points) WITH ORDINALITY AS pts(item,n)
  WHERE CASE WHEN p_role='DDQ' THEN gridex_ai_processing.bi_supplier_point_v1(
      p_company_id,p_environment,legal_actor,p_network_ediel_id,p_valid_at,item)
    ELSE gridex_ai_processing.bi_point_v1(p_company_id,p_environment,legal_id,p_network_ediel_id,
      p_valid_at,item->>'area',item->>'point',item->>'agency') END;
  RETURN jsonb_build_object('allowed',allowed,'companyId',p_company_id,'environment',p_environment,
    'recipient',legal_id,'network',p_network_ediel_id,'validAt',p_valid_at,'actorId',legal_actor,'roles',role_codes);
END $$;
REVOKE ALL ON FUNCTION public.gridex_bi_reconciliation_role_v2(uuid,uuid,text,text,text,timestamptz,text,jsonb)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_bi_reconciliation_role_v2(uuid,uuid,text,text,text,timestamptz,text,jsonb)
  TO service_role;
CREATE FUNCTION public.ediel_read_bi_network_registry_source_v1(p_company_id uuid,p_actor_user_id uuid,p_artifact_id uuid,p_include_bytes boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a gridex_network_registry_sources.artifacts%rowtype;r gridex_network_registry_sources.reviews%rowtype;result jsonb;basis jsonb;state text;missing jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'network_registry_service_required' USING ERRCODE='42501';END IF;
 IF gridex_network_registry_sources.actor_v1(p_company_id,p_actor_user_id,'read') IS NOT TRUE THEN RAISE EXCEPTION 'network_registry_read_actor_forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM gridex_network_registry_sources.artifacts WHERE id=p_artifact_id AND company_id=p_company_id FOR SHARE;IF NOT FOUND OR a.claims->>'purpose' IS DISTINCT FROM 'BI' THEN RAISE EXCEPTION 'network_registry_artifact_unavailable';END IF;
 SELECT * INTO r FROM gridex_network_registry_sources.reviews WHERE artifact_id=a.id ORDER BY reviewed_at DESC,id DESC LIMIT 1 FOR SHARE;basis:=gridex_network_registry_sources.bi_current_v1(a);
 state:=CASE WHEN basis IS NOT NULL THEN 'authorized' WHEN r.decision='rejected' THEN 'rejected' WHEN r.id IS NOT NULL THEN 'held' ELSE 'archived' END;missing:=CASE WHEN basis IS NOT NULL THEN '[]'::jsonb WHEN r.id IS NOT NULL AND r.decision<>'approved' THEN r.missing ELSE '["current_network_registry_authority_missing_or_revoked"]'::jsonb END;
 result:=a.claims-ARRAY['companyId','legalActorId','recipientEdielId','legalCompany','sourceProfile','sourceClass','identifierHash','roleHash'];result:=result||jsonb_build_object('artifactId',a.id,'sourceReference',a.source_reference,'sourceVersion',a.source_version,'sourceHash',a.source_hash,'claimsHash',a.claims_hash,'mimeType','application/pdf','byteLength',octet_length(a.source_bytes),'status',state,'missing',missing);
 IF p_include_bytes THEN result:=result||jsonb_build_object('bytesBase64',replace(encode(a.source_bytes,'base64'),E'\n',''));END IF;RETURN result;
END$$;
REVOKE ALL ON FUNCTION public.ediel_read_bi_network_registry_source_v1(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_read_bi_network_registry_source_v1(uuid,uuid,uuid,boolean) TO service_role;
COMMIT;
