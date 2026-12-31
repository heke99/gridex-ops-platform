-- Local only. Apply after the pinned 79276. No owner data changes.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $local$
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_-]+/data$'
    OR current_database() NOT IN ('postgres','case_positive','case_negative')
 THEN RAISE EXCEPTION 'isolated_registry_only'; END IF;
 IF EXISTS(SELECT FROM (VALUES
   ('gridex_registry_import.commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)'::regprocedure,'032fbd5d85f070a7fbbe9dfaa9fe667ee8c893904a55591e5e6538173b1ac02e'),
   ('gridex_registry_import.require_write_binding_v1(bytea,jsonb,jsonb,text)'::regprocedure,'e7d3fb14be522b004d2fbcdc93b1baf4662688d185ce7ca171b53c3e5dde09c6')
  ) expected(id,digest) LEFT JOIN pg_proc f ON f.oid=expected.id
  WHERE encode(sha256(convert_to(f.prosrc,'UTF8')),'hex') IS DISTINCT FROM expected.digest)
 THEN RAISE EXCEPTION 'reviewed_79276_required'; END IF;
END $local$;
DO $owner_effect_guard$
DECLARE
 target constant regprocedure:='gridex_registry_import.owner_effects_v1(jsonb,jsonb,jsonb)'::regprocedure;
 f pg_proc%rowtype;
 initial jsonb;
 expected text;
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17
    OR current_setting('session_replication_role')<>'origin'
    OR current_setting('check_function_bodies')<>'on'
 THEN RAISE EXCEPTION 'owner_effect_installation_context_required'; END IF;
 FOR phase IN 0..1 LOOP
  SELECT * INTO STRICT f FROM pg_proc WHERE oid=target;
  expected:=CASE phase WHEN 0 THEN 'd0891610508adc8c6b5eb123933e297a902cdb9aa9ed86b5eae1e7cc2d0fd49d' ELSE '741e837917c66e055d338967fc53146bb35b24ea1d1d9e35dcb8a6bce6466ade' END;
  IF (encode(sha256(convert_to(f.prosrc,'UTF8')),'hex')=expected
      AND f.prokind='f' AND NOT f.prosecdef AND f.provolatile='i'
      AND f.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
      AND f.proconfig=ARRAY['search_path=pg_catalog']::text[]
      AND f.proargnames=ARRAY['p_before','p_after','p_items']::text[]
      AND f.pronargs=3 AND f.pronargdefaults=0 AND f.prorettype='jsonb'::regtype
      AND NOT f.proisstrict AND NOT f.proretset AND NOT f.proleakproof AND f.proparallel='u'
      AND NOT has_function_privilege('anon',f.oid,'execute')
      AND NOT has_function_privilege('authenticated',f.oid,'execute')
      AND NOT has_function_privilege('service_role',f.oid,'execute')
      AND NOT EXISTS(SELECT FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) e
          WHERE e.grantee<>f.proowner)) IS NOT TRUE
  THEN RAISE EXCEPTION 'owner_effect_contract_changed'; END IF;
  IF phase=0 THEN
   initial:=to_jsonb(f)-'prosrc';
   EXECUTE $owner_effect_replace$
CREATE OR REPLACE FUNCTION gridex_registry_import.owner_effects_v1(p_before jsonb, p_after jsonb, p_items jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE result jsonb;
 old_owner_rows jsonb; new_owner_rows jsonb; old_owner_hashes jsonb; new_owner_hashes jsonb;
BEGIN
 IF (p_before->>'baseline' ~ '^[0-9a-f]{64}$' AND p_before->>'outside' ~ '^[0-9a-f]{64}$'
     AND p_before->'outside'=p_after->'outside'
     AND p_before->>'protected' ~ '^[0-9a-f]{64}$' AND p_before->'protected'=p_after->'protected'
     AND jsonb_typeof(p_before->'existing')='object' AND jsonb_typeof(p_after->'existing')='object'
     AND (p_after->'existing') @> (p_before->'existing')
     AND jsonb_typeof(p_before->'owners')='object' AND jsonb_typeof(p_after->'owners')='object'
     AND jsonb_typeof(p_before->'rowHashes')='object' AND jsonb_typeof(p_after->'rowHashes')='object'
     AND jsonb_typeof(p_items)='array') IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_protected_owner_changed'; END IF;
 old_owner_rows:=p_before->'owners';
 new_owner_rows:=p_after->'owners';
 old_owner_hashes:=p_before->'rowHashes';
 new_owner_hashes:=p_after->'rowHashes';
 IF EXISTS(SELECT FROM jsonb_object_keys((old_owner_rows)||(new_owner_rows)) eid
    WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(p_items) i WHERE i->>'edielId'=eid))
 THEN RAISE EXCEPTION 'ediel_registry_owner_not_reviewed'; END IF;
 WITH outcomes AS (
   SELECT i,i->>'edielId' AS eid,coalesce(old_owner_rows->(i->>'edielId'),'[]'::jsonb) AS old_rows,
     coalesce(new_owner_rows->(i->>'edielId'),'[]'::jsonb) AS new_rows
   FROM jsonb_array_elements(p_items) i
 )
 SELECT jsonb_object_agg_unique(eid,jsonb_build_object('before',old_rows,'after',new_rows,
          'reason',i->'reason','families',i->'families','newOwner',i->'newOwner'))
 INTO result FROM outcomes;
 IF EXISTS(SELECT FROM jsonb_each(result) e WHERE (
    -- En spärrad nätägarrad ska vara byte för byte oförändrad. En
    -- omprövad väg kan samtidigt ha ändrats och redovisas då före/efter.
    (e.value->>'reason' IS NOT NULL
       AND (old_owner_hashes->e.key) IS NOT DISTINCT FROM (new_owner_hashes->e.key)
       AND jsonb_array_length(e.value->'before')=jsonb_array_length(e.value->'after'))
    OR (e.value->'reason'='null'::jsonb AND jsonb_array_length(e.value->'after')=1
        AND jsonb_array_length(e.value->'before')=CASE WHEN (e.value->>'newOwner')::boolean THEN 0 ELSE 1 END
        AND e.value#>>'{after,0,actor}'=e.key AND e.value#>>'{after,0,edielId}'=e.key
        AND jsonb_typeof(e.value#>'{after,0,routes}')='array'
        AND jsonb_array_length(e.value#>'{after,0,routes}')=jsonb_array_length(e.value->'families')
        AND NOT EXISTS(SELECT FROM jsonb_array_elements_text(e.value#>'{after,0,routes}') x
                       WHERE (x ~ '^[0-9a-f]{64}$') IS NOT TRUE)))
   IS NOT TRUE)
 THEN RAISE EXCEPTION 'ediel_registry_owner_effect_changed'; END IF;
 RETURN jsonb_build_object('baseline',p_before->'baseline','owners',coalesce(result,'{}'::jsonb));
END $_$;
$owner_effect_replace$;
  ELSIF (to_jsonb(f)-'prosrc') IS DISTINCT FROM initial THEN
   RAISE EXCEPTION 'owner_effect_metadata_changed';
  END IF;
 END LOOP;
END $owner_effect_guard$;
COMMIT;
