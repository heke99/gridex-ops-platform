from pathlib import Path
from hashlib import sha256
h=lambda s:sha256(s.encode()).hexdigest()
r=Path('/tmp/gridex-maintenance870')
sql=(r/'supabase/migrations/20270120679254_registry_owner_state.sql').read_text()
assert h(sql)=='1742c46e88d8f03993674556bbe3a496c1ab66ed63f78cfd079b52dd420c0a5e'
old=sql.split(' AS $$',1)[1].split('$$;',1)[0]
assert h(old)=='4174f20fd6731f99b6aecc2bf21fee37154c81c50213c1af2c6b23e3836197fa'
export=(r/'supabase/schema.sql').read_text()
assert old==export.split('CREATE FUNCTION gridex_registry_import.owner_state_v1(p_records jsonb)',1)[1].split('AS $_$',1)[1].split('$_$;',1)[0]
before="""   'baseline',(SELECT encode(sha256(convert_to(coalesce(string_agg(digest,'' ORDER BY kind,id),''),'UTF8')),'hex') FROM evidence WHERE relevant),"""
after="""   -- Only the pre-import baseline enters owner_effects_v1. Include every additional
   -- role on either related path, including inactive, manual and unknown roles.
   -- No raw row, source, identifier or technical key leaves the digest.
   'baseline',(
     WITH extra AS MATERIALIZED (
       SELECT r.actor_id,
         CASE WHEN jsonb_typeof(r.metadata->'importRunId')='string'
              THEN r.metadata->>'importRunId' END AS run_ref,
         encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') AS digest
       FROM public.platform_actor_roles r WHERE r.actor_id IN (SELECT id FROM related)
         AND r.actor_role IS DISTINCT FROM 'grid_owner'
     ), bindings AS (
       SELECT 1 AS tag,digest FROM extra
       UNION ALL
       SELECT 2,encode(sha256(convert_to(to_jsonb(i)::text,'UTF8')),'hex')
       FROM public.platform_actor_identifiers i WHERE i.actor_id IN (SELECT actor_id FROM extra)
         AND lower(i.identifier_type) IN ('edielid','ediel_id','ediel')
       UNION ALL
       -- A change to a referenced historical import invalidates the preview.
       -- Its status or counters are never proof of a role or an authorization.
       SELECT 3,encode(sha256(convert_to(jsonb_build_array(
         u.id,u.import_type,u.started_at,u.safe,u.status,u.completed_at,u.records_failed
       )::text,'UTF8')),'hex')
       FROM public.platform_actor_import_runs u
       WHERE u.id::text COLLATE "C" IN (SELECT run_ref FROM extra WHERE run_ref IS NOT NULL)
     )
     SELECT encode(sha256(convert_to(coalesce(string_agg(digest,'' ORDER BY kind,id),'') ||
       coalesce((SELECT ':owner-role-input-v1:'||string_agg(tag::text||digest,'' ORDER BY tag,digest COLLATE "C") FROM bindings),''),
       'UTF8')),'hex') FROM evidence WHERE relevant
   ),"""
assert old.count(before)==1
new=old.replace(before,after)
print(h(old),h(new))
patch="""-- Local proposal only. The guard and the single replacement are atomic.
DO $change$
DECLARE
 target constant regprocedure:='gridex_registry_import.owner_state_v1(jsonb)'::regprocedure;
 pre record; post record;
BEGIN
 SELECT p.proowner,p.proacl,p.proconfig,p.provolatile,p.prosecdef,p.prolang,p.prosrc
   INTO STRICT pre FROM pg_catalog.pg_proc p WHERE p.oid=target;
 IF (pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pre.prosrc,'UTF8')),'hex')='PRE_SHA'
     AND pre.provolatile='s' AND NOT pre.prosecdef
     AND pre.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='sql')
     AND pg_catalog.lower(pg_catalog.array_to_string(pre.proconfig,','))='search_path=pg_catalog,timezone=utc'
     AND NOT pg_catalog.has_function_privilege('anon',target,'execute')
     AND NOT pg_catalog.has_function_privilege('authenticated',target,'execute')
     AND NOT pg_catalog.has_function_privilege('service_role',target,'execute'))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_owner_state_version_required'; END IF;
 EXECUTE $replacement$
CREATE OR REPLACE FUNCTION gridex_registry_import.owner_state_v1(p_records jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$BODY$$;
$replacement$;
 SELECT p.proowner,p.proacl,p.proconfig,p.provolatile,p.prosecdef,p.prolang,p.prosrc
   INTO STRICT post FROM pg_catalog.pg_proc p WHERE p.oid=target;
 IF (pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(post.prosrc,'UTF8')),'hex')='POST_SHA'
     AND ROW(post.proowner,post.proacl,post.proconfig,post.provolatile,post.prosecdef,post.prolang)
       IS NOT DISTINCT FROM ROW(pre.proowner,pre.proacl,pre.proconfig,pre.provolatile,pre.prosecdef,pre.prolang))
 IS NOT TRUE THEN RAISE EXCEPTION 'registry_owner_state_patch_changed'; END IF;
END $change$;
""".replace('PRE_SHA',h(old)).replace('POST_SHA',h(new)).replace('$$BODY$$','$$'+new+'$$')
Path('patch.sql').write_text(patch)
Path('original.sql').write_text(sql)
def ddl(name):
 p='CREATE TABLE public.'+name+' ('
 return p+export.split(p,1)[1].split('\n);',1)[0]+'\n);\n'
Path('tables.sql').write_text(ddl('platform_actor_roles')+ddl('platform_actor_identifiers')+ddl('platform_actor_import_runs'))
f=(r/'__tests__/ediel-registry-publication-owner-state.test.ts').read_text()
assert h(f)=='57dd65a3169120b5c37ebcb7816e0b06047d7bdb1235e42c8e1d817cc256fd34'
Path('original.test.txt').write_text(f)
f=f.replace('supabase/migrations/20270120679254_registry_owner_state.sql','original.sql')
f=f.replace('    CREATE TABLE platform_actor_identifiers(actor_id uuid,identifier_value text,identifier_type text);',"""    ${readFileSync('tables.sql','utf8')}""")
f=f.replace('    ${sql}',"""    ${sql}
    CREATE FUNCTION gridex_registry_import.before_model(p_records jsonb) RETURNS jsonb
      LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$"""+old+"""$$;
    ${readFileSync('patch.sql','utf8')}""")
f=f.replace('TRUNCATE grid_owners,','TRUNCATE platform_actor_import_runs,platform_actor_roles,grid_owners,')
f=f.replace('INSERT INTO platform_actor_identifiers VALUES','INSERT INTO platform_actor_identifiers(actor_id,identifier_value,identifier_type) VALUES')
f=f.replace("INSERT INTO platform_actor_identifiers SELECT", "INSERT INTO platform_actor_identifiers(actor_id,identifier_value,identifier_type) SELECT")
Path('__tests__/model.test.ts').write_text(f+Path('extra.inc').read_text())
