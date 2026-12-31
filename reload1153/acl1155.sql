BEGIN;
CREATE OR REPLACE FUNCTION public.ediel_registry_file_decision_v1(p_actor_user_id uuid,p_preview_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 IF NOT EXISTS (SELECT FROM gridex_registry_import.xml_previews
                WHERE id=p_preview_id AND actor_user_id=p_actor_user_id) THEN
  RAISE EXCEPTION 'ediel_registry_preview_unavailable' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object('decisionId',id,'previewId',preview_id,'sourceSha256',source_sha256,
  'snapshotSha256',snapshot_sha256,'planSha256',plan_sha256,'generatedAt',generated_at,
  'approvedAt',approved_at,'status','file_approved','published',false)
 INTO result FROM gridex_registry_import.xml_file_decisions
 WHERE preview_id=p_preview_id AND actor_user_id=p_actor_user_id;
 RETURN result;
END $$;
-- Same SELECT before and after the local fixture's CREATE OR REPLACE.
-- Require one row with guarded = true, equal authority hashes and the expected source hashes.
WITH target AS (
 SELECT p.*
 FROM pg_catalog.pg_proc p
 WHERE p.oid='public.ediel_registry_file_decision_v1(uuid,uuid)'::regprocedure
), check_acl AS (
 SELECT p.oid,
  count(*) FILTER (WHERE acl.grantee='service_role'::regrole AND acl.grantor=p.proowner
   AND acl.privilege_type='EXECUTE' AND NOT acl.is_grantable) AS service_grants,
  count(*) FILTER (WHERE acl.grantee NOT IN ('service_role'::regrole,p.proowner)
   OR acl.grantor<>p.proowner OR acl.privilege_type<>'EXECUTE'
   OR (acl.grantee<>p.proowner AND acl.is_grantable)) AS unexpected
 FROM target p CROSS JOIN LATERAL
   pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl
 GROUP BY p.oid
)
SELECT (
 a.service_grants=1 AND a.unexpected=0
 AND p.proowner NOT IN ('anon'::regrole,'authenticated'::regrole,'service_role'::regrole)
 AND pg_catalog.has_function_privilege('service_role',p.oid,'EXECUTE')
 AND NOT pg_catalog.has_function_privilege('service_role',p.oid,'EXECUTE WITH GRANT OPTION')
 AND NOT pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE')
 AND NOT pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE')
 AND p.prosecdef AND p.prokind='f' AND NOT p.proretset
 AND p.prorettype='jsonb'::regtype AND p.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
 AND p.proargnames=ARRAY['p_actor_user_id','p_preview_id']::text[]
 AND p.provolatile='v' AND NOT p.proleakproof AND NOT p.proisstrict
 AND pg_catalog.cardinality(p.proconfig)=2
 AND p.proconfig @> ARRAY['search_path=pg_catalog','TimeZone=UTC']::text[]
 ) IS TRUE AS guarded,
 pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
  (pg_catalog.to_jsonb(p)-'prosrc')::text,'UTF8')),'hex') AS authority_sha256,
 pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex') AS source_sha256
FROM target p JOIN check_acl a ON a.oid=p.oid;
CREATE OR REPLACE FUNCTION public.ediel_registry_file_decision_v1(p_actor_user_id uuid,p_preview_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$DECLARE v_decision_record jsonb; receipt_id uuid;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 IF NOT EXISTS (SELECT FROM gridex_registry_import.xml_previews
                WHERE id=p_preview_id AND actor_user_id=p_actor_user_id) THEN
  RAISE EXCEPTION 'ediel_registry_preview_unavailable' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object('decisionId',id,'previewId',preview_id,'sourceSha256',source_sha256,
  'snapshotSha256',snapshot_sha256,'planSha256',plan_sha256,'generatedAt',generated_at,
  'approvedAt',approved_at,'status','file_approved','published',false)
 INTO v_decision_record FROM gridex_registry_import.xml_file_decisions
 WHERE preview_id=p_preview_id AND actor_user_id=p_actor_user_id;
 IF v_decision_record IS NOT NULL AND EXISTS (
   SELECT FROM gridex_registry_import.write_decisions a
   WHERE a.decision_id=(v_decision_record->>'decisionId')::uuid AND a.actor_user_id=p_actor_user_id
 ) THEN
  -- One private decision, one applied source, one event for that actor and UI run.
  -- No fallback via file hash alone, no other user's audit counts or identities.
  SELECT CASE WHEN count(*)=1 THEN (array_agg(l.id))[1] END INTO receipt_id
  FROM gridex_registry_import.xml_file_decisions d
  JOIN gridex_registry_import.xml_previews x ON x.id=d.preview_id AND x.actor_user_id=d.actor_user_id
    AND x.source_sha256=d.source_sha256 AND x.snapshot_sha256=d.snapshot_sha256
    AND x.plan_sha256=d.plan_sha256 AND x.generated_at=d.generated_at
  JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id AND a.actor_user_id=d.actor_user_id
  JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=x.id
  JOIN gridex_registry_import.publication_plans p ON p.decision_id=d.id AND p.publication=x.review_plan->'publication'
  JOIN gridex_registry_import.electricity_sources s ON s.plan_id=p.id AND s.installed_by=d.actor_user_id AND s.file_time=d.generated_at
  JOIN gridex_registry_import.batches b ON b.source_sha256=x.source_sha256 AND b.actor_user_id=d.actor_user_id AND b.source_kind='companies_xml'
  JOIN LATERAL (
    SELECT j.id,j.metadata,count(*) OVER () AS copies FROM public.audit_logs j
    WHERE j.company_id IS NULL AND j.entity_type='platform_actor_import_run' AND j.entity_id=b.ui_run_id::text
      AND j.action='registry_electricity_source_committed' AND j.actor_user_id=d.actor_user_id
  ) l ON l.copies=1 AND l.metadata @> jsonb_build_object(
    'previewId',x.id,'decisionId',d.id,'planId',p.id,'bindingSha256',w.binding_sha256,
    'sourceSha256',x.source_sha256,'recordsSha256',w.records_sha256,'importRunId',b.import_run_id)
  WHERE x.id=p_preview_id AND x.actor_user_id=p_actor_user_id AND d.id=(v_decision_record->>'decisionId')::uuid
    AND b.normalized_sha256=w.records_sha256 AND b.source_bytes=x.source_bytes AND x.source_sha256=encode(sha256(x.source_bytes),'hex')
    AND b.result @> jsonb_build_object('uiRunId',b.ui_run_id,'importRunId',b.import_run_id,
      'errors',0,'conflicts',0,'reusedExistingRun',false)
    AND x.plan_sha256=encode(sha256(convert_to(x.review_plan::text,'UTF8')),'hex')
    AND a.confirmed_at>=greatest(w.shown_at,d.approved_at) AND a.confirmed_at<b.created_at
    AND b.created_at<=s.installed_at
    AND jsonb_array_length(w.effects)=1 AND w.effects#>'{0,version}'='4'::jsonb
    AND w.binding_sha256=encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',p_actor_user_id,x.id,
      x.source_sha256,x.snapshot_sha256,x.plan_sha256,w.records_sha256,w.effects)::text,'UTF8')),'hex')
    AND NOT EXISTS (SELECT FROM gridex_registry_import.electricity_sources n WHERE n.file_time>s.file_time);
  PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
  v_decision_record:=v_decision_record||jsonb_build_object('registerReadback',jsonb_build_object(
    'previewId',p_preview_id,'decisionId',v_decision_record->>'decisionId','sourceSha256',v_decision_record->>'sourceSha256',
    'receiptId',receipt_id));
 END IF;
 RETURN v_decision_record;
END
 $$;
-- Same SELECT before and after the local fixture's CREATE OR REPLACE.
-- Require one row with guarded = true, equal authority hashes and the expected source hashes.
WITH target AS (
 SELECT p.*
 FROM pg_catalog.pg_proc p
 WHERE p.oid='public.ediel_registry_file_decision_v1(uuid,uuid)'::regprocedure
), check_acl AS (
 SELECT p.oid,
  count(*) FILTER (WHERE acl.grantee='service_role'::regrole AND acl.grantor=p.proowner
   AND acl.privilege_type='EXECUTE' AND NOT acl.is_grantable) AS service_grants,
  count(*) FILTER (WHERE acl.grantee NOT IN ('service_role'::regrole,p.proowner)
   OR acl.grantor<>p.proowner OR acl.privilege_type<>'EXECUTE'
   OR (acl.grantee<>p.proowner AND acl.is_grantable)) AS unexpected
 FROM target p CROSS JOIN LATERAL
   pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl
 GROUP BY p.oid
)
SELECT (
 a.service_grants=1 AND a.unexpected=0
 AND p.proowner NOT IN ('anon'::regrole,'authenticated'::regrole,'service_role'::regrole)
 AND pg_catalog.has_function_privilege('service_role',p.oid,'EXECUTE')
 AND NOT pg_catalog.has_function_privilege('service_role',p.oid,'EXECUTE WITH GRANT OPTION')
 AND NOT pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE')
 AND NOT pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE')
 AND p.prosecdef AND p.prokind='f' AND NOT p.proretset
 AND p.prorettype='jsonb'::regtype AND p.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
 AND p.proargnames=ARRAY['p_actor_user_id','p_preview_id']::text[]
 AND p.provolatile='v' AND NOT p.proleakproof AND NOT p.proisstrict
 AND pg_catalog.cardinality(p.proconfig)=2
 AND p.proconfig @> ARRAY['search_path=pg_catalog','TimeZone=UTC']::text[]
 ) IS TRUE AS guarded,
 pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
  (pg_catalog.to_jsonb(p)-'prosrc')::text,'UTF8')),'hex') AS authority_sha256,
 pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex') AS source_sha256
FROM target p JOIN check_acl a ON a.oid=p.oid;
ROLLBACK;