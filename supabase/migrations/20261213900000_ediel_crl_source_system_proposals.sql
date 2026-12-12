-- CRL-källa (CDP) på en befintlig förtroendeutgåva: systemet föreslår, en verklig behörig användare beslutar.
-- Ägarbeslut 2026-12-12 (MOTSAGELSER M-11): ägaren är ensam administratör; fyra ögon uppnås genom att
-- ett schemalagt jobb (app/api/cron/ediel/crl-source-proposals) föreslår som en fast systemaktör och
-- ägaren godkänner. Ingen människa kan föreslå i systemaktörens namn: propose kräver exakt systemaktören,
-- och den nås bara via service_role från cron-jobbet. Systemaktören kan aldrig besluta.
--
-- Fast UUID: 7e5e0000-0000-4000-8000-00000000c71a (samma modell som 20261207500000):
--   * kan inte logga in (ingen hash, ingen bekräftad e-post, banned_until 2126-12-31), system_account = true;
--   * medlemskap 'viewer' i varje bolag (nya bolag via trigger), skyddat mot ändring/radering;
--   * får INTE communication.write: actor_authorized_v2 skulle då släppa igenom aktören som beslutsfattare
--     i approve_v2/reject_v2 och som förslagsställare i propose_v2 för hela utgåvor. Rätten att föreslå
--     CRL-källa ges i stället enbart av propose-funktionen (fast id + system_account + aktivt medlemskap).
-- Befintliga funktionskroppar ändras inte; de som används som förutsättning pinnas.
-- CHECK decided_by <> proposed_by gäller även här. Tabellen har FORCE RLS, en RESTRICTIVE company-guard
-- och inga grants; all åtkomst går via SECURITY DEFINER-funktioner med låst search_path.

BEGIN;

DO $pin$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_certificate_trust.crl_url_valid_v1(text)'::regprocedure)
  IS DISTINCT FROM (SELECT encode(sha256(convert_to($b$
 SELECT p_url IS NOT NULL AND length(p_url)<=2048 AND (
  p_url ~ '^https://[^/@:]+(/[^\s]*)?$'
  OR p_url ~ '^ldap://[A-Za-z0-9.-]+:389/(cn=EDIEL CA v2,o=Steria AB,c=SE|cn=EDIEL CA v3,o=Expisoft AB,c=SE)\?certificateRevocationList;binary\?$')
$b$,'UTF8')),'hex'))
 THEN RAISE EXCEPTION 'ediel_crl_source_proposals_prerequisite_changed: crl_url_valid_v1' USING ERRCODE='55000'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_certificate_trust.actor_authorized_v2(uuid,uuid)'::regprocedure)
  IS DISTINCT FROM (SELECT encode(sha256(convert_to($b$
 SELECT p_actor IS NOT NULL AND p_company_id IS NOT NULL
  AND EXISTS(SELECT FROM public.company_memberships x WHERE x.company_id=p_company_id AND x.user_id=p_actor AND x.status='active' AND x.is_active AND x.accepted_at IS NOT NULL)
  AND EXISTS(SELECT FROM public.user_profiles x WHERE x.id=p_actor AND x.user_status='active')
  AND coalesce(public.gridex_actor_has_company_permission(p_actor,p_company_id,'communication.write'),false)
$b$,'UTF8')),'hex'))
 THEN RAISE EXCEPTION 'ediel_crl_source_proposals_prerequisite_changed: actor_authorized_v2' USING ERRCODE='55000'; END IF;
END $pin$;

-- Systemaktören -------------------------------------------------------------------------------------
DO $sysactor$
DECLARE v_id constant uuid := '7e5e0000-0000-4000-8000-00000000c71a';
BEGIN
  IF EXISTS (SELECT FROM auth.users WHERE id = v_id AND NOT (raw_app_meta_data @> '{"system_account":true}'::jsonb)) THEN
    RAISE EXCEPTION 'ediel_crl_source_system_actor_id_taken' USING ERRCODE = '23505';
  END IF;
  INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, is_super_admin, created_at, updated_at, banned_until, is_sso_user, is_anonymous,
    confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current,
    phone_change, phone_change_token, reauthentication_token)
  VALUES ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', 'system+ediel-crl-source@gridex.invalid', NULL, NULL,
    '{"system_account":true,"system_account_purpose":"ediel_crl_source_proposal","login_disabled":true,"providers":[]}'::jsonb,
    '{}'::jsonb, false, now(), now(), '2126-12-31 00:00:00+00'::timestamptz, false, false,
    '', '', '', '', '', '', '', '')
  ON CONFLICT (id) DO NOTHING;
END
$sysactor$;

CREATE FUNCTION public.gridex_grant_ediel_crl_source_system_actor_v1(p_company_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_actor constant uuid := '7e5e0000-0000-4000-8000-00000000c71a';
  v_membership uuid;
  v_previous text := current_setting('gridex.system_actor_maintenance', true);
BEGIN
  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT FROM public.companies c WHERE c.id = p_company_id AND c.status IS DISTINCT FROM 'deleted_test_only')
     OR NOT EXISTS (SELECT FROM auth.users u WHERE u.id = v_actor AND u.raw_app_meta_data @> '{"system_account":true}'::jsonb) THEN
    RETURN false;
  END IF;
  PERFORM pg_catalog.set_config('gridex.system_actor_maintenance', pg_catalog.pg_current_xact_id()::text, true);
  INSERT INTO public.company_memberships (company_id, user_id, role, role_key, membership_role, status, is_active,
    joined_at, accepted_at, created_by, updated_by, status_reason, metadata)
  VALUES (p_company_id, v_actor, 'viewer', 'viewer', 'viewer', 'active', true, now(), now(), v_actor, v_actor,
    'system_account:ediel_crl_source_proposal', '{"system_account":true,"purpose":"ediel_crl_source_proposal"}'::jsonb)
  ON CONFLICT (company_id, user_id) WHERE company_id IS NOT NULL AND user_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_membership;
  PERFORM pg_catalog.set_config('gridex.system_actor_maintenance', coalesce(v_previous, ''), true);
  IF v_membership IS NULL THEN RETURN false; END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company_id, v_actor, 'company_membership', v_membership::text, 'company_membership.system_actor_granted',
    jsonb_build_object('user_id', v_actor, 'membership_role', 'viewer', 'purpose', 'ediel_crl_source_proposal',
      'source', 'gridex_grant_ediel_crl_source_system_actor_v1'));
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_grant_ediel_crl_source_system_actor_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_grant_ediel_crl_source_system_actor_trigger_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.gridex_grant_ediel_crl_source_system_actor_v1(NEW.id);
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_grant_ediel_crl_source_system_actor_trigger_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER gridex_companies_ediel_crl_source_system_actor
  AFTER INSERT ON public.companies FOR EACH ROW
  EXECUTE FUNCTION public.gridex_grant_ediel_crl_source_system_actor_trigger_v1();

CREATE FUNCTION public.gridex_protect_ediel_crl_source_system_actor_membership_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $fn$
DECLARE
  v_actor constant uuid := '7e5e0000-0000-4000-8000-00000000c71a';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS DISTINCT FROM v_actor THEN RETURN NEW; END IF;
    IF coalesce(current_setting('gridex.system_actor_maintenance', true), '') IS DISTINCT FROM pg_catalog.pg_current_xact_id()::text
       OR NEW.membership_role IS DISTINCT FROM 'viewer' OR NEW.role IS DISTINCT FROM 'viewer' OR NEW.role_key IS DISTINCT FROM 'viewer' THEN
      RAISE EXCEPTION 'ediel_crl_source_system_actor_membership_protected' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (OLD.user_id = v_actor OR (TG_OP = 'UPDATE' AND NEW.user_id = v_actor))
     AND coalesce(current_setting('gridex.system_actor_maintenance', true), '') IS DISTINCT FROM pg_catalog.pg_current_xact_id()::text THEN
    RAISE EXCEPTION 'ediel_crl_source_system_actor_membership_protected' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_protect_ediel_crl_source_system_actor_membership_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER gridex_company_memberships_protect_ediel_crl_source_system_actor
  BEFORE INSERT OR UPDATE OR DELETE ON public.company_memberships FOR EACH ROW
  EXECUTE FUNCTION public.gridex_protect_ediel_crl_source_system_actor_membership_v1();

SELECT public.gridex_grant_ediel_crl_source_system_actor_v1(c.id)
FROM public.companies c WHERE c.status IS DISTINCT FROM 'deleted_test_only' ORDER BY c.id;

-- Förslag -------------------------------------------------------------------------------------------
CREATE TABLE gridex_certificate_trust.crl_source_proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 environment text NOT NULL CHECK(environment IN ('test','production')),
 authority_version_id uuid NOT NULL REFERENCES gridex_certificate_trust.authority_versions(id),
 url text NOT NULL CHECK(gridex_certificate_trust.crl_url_valid_v1(url)),
 evidence jsonb NOT NULL CHECK(jsonb_typeof(evidence)='object' AND jsonb_typeof(evidence->'certificates')='array'
  AND jsonb_array_length(evidence->'certificates') BETWEEN 1 AND 256 AND octet_length(evidence::text)<=262144),
 proposed_by uuid NOT NULL,
 proposed_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','published','rejected')),
 decided_by uuid,
 decided_at timestamptz,
 crl_source_id uuid REFERENCES gridex_certificate_trust.crl_sources(id),
 CONSTRAINT crl_source_proposals_decision_check CHECK((status='proposed')=(decided_by IS NULL)),
 CONSTRAINT crl_source_proposals_proposer_not_decider CHECK(decided_by IS NULL OR decided_by<>proposed_by),
 CONSTRAINT crl_source_proposals_published_source CHECK((status='published')=(crl_source_id IS NOT NULL))
);
CREATE UNIQUE INDEX crl_source_proposals_one_per_edition_url ON gridex_certificate_trust.crl_source_proposals(company_id,authority_version_id,url);
CREATE INDEX crl_source_proposals_open ON gridex_certificate_trust.crl_source_proposals(company_id,status,proposed_at);
ALTER TABLE gridex_certificate_trust.crl_source_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.crl_source_proposals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_certificate_trust.crl_source_proposals FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;
CREATE POLICY crl_source_proposals_company_guard ON gridex_certificate_trust.crl_source_proposals AS RESTRICTIVE FOR ALL TO authenticated
 USING (company_id IN (SELECT public.gridex_user_company_ids())) WITH CHECK (company_id IN (SELECT public.gridex_user_company_ids()));

-- Endast beslutet får ändras, en gång; identitet, evidens och förslagsställare är oföränderliga.
CREATE FUNCTION gridex_certificate_trust.crl_source_proposal_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' OR OLD.status<>'proposed' OR NEW.id<>OLD.id OR NEW.company_id<>OLD.company_id OR NEW.environment<>OLD.environment
  OR NEW.authority_version_id<>OLD.authority_version_id OR NEW.url<>OLD.url OR NEW.evidence<>OLD.evidence
  OR NEW.proposed_by<>OLD.proposed_by OR NEW.proposed_at<>OLD.proposed_at
 THEN RAISE EXCEPTION 'ediel_crl_source_proposal_immutable' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.crl_source_proposal_guard_v1() FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;
CREATE TRIGGER crl_source_proposals_guard BEFORE UPDATE OR DELETE ON gridex_certificate_trust.crl_source_proposals
 FOR EACH ROW EXECUTE FUNCTION gridex_certificate_trust.crl_source_proposal_guard_v1();

CREATE FUNCTION gridex_certificate_trust.crl_source_system_actor_v1() RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT '7e5e0000-0000-4000-8000-00000000c71a'::uuid $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.crl_source_system_actor_v1() FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;

-- Aktuella utgåvor med CA-material och redan publicerade CDP, för jobbet.
CREATE FUNCTION gridex_certificate_trust.crl_source_candidates_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('authorityVersionId',v.id,'companyId',v.company_id,'environment',v.environment,
  'receiverEdielId',v.receiver_ediel_id,'caPems',v.anchors||v.intermediates,
  'crlUrls',(SELECT coalesce(jsonb_agg(s.url ORDER BY s.url),'[]'::jsonb) FROM gridex_certificate_trust.crl_sources s WHERE s.authority_version_id=v.id)) ORDER BY v.id),'[]'::jsonb)
 FROM gridex_certificate_trust.authority_versions v WHERE v.valid_from<=now() AND v.valid_to>now()
$$;

CREATE FUNCTION gridex_certificate_trust.crl_source_propose_v1(p_actor uuid,p_company_id uuid,p_authority_version_id uuid,p_url text,p_evidence jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v gridex_certificate_trust.authority_versions%rowtype; result uuid; system_actor constant uuid:=gridex_certificate_trust.crl_source_system_actor_v1();
BEGIN
 IF p_actor IS DISTINCT FROM system_actor
  OR NOT EXISTS(SELECT FROM auth.users u WHERE u.id=p_actor AND u.raw_app_meta_data @> '{"system_account":true}'::jsonb)
  OR NOT EXISTS(SELECT FROM public.company_memberships x WHERE x.company_id=p_company_id AND x.user_id=p_actor AND x.status='active' AND x.is_active AND x.accepted_at IS NOT NULL)
 THEN RAISE EXCEPTION 'ediel_crl_source_system_actor_required' USING ERRCODE='42501'; END IF;
 SELECT * INTO v FROM gridex_certificate_trust.authority_versions WHERE id=p_authority_version_id AND company_id=p_company_id AND valid_from<=now() AND valid_to>now();
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_crl_source_edition_not_current'; END IF;
 IF NOT gridex_certificate_trust.crl_url_valid_v1(p_url) THEN RAISE EXCEPTION 'ediel_crl_source_url_invalid'; END IF;
 IF p_evidence IS NULL OR jsonb_typeof(p_evidence) IS DISTINCT FROM 'object' OR p_evidence->>'source' IS DISTINCT FROM 'system'
  OR jsonb_typeof(p_evidence->'certificates') IS DISTINCT FROM 'array' OR jsonb_array_length(p_evidence->'certificates') NOT BETWEEN 1 AND 256
  OR octet_length(p_evidence::text)>262144
  OR EXISTS(SELECT FROM jsonb_array_elements(p_evidence->'certificates') c WHERE jsonb_typeof(c)<>'object'
   OR coalesce(c->>'fingerprintSha256','') !~ '^[a-f0-9]{64}$'
   OR c->>'table' IS NULL OR c->>'table' NOT IN ('platform_actor_certificates','ediel_certificate_directory_cache','ediel_certificates'))
 THEN RAISE EXCEPTION 'ediel_crl_source_evidence_invalid'; END IF;
 SELECT id INTO result FROM gridex_certificate_trust.crl_source_proposals WHERE company_id=p_company_id AND authority_version_id=v.id AND url=p_url;
 IF FOUND THEN RETURN result; END IF;
 IF EXISTS(SELECT FROM gridex_certificate_trust.crl_sources s WHERE s.authority_version_id=v.id AND s.url=p_url) THEN RETURN NULL; END IF;
 INSERT INTO gridex_certificate_trust.crl_source_proposals(company_id,environment,authority_version_id,url,evidence,proposed_by)
 VALUES(p_company_id,v.environment,v.id,p_url,p_evidence,p_actor)
 ON CONFLICT (company_id,authority_version_id,url) DO NOTHING RETURNING id INTO result;
 IF result IS NULL THEN
  SELECT id INTO result FROM gridex_certificate_trust.crl_source_proposals WHERE company_id=p_company_id AND authority_version_id=v.id AND url=p_url;
  RETURN result;
 END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
 VALUES(p_company_id,p_actor,'ediel_crl_source_proposal',result::text,'ediel.crl_source.proposed',
  jsonb_build_object('source','system','authorityVersionId',v.id,'environment',v.environment,'url',p_url,'evidence',p_evidence));
 RETURN result;
END $$;

CREATE FUNCTION gridex_certificate_trust.crl_source_decide_v1(p_actor uuid,p_company_id uuid,p_proposal_id uuid,p_decision text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p gridex_certificate_trust.crl_source_proposals%rowtype; source uuid;
BEGIN
 IF p_decision IS NULL OR p_decision NOT IN ('approve','reject') THEN RAISE EXCEPTION 'ediel_crl_source_decision_invalid'; END IF;
 IF p_actor IS NULL OR p_actor=gridex_certificate_trust.crl_source_system_actor_v1()
  OR EXISTS(SELECT FROM auth.users u WHERE u.id=p_actor AND u.raw_app_meta_data @> '{"system_account":true}'::jsonb)
  OR NOT gridex_certificate_trust.actor_authorized_v2(p_actor,p_company_id)
 THEN RAISE EXCEPTION 'ediel_crl_source_decider_not_authorized' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM gridex_certificate_trust.crl_source_proposals WHERE id=p_proposal_id AND company_id=p_company_id FOR UPDATE;
 IF NOT FOUND OR p.status<>'proposed' THEN RAISE EXCEPTION 'ediel_crl_source_proposal_not_open'; END IF;
 IF p_actor=p.proposed_by THEN RAISE EXCEPTION 'ediel_certificate_trust_four_eyes_required' USING ERRCODE='42501'; END IF;
 IF p_decision='approve' THEN
  IF NOT EXISTS(SELECT FROM gridex_certificate_trust.authority_versions v WHERE v.id=p.authority_version_id AND v.company_id=p.company_id AND v.valid_to>now())
  THEN RAISE EXCEPTION 'ediel_crl_source_edition_not_current'; END IF;
  INSERT INTO gridex_certificate_trust.crl_sources(authority_version_id,company_id,url) VALUES(p.authority_version_id,p.company_id,p.url)
  ON CONFLICT (authority_version_id,url) DO NOTHING RETURNING id INTO source;
  IF source IS NULL THEN SELECT id INTO STRICT source FROM gridex_certificate_trust.crl_sources WHERE authority_version_id=p.authority_version_id AND url=p.url AND company_id=p.company_id; END IF;
  UPDATE gridex_certificate_trust.crl_source_proposals SET status='published',decided_by=p_actor,decided_at=now(),crl_source_id=source WHERE id=p.id;
 ELSE
  UPDATE gridex_certificate_trust.crl_source_proposals SET status='rejected',decided_by=p_actor,decided_at=now() WHERE id=p.id;
 END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
 VALUES(p.company_id,p_actor,'ediel_crl_source_proposal',p.id::text,CASE WHEN p_decision='approve' THEN 'ediel.crl_source.approved' ELSE 'ediel.crl_source.rejected' END,
  jsonb_build_object('proposedBy',p.proposed_by,'authorityVersionId',p.authority_version_id,'url',p.url,'crlSourceId',source,'evidence',p.evidence));
 RETURN source;
END $$;

CREATE FUNCTION gridex_certificate_trust.crl_source_proposals_v1(p_actor uuid,p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT gridex_certificate_trust.actor_authorized_v2(p_actor,p_company_id) THEN RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'environment',p.environment,'authorityVersionId',p.authority_version_id,'url',p.url,
  'evidence',p.evidence,'proposedBy',p.proposed_by,'proposedAt',p.proposed_at) ORDER BY p.proposed_at DESC),'[]'::jsonb)
  FROM gridex_certificate_trust.crl_source_proposals p WHERE p.company_id=p_company_id AND p.status='proposed');
END $$;

DO $grants$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['gridex_certificate_trust.crl_source_candidates_v1()','gridex_certificate_trust.crl_source_propose_v1(uuid,uuid,uuid,text,jsonb)',
  'gridex_certificate_trust.crl_source_decide_v1(uuid,uuid,uuid,text)','gridex_certificate_trust.crl_source_proposals_v1(uuid,uuid)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END $grants$;

-- Publika ingångar: endast service_role (cron-jobbet och serverns adminåtgärd).
CREATE FUNCTION public.gridex_ediel_crl_source_candidates_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.crl_source_candidates_v1(); END $$;
CREATE FUNCTION public.gridex_ediel_crl_source_propose_v1(p_actor_user_id uuid,p_company_id uuid,p_authority_version_id uuid,p_url text,p_evidence jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.crl_source_propose_v1(p_actor_user_id,p_company_id,p_authority_version_id,p_url,p_evidence); END $$;
CREATE FUNCTION public.gridex_ediel_crl_source_decide_v1(p_actor_user_id uuid,p_company_id uuid,p_proposal_id uuid,p_decision text) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.crl_source_decide_v1(p_actor_user_id,p_company_id,p_proposal_id,p_decision); END $$;
CREATE FUNCTION public.gridex_ediel_crl_source_proposals_v1(p_actor_user_id uuid,p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.crl_source_proposals_v1(p_actor_user_id,p_company_id); END $$;
DO $grants$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.gridex_ediel_crl_source_candidates_v1()','public.gridex_ediel_crl_source_propose_v1(uuid,uuid,uuid,text,jsonb)',
  'public.gridex_ediel_crl_source_decide_v1(uuid,uuid,uuid,text)','public.gridex_ediel_crl_source_proposals_v1(uuid,uuid)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END $grants$;

COMMIT;
