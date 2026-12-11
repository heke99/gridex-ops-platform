-- Steg 4 spår B (A-CRL-HAMTNING): förtroendeutgåva per motpart x miljö publiceras
-- med fyra ögon via SECURITY DEFINER, och CRL skiljs ut ur den oföränderliga
-- utgåvan till egna ögonblicksbilder som cron förnyar. Inga CA, CRL eller
-- medlemskap seedas. Framåtmigrering; v1-publiceringen lämnas orörd.
BEGIN;

-- Fyra ögon: ett förslag och ett separat godkännande av en annan aktör.
CREATE TABLE gridex_certificate_trust.publication_proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 environment text NOT NULL CHECK(environment IN ('test','production')),
 receiver_ediel_id text NOT NULL CHECK(nullif(btrim(receiver_ediel_id),'') IS NOT NULL),
 register_version text NOT NULL CHECK(nullif(btrim(register_version),'') IS NOT NULL),
 scope jsonb NOT NULL CHECK(jsonb_typeof(scope)='object'),
 original_register bytea NOT NULL CHECK(octet_length(original_register) BETWEEN 1 AND 16777216),
 materials jsonb NOT NULL CHECK(jsonb_typeof(materials)='object'),
 proposed_by uuid NOT NULL, proposed_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','published','rejected')),
 decided_by uuid, decided_at timestamptz, authority_version_id uuid REFERENCES gridex_certificate_trust.authority_versions(id),
 CHECK((status='proposed')=(decided_by IS NULL)), CHECK(decided_by IS NULL OR decided_by<>proposed_by)
);
CREATE UNIQUE INDEX publication_proposals_open_one_per_scope ON gridex_certificate_trust.publication_proposals(company_id,environment,receiver_ediel_id) WHERE status='proposed';

-- CRL-källor (CDP) hör till en utgåva; ögonblicksbilderna är egna rader.
CREATE TABLE gridex_certificate_trust.crl_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 authority_version_id uuid NOT NULL REFERENCES gridex_certificate_trust.authority_versions(id),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 url text NOT NULL CHECK(url ~ '^https://[^/@:]+(/[^\s]*)?$' AND length(url)<=2048),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(authority_version_id,url)
);
CREATE TABLE gridex_certificate_trust.crl_snapshots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_id uuid NOT NULL REFERENCES gridex_certificate_trust.crl_sources(id),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 crl_pem text NOT NULL CHECK(length(crl_pem) BETWEEN 1 AND 5592406 AND crl_pem LIKE '-----BEGIN X509 CRL-----%'),
 crl_sha256 text NOT NULL CHECK(crl_sha256 ~ '^[a-f0-9]{64}$'),
 this_update timestamptz NOT NULL, next_update timestamptz NOT NULL CHECK(next_update>this_update),
 fetched_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(source_id,crl_sha256)
);
CREATE INDEX crl_snapshots_latest ON gridex_certificate_trust.crl_snapshots(source_id,this_update DESC);
-- Larmhändelser vid misslyckad hämtning. Föregående ögonblicksbild används vidare.
CREATE TABLE gridex_certificate_trust.crl_fetch_alarms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_id uuid NOT NULL REFERENCES gridex_certificate_trust.crl_sources(id),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 code text NOT NULL CHECK(code ~ '^crl_[a-z_]{1,60}$'),
 failed_at timestamptz NOT NULL, previous_snapshot_id uuid REFERENCES gridex_certificate_trust.crl_snapshots(id),
 previous_next_update timestamptz, recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crl_fetch_alarms_company_time ON gridex_certificate_trust.crl_fetch_alarms(company_id,failed_at DESC);

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['publication_proposals','crl_sources','crl_snapshots','crl_fetch_alarms'] LOOP
  EXECUTE format('ALTER TABLE gridex_certificate_trust.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE gridex_certificate_trust.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON gridex_certificate_trust.%I FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner',t);
 END LOOP;
END $$;
CREATE TRIGGER crl_snapshots_immutable BEFORE UPDATE OR DELETE ON gridex_certificate_trust.crl_snapshots FOR EACH ROW EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();
CREATE TRIGGER crl_sources_immutable BEFORE UPDATE OR DELETE ON gridex_certificate_trust.crl_sources FOR EACH ROW EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();
CREATE TRIGGER crl_fetch_alarms_immutable BEFORE UPDATE OR DELETE ON gridex_certificate_trust.crl_fetch_alarms FOR EACH ROW EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();

CREATE FUNCTION gridex_certificate_trust.actor_authorized_v2(p_actor uuid,p_company_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_actor IS NOT NULL AND p_company_id IS NOT NULL
  AND EXISTS(SELECT FROM public.company_memberships x WHERE x.company_id=p_company_id AND x.user_id=p_actor AND x.status='active' AND x.is_active AND x.accepted_at IS NOT NULL)
  AND EXISTS(SELECT FROM public.user_profiles x WHERE x.id=p_actor AND x.user_status='active')
  AND coalesce(public.gridex_actor_has_company_permission(p_actor,p_company_id,'communication.write'),false)
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.actor_authorized_v2(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;

CREATE FUNCTION gridex_certificate_trust.propose_v2(p_actor uuid,p_scope jsonb,p_original_register bytea,p_materials jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE company uuid; result uuid;
BEGIN
 company:=(p_scope->>'companyId')::uuid;
 IF NOT gridex_certificate_trust.actor_authorized_v2(p_actor,company) THEN RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501'; END IF;
 IF p_scope->>'environment' NOT IN ('test','production') OR nullif(btrim(p_scope->>'receiverEdielId'),'') IS NULL OR nullif(btrim(p_scope->>'registerVersion'),'') IS NULL
  OR (p_scope->>'validTo')::timestamptz<=(p_scope->>'validFrom')::timestamptz
  OR jsonb_typeof(p_materials->'anchors') IS DISTINCT FROM 'array' OR jsonb_typeof(p_materials->'intermediates') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_materials->'crls') IS DISTINCT FROM 'array' OR jsonb_typeof(p_materials->'recipientFingerprints') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_materials->'crlDistributionPoints') IS DISTINCT FROM 'array' OR jsonb_array_length(p_materials->'crlDistributionPoints') NOT BETWEEN 1 AND 16
  OR EXISTS(SELECT FROM jsonb_array_elements(p_materials->'crlDistributionPoints') u WHERE jsonb_typeof(u)<>'string' OR u#>>'{}' !~ '^https://[^/@:]+(/[^\s]*)?$' OR length(u#>>'{}')>2048)
  OR octet_length(p_materials::text)>50331648
 THEN RAISE EXCEPTION 'ediel_certificate_trust_public_originals_invalid'; END IF;
 INSERT INTO gridex_certificate_trust.publication_proposals(company_id,environment,receiver_ediel_id,register_version,scope,original_register,materials,proposed_by)
 VALUES(company,p_scope->>'environment',p_scope->>'receiverEdielId',p_scope->>'registerVersion',p_scope,p_original_register,p_materials,p_actor) RETURNING id INTO result;
 RETURN result;
END $$;

-- Godkännaren måste vara en annan behörig aktör. En utgåva per motpart x miljö:
-- giltighetstiden får inte överlappa en redan publicerad utgåva.
CREATE FUNCTION gridex_certificate_trust.approve_v2(p_actor uuid,p_proposal_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p gridex_certificate_trust.publication_proposals%rowtype; result uuid;
BEGIN
 SELECT * INTO p FROM gridex_certificate_trust.publication_proposals WHERE id=p_proposal_id FOR UPDATE;
 IF NOT FOUND OR p.status<>'proposed' THEN RAISE EXCEPTION 'ediel_certificate_trust_proposal_not_open'; END IF;
 IF p_actor IS NULL OR p_actor=p.proposed_by THEN RAISE EXCEPTION 'ediel_certificate_trust_four_eyes_required' USING ERRCODE='42501'; END IF;
 IF NOT gridex_certificate_trust.actor_authorized_v2(p_actor,p.company_id) OR NOT gridex_certificate_trust.actor_authorized_v2(p.proposed_by,p.company_id)
  THEN RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p.company_id::text||'|'||p.environment||'|'||p.receiver_ediel_id,0));
 IF EXISTS(SELECT FROM gridex_certificate_trust.authority_versions v WHERE v.company_id=p.company_id AND v.environment=p.environment AND v.receiver_ediel_id=p.receiver_ediel_id
  AND tstzrange(v.valid_from,v.valid_to)&&tstzrange((p.scope->>'validFrom')::timestamptz,(p.scope->>'validTo')::timestamptz))
 THEN RAISE EXCEPTION 'ediel_certificate_trust_authority_versions_overlap'; END IF;
 INSERT INTO gridex_certificate_trust.authority_versions(company_id,environment,receiver_ediel_id,register_version,original_reference,original_sha256,
  legal_authority_reference,process_authority_reference,owner_register_reference,valid_from,valid_to,recipient_fingerprints,anchors,intermediates,crls,publisher_role)
 VALUES(p.company_id,p.environment,p.receiver_ediel_id,p.register_version,p.scope->>'originalReference',encode(sha256(p.original_register),'hex'),
  p.scope->>'legalAuthorityReference',p.scope->>'processAuthorityReference',p.scope->>'ownerRegisterReference',(p.scope->>'validFrom')::timestamptz,(p.scope->>'validTo')::timestamptz,
  p.materials->'recipientFingerprints',p.materials->'anchors',p.materials->'intermediates',p.materials->'crls','four_eyes:'||p.proposed_by::text||':'||p_actor::text)
 RETURNING id INTO result;
 INSERT INTO gridex_certificate_trust.crl_sources(authority_version_id,company_id,url)
 SELECT result,p.company_id,u#>>'{}' FROM jsonb_array_elements(p.materials->'crlDistributionPoints') u;
 UPDATE gridex_certificate_trust.publication_proposals SET status='published',decided_by=p_actor,decided_at=now(),authority_version_id=result WHERE id=p.id;
 RETURN result;
END $$;

CREATE FUNCTION gridex_certificate_trust.reject_v2(p_actor uuid,p_proposal_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p gridex_certificate_trust.publication_proposals%rowtype;
BEGIN
 SELECT * INTO p FROM gridex_certificate_trust.publication_proposals WHERE id=p_proposal_id FOR UPDATE;
 IF NOT FOUND OR p.status<>'proposed' THEN RAISE EXCEPTION 'ediel_certificate_trust_proposal_not_open'; END IF;
 IF p_actor IS NULL OR p_actor=p.proposed_by OR NOT gridex_certificate_trust.actor_authorized_v2(p_actor,p.company_id) THEN RAISE EXCEPTION 'ediel_certificate_trust_four_eyes_required' USING ERRCODE='42501'; END IF;
 UPDATE gridex_certificate_trust.publication_proposals SET status='rejected',decided_by=p_actor,decided_at=now() WHERE id=p.id;
END $$;

-- Cron: källor för gällande utgåvor med CA-material för signaturkontrollen.
CREATE FUNCTION gridex_certificate_trust.crl_sources_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',s.id,'url',s.url,'caPems',v.anchors||v.intermediates) ORDER BY s.id),'[]'::jsonb)
 FROM gridex_certificate_trust.crl_sources s JOIN gridex_certificate_trust.authority_versions v ON v.id=s.authority_version_id
 WHERE v.valid_to>now()
$$;

CREATE FUNCTION gridex_certificate_trust.crl_snapshot_record_v1(p_source_id uuid,p_crl_pem text,p_crl_sha256 text,p_this_update timestamptz,p_next_update timestamptz,p_fetched_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s gridex_certificate_trust.crl_sources%rowtype; latest timestamptz; result uuid;
BEGIN
 SELECT * INTO STRICT s FROM gridex_certificate_trust.crl_sources WHERE id=p_source_id;
 IF encode(sha256(convert_to(p_crl_pem,'UTF8')),'hex')<>p_crl_sha256 THEN RAISE EXCEPTION 'ediel_crl_snapshot_hash_mismatch'; END IF;
 -- En äldre CRL får aldrig ersätta en nyare (skydd mot återspelning).
 SELECT max(this_update) INTO latest FROM gridex_certificate_trust.crl_snapshots WHERE source_id=p_source_id;
 IF latest IS NOT NULL AND p_this_update<latest THEN RAISE EXCEPTION 'ediel_crl_snapshot_older_than_current'; END IF;
 INSERT INTO gridex_certificate_trust.crl_snapshots(source_id,company_id,crl_pem,crl_sha256,this_update,next_update,fetched_at)
 VALUES(s.id,s.company_id,p_crl_pem,p_crl_sha256,p_this_update,p_next_update,p_fetched_at)
 ON CONFLICT(source_id,crl_sha256) DO NOTHING RETURNING id INTO result;
 RETURN result;
END $$;

CREATE FUNCTION gridex_certificate_trust.crl_fetch_failure_record_v1(p_source_id uuid,p_code text,p_failed_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s gridex_certificate_trust.crl_sources%rowtype; prev gridex_certificate_trust.crl_snapshots%rowtype; result uuid;
BEGIN
 SELECT * INTO STRICT s FROM gridex_certificate_trust.crl_sources WHERE id=p_source_id;
 SELECT * INTO prev FROM gridex_certificate_trust.crl_snapshots WHERE source_id=p_source_id ORDER BY this_update DESC LIMIT 1;
 INSERT INTO gridex_certificate_trust.crl_fetch_alarms(source_id,company_id,code,failed_at,previous_snapshot_id,previous_next_update)
 VALUES(s.id,s.company_id,p_code,p_failed_at,prev.id,prev.next_update) RETURNING id INTO result;
 RETURN result;
END $$;

-- Läsning: senaste ögonblicksbild per källa ersätter utgåvans start-CRL.
-- En inaktuell ögonblicksbild returneras ändå; PKIX-kontrollen stoppar då
-- krypterad sändning (TR-09) i stället för att tyst falla tillbaka.
CREATE OR REPLACE FUNCTION gridex_certificate_trust.read_v1(p_company_id uuid,p_environment text,p_receiver_ediel_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a gridex_certificate_trust.authority_versions%rowtype; count_versions integer; snapshot_crls jsonb;
BEGIN
 IF p_company_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test','production') OR nullif(btrim(p_receiver_ediel_id),'') IS NULL THEN RAISE EXCEPTION 'ediel_certificate_trust_scope_required'; END IF;
 SELECT count(*) INTO count_versions FROM gridex_certificate_trust.authority_versions WHERE company_id=p_company_id AND environment=p_environment
  AND receiver_ediel_id=p_receiver_ediel_id AND valid_from<=now() AND valid_to>now();
 IF count_versions=0 THEN RETURN NULL; END IF;
 IF count_versions<>1 THEN RAISE EXCEPTION 'ediel_certificate_trust_authority_versions_overlap'; END IF;
 SELECT * INTO STRICT a FROM gridex_certificate_trust.authority_versions WHERE company_id=p_company_id AND environment=p_environment AND receiver_ediel_id=p_receiver_ediel_id AND valid_from<=now() AND valid_to>now();
 SELECT jsonb_agg(latest.crl_pem ORDER BY latest.source_id) INTO snapshot_crls FROM (
  SELECT DISTINCT ON (x.source_id) x.source_id,x.crl_pem FROM gridex_certificate_trust.crl_snapshots x
  JOIN gridex_certificate_trust.crl_sources s ON s.id=x.source_id WHERE s.authority_version_id=a.id ORDER BY x.source_id,x.this_update DESC) latest;
 RETURN jsonb_build_object('registrationId',a.id,'companyId',a.company_id,'environment',a.environment,'receiverEdielId',a.receiver_ediel_id,
  'registerVersion',a.register_version,'originalReference',a.original_reference,'originalSha256',a.original_sha256,
  'authorizationReference',a.legal_authority_reference||'|'||a.process_authority_reference||'|'||a.owner_register_reference,
  'validFrom',a.valid_from,'validTo',a.valid_to,'recipientFingerprints',a.recipient_fingerprints,'anchors',a.anchors,'intermediates',a.intermediates,
  'crls',coalesce(snapshot_crls,a.crls));
END $$;

DO $$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['gridex_certificate_trust.propose_v2(uuid,jsonb,bytea,jsonb)','gridex_certificate_trust.approve_v2(uuid,uuid)','gridex_certificate_trust.reject_v2(uuid,uuid)',
  'gridex_certificate_trust.crl_sources_v1()','gridex_certificate_trust.crl_snapshot_record_v1(uuid,text,text,timestamptz,timestamptz,timestamptz)',
  'gridex_certificate_trust.crl_fetch_failure_record_v1(uuid,text,timestamptz)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END $$;

-- Publika ingångar: endast service_role (serverns adminåtgärd/cron) når dem.
CREATE FUNCTION public.gridex_ediel_certificate_trust_propose_v2(p_actor_user_id uuid,p_scope jsonb,p_original_register bytea,p_materials jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.propose_v2(p_actor_user_id,p_scope,p_original_register,p_materials); END $$;
CREATE FUNCTION public.gridex_ediel_certificate_trust_approve_v2(p_actor_user_id uuid,p_proposal_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.approve_v2(p_actor_user_id,p_proposal_id); END $$;
CREATE FUNCTION public.gridex_ediel_certificate_trust_reject_v2(p_actor_user_id uuid,p_proposal_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 PERFORM gridex_certificate_trust.reject_v2(p_actor_user_id,p_proposal_id); END $$;
CREATE FUNCTION public.gridex_ediel_crl_sources_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.crl_sources_v1(); END $$;
CREATE FUNCTION public.gridex_ediel_crl_snapshot_record_v1(p_source_id uuid,p_crl_pem text,p_crl_sha256 text,p_this_update timestamptz,p_next_update timestamptz,p_fetched_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.crl_snapshot_record_v1(p_source_id,p_crl_pem,p_crl_sha256,p_this_update,p_next_update,p_fetched_at); END $$;
CREATE FUNCTION public.gridex_ediel_crl_fetch_failure_record_v1(p_source_id uuid,p_code text,p_failed_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.crl_fetch_failure_record_v1(p_source_id,p_code,p_failed_at); END $$;
DO $$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.gridex_ediel_certificate_trust_propose_v2(uuid,jsonb,bytea,jsonb)','public.gridex_ediel_certificate_trust_approve_v2(uuid,uuid)',
  'public.gridex_ediel_certificate_trust_reject_v2(uuid,uuid)','public.gridex_ediel_crl_sources_v1()',
  'public.gridex_ediel_crl_snapshot_record_v1(uuid,text,text,timestamptz,timestamptz,timestamptz)','public.gridex_ediel_crl_fetch_failure_record_v1(uuid,text,timestamptz)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END $$;
COMMIT;
