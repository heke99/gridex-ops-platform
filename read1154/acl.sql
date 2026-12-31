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
