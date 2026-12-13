-- CRL-källa: beslut och förslagslistan kräver plattformssuperadmin (ägarbeslut 2026-12-13).
-- Bakgrund: 20261213900000 lät varje aktiv bolagsmedlem med communication.write (actor_authorized_v2)
-- lista och besluta om systemaktörens CRL-källförslag. Ägaren har beslutat att CRL-källor är en
-- plattformsangelägenhet: en bolagsadministratör med communication.write ska nekas, som försvar på djupet
-- bakom UI-vakten (guard.isPlatformAdmin).
--
-- Behörighet: public.canonical_actor_is_platform_admin(p_actor) är TRUE. Den bygger på admin_users eller en
-- bolagslös user_roles-roll (super_admin/platform_admin) och kräver INTE medlemskap i bolaget, så
-- actor_authorized_v2 ersätts här i stället för att kombineras med den (en plattformsadmin utan medlemskap
-- skulle annars nekas). Bolagsavgränsningen består: förslaget måste fortfarande höra till p_company_id, och
-- listan returnerar bara förslag för p_company_id.
-- Systemaktören kan aldrig besluta: den uttryckliga spärren behålls (fast id och system_account), och
-- den kan inte heller vara plattformsadmin eftersom den är spärrad (banned_until 2126-12-31).
-- crl_source_propose_v1, tabellen, RLS och grants är oförändrade. Felmeddelanden och felkod 42501 är
-- desamma som tidigare. Förutsättningen canonical_actor_is_platform_admin pinnas med sha256.

BEGIN;

DO $pin$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.canonical_actor_is_platform_admin(uuid)'::regprocedure)
  IS DISTINCT FROM (SELECT encode(sha256(convert_to($b$
  select p_user_id is not null
    and exists (
      select 1
      from auth.users u
      join public.user_profiles up on up.id=u.id
      where u.id=p_user_id
        and u.deleted_at is null
        and (u.banned_until is null or u.banned_until <= now())
        and up.user_status='active'
    )
    and (
      exists (
        select 1
        from public.admin_users au
        where au.user_id=p_user_id
          and coalesce(au.is_active,true)
          and public.gridex_normalize_platform_role(au.role)
            in ('super_admin','platform_admin')
      )
      or exists (
        select 1
        from public.user_roles ur
        left join public.roles r on r.id=ur.role_id
        where ur.user_id=p_user_id
          and ur.company_id is null
          and coalesce(ur.is_active,true)
          and coalesce(ur.status,'active')='active'
          and public.gridex_normalize_platform_role(coalesce(ur.role,r.key,r.name))
            in ('super_admin','platform_admin')
      )
    )
$b$,'UTF8')),'hex'))
 THEN RAISE EXCEPTION 'ediel_crl_source_platform_admin_prerequisite_changed: canonical_actor_is_platform_admin' USING ERRCODE='55000'; END IF;
END $pin$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.crl_source_decide_v1(p_actor uuid,p_company_id uuid,p_proposal_id uuid,p_decision text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p gridex_certificate_trust.crl_source_proposals%rowtype; source uuid;
BEGIN
 IF p_decision IS NULL OR p_decision NOT IN ('approve','reject') THEN RAISE EXCEPTION 'ediel_crl_source_decision_invalid'; END IF;
 IF p_actor IS NULL OR p_company_id IS NULL OR p_actor=gridex_certificate_trust.crl_source_system_actor_v1()
  OR EXISTS(SELECT FROM auth.users u WHERE u.id=p_actor AND u.raw_app_meta_data @> '{"system_account":true}'::jsonb)
  OR public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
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

CREATE OR REPLACE FUNCTION gridex_certificate_trust.crl_source_proposals_v1(p_actor uuid,p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_actor IS NULL OR p_company_id IS NULL OR p_actor=gridex_certificate_trust.crl_source_system_actor_v1()
  OR public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'environment',p.environment,'authorityVersionId',p.authority_version_id,'url',p.url,
  'evidence',p.evidence,'proposedBy',p.proposed_by,'proposedAt',p.proposed_at) ORDER BY p.proposed_at DESC),'[]'::jsonb)
  FROM gridex_certificate_trust.crl_source_proposals p WHERE p.company_id=p_company_id AND p.status='proposed');
END $$;

-- CREATE OR REPLACE behåller ACL; samma grants som 20261213900000 bekräftas uttryckligen.
DO $grants$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['gridex_certificate_trust.crl_source_decide_v1(uuid,uuid,uuid,text)','gridex_certificate_trust.crl_source_proposals_v1(uuid,uuid)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END $grants$;

COMMIT;
