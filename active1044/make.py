from pathlib import Path as P
import re,hashlib
assert __debug__
def sha(text):return hashlib.sha256(text.encode()).hexdigest()
def get(path,h):
 text=P(path).read_bytes().decode()
 assert sha(text)==h
 return text
def rep(x,a,b,num=1):
 assert x.count(a)==num,(a,x.count(a))
 return x.replace(a,b)
schema=get('/tmp/gridex-maintenance870/supabase/schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
base=get('../batch1041/supabase/migrations/20270120679276_registry_review_owner_history.sql','bb7fe65ab351d7edb372a7b52a483d7293224b10132f64210a1d82ff06035865')
before=dict(row.split('\t') for row in get('../batch1041/defs.tsv','9b5043d3caebd472ec21e8eb696142613ae2c4f05f660079e48aa82222c8614c').splitlines())
view='public.gridex_o6_3_safe_blank_subaddress_candidates_v'
key="CREATE VIEW "+view+" WITH (security_invoker='true') AS\n"
assert schema.count(key)==1
source=schema.split(key)[1].split('\n\n--')[0]
assert sha(source)=='3d20f5cfe8a48b1c3eea8379c73e0f1ea69e9e861936e1165886744b2f63c35d'
assert source.endswith(';') and source.count(';')==1 and len(source.encode())==9360
deps=sorted(set(re.findall(r'public\.\w+',source)))
assert deps==['public.platform_actor_identifiers','public.platform_actor_roles','public.platform_actor_routes','public.platform_market_actors']
assert not any(re.search(r'\b[arg]\b',literal) for literal in re.findall(r"'[^']*'",source))
assert 'p_actor_id' not in source and 'view_part_' not in source
assert re.findall(r'\b([arg])\b(?!\.)',source)==['r','r','g','a']
assert 'GROUP BY active_routes.actor_id, active_routes.family, active_routes.env' in source
assert 'JOIN grouped g ON (((g.actor_id = r.actor_id)' in source
def restrict(actor):
 old="FROM public.platform_actor_routes r\n          WHERE "
 text=rep(source,old,old+"r.actor_id = "+actor+" AND ")
 # Using private query aliases to avoid collisions with the three PL/pgSQL rows.
 text=re.sub(r'\b([arg])\b',r'view_part_\1',text)
 assert text.replace('view_part_','').replace('r.actor_id = '+actor+' AND ','')==source
 return text[:-1]
tabnames=',\n              '.join("'"+d+"'::regclass" for d in deps)
predicate=f"""SELECT FROM pg_catalog.pg_class vw
   WHERE vw.oid='{view}'::regclass AND vw.relkind='v'
    AND vw.reloptions=ARRAY['security_invoker=true']::text[]
    AND pg_catalog.has_column_privilege(vw.oid,'actor_id','SELECT')
    AND pg_catalog.has_column_privilege(vw.oid,'route_id','SELECT')
    AND pg_catalog.has_column_privilege(vw.oid,'can_auto_confirm','SELECT')
    AND encode(sha256(convert_to(pg_catalog.pg_get_viewdef(vw.oid),'UTF8')),'hex')='{sha(source)}'
    AND (SELECT count(DISTINCT dep.refobjid)=4 AND bool_and(dep.refobjid IN (
              {tabnames}))
         FROM pg_catalog.pg_rewrite rw JOIN pg_catalog.pg_depend dep
           ON dep.classid='pg_catalog.pg_rewrite'::regclass AND dep.objid=rw.oid
         WHERE rw.ev_class=vw.oid AND rw.rulename='_RETURN' AND dep.refclassid='pg_catalog.pg_class'::regclass
           AND dep.refobjid<>vw.oid)"""
guard=f""" -- Keep the original SELECT authorizations and relation locks. No source rows are evaluated here.
 PERFORM origin.actor_id,origin.route_id,origin.can_auto_confirm FROM {view} AS origin WHERE false;
 IF NOT EXISTS({predicate})
 THEN RAISE EXCEPTION 'registry_subaddress_view_source_changed'; END IF;"""
pre="""BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='8000ms';
"""
P('preflight.sql').write_text(pre+f"""SELECT octet_length(pg_get_viewdef(vw.oid)),encode(sha256(convert_to(pg_get_viewdef(vw.oid),'UTF8')),'hex'),
       vw.reloptions,EXISTS({predicate})
 FROM pg_catalog.pg_class vw WHERE vw.oid='{view}'::regclass;
ROLLBACK;
""")
core=rep(base,'END $registry_owner_history$;',guard+'\nEND $registry_owner_history$;')
core=rep(core,' SELECT x.* INTO b FROM gridex_registry_import.batches x',guard+'\n SELECT x.* INTO b FROM gridex_registry_import.batches x')
core=rep(core,' FROM '+view+' c\n WHERE c.actor_id=a.id',""" -- Only actor_id partitions the original active_routes relation here.
 -- Keep every family, approval state, address and route for this actor in the view's own grouping.
 FROM (
"""+restrict('batch_ediel_verify_registry_grid_owner_v1.p_actor_id')+"""
 ) c
 WHERE c.actor_id=a.id""")
assert core.count('CREATE FUNCTION ')==12 and core.count('CREATE OR REPLACE FUNCTION ')==5
for marker in ['canonical_actor_is_platform_admin','FOR UPDATE','FOR SHARE','LOCK TABLE','statement_timeout','lock_timeout','gridex_registry_import.lock_import_graph_v1()','SECURITY DEFINER','UPDATE public.','INSERT INTO public.','DELETE FROM public.','REVOKE ALL ON FUNCTION','EXCEPT ALL']:
 assert core.count(marker)==base.count(marker),marker
def defs(sql):
 return {m['name']:sha(m['body']) for m in re.finditer(r'CREATE (?:OR REPLACE )?FUNCTION gridex_registry_import\.(?P<name>\w+)\([^)]*\)\s+RETURNS .*?\bAS (?P<tag>\$\w*\$)(?P<body>.*?)(?P=tag);',sql,re.S)}
assert defs(base)==before
after=defs(core)
assert after.keys()==before.keys()
changed=sorted(k for k in before if before[k]!=after[k])
assert changed==['batch_ediel_verify_registry_grid_owner_v1','reviewed_owners_with_history_v1']
print('source',sha(source),len(source.encode()),'bytes')
print('dependencies',deps,'security_invoker=true')
print('reverse alias and predicate comparison byte exact')
print('changed functions',changed)
assert not re.search(r'[ \t]+$',core,re.M)
P('guarded.sql').write_text(core)
P('defs.tsv').write_text(''.join(n+'\t'+h+'\n' for n,h in sorted(after.items())))
P('args').write_text('active1044/guarded.sql@'+sha(core)+' identity1006/declared.sql@10f47ad273c4386a4ea7fca87ee8a42504e74e70f2a421120a61cca1905d74fe\n')
print('SQL',sha(core),'bytes',len(core.encode()))
# The loaded function must contain the same restricted source byte for byte.
compare=pre+f"""DO $guard$
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
    OR current_setting('server_version_num')::integer/10000<>17
    OR current_database() NOT IN ('case_negative','case_positive') OR current_setting('transaction_read_only')<>'on'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_-]+/data$'
 THEN RAISE EXCEPTION 'isolated_registry_only'; END IF;
{guard}
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc fn
      WHERE fn.oid='gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'::regprocedure
        AND NOT fn.prosecdef AND 'search_path=pg_catalog'=ANY(fn.proconfig)
        AND position($inline${restrict('batch_ediel_verify_registry_grid_owner_v1.p_actor_id')}$inline$ IN fn.prosrc)>0)
 THEN RAISE EXCEPTION 'inline_view_required'; END IF;
END $guard$;
DO $compare$
DECLARE
 actual_count bigint;
 partition_count bigint;
 lost bigint;
 added bigint;
 lost_bytes bigint;
 added_bytes bigint;
BEGIN
 IF (SELECT count(*) FROM public.platform_actor_routes)<>339 OR (SELECT count(DISTINCT actor_id) FROM public.platform_actor_routes)<>173
 THEN RAISE EXCEPTION 'registry_first_file_fixture_required'; END IF;
 WITH actors AS MATERIALIZED (
  SELECT DISTINCT actor_id AS selected_id FROM public.platform_actor_routes
  UNION ALL SELECT NULL::uuid
 ), original AS MATERIALIZED (
  SELECT v.* FROM {view} v
 ), per_owner AS MATERIALIZED (
  SELECT vv.* FROM actors seed_actor
  CROSS JOIN LATERAL (
{restrict('seed_actor.selected_id')}
  ) vv
 ), base_bytes AS MATERIALIZED (
  SELECT convert_to(row_to_json(old_row)::text,'UTF8') rowbytes FROM original old_row
 ), fast_bytes AS MATERIALIZED (
  SELECT convert_to(row_to_json(new_row)::text,'UTF8') rowbytes FROM per_owner new_row
 )
 SELECT (SELECT count(*) FROM original),(SELECT count(*) FROM per_owner),
    (SELECT count(*) FROM (TABLE original EXCEPT ALL TABLE per_owner) diff),
    (SELECT count(*) FROM (TABLE per_owner EXCEPT ALL TABLE original) diff),
    (SELECT count(*) FROM (TABLE base_bytes EXCEPT ALL TABLE fast_bytes) diff),
    (SELECT count(*) FROM (TABLE fast_bytes EXCEPT ALL TABLE base_bytes) diff)
 INTO actual_count,partition_count,lost,added,lost_bytes,added_bytes;
 IF actual_count=0 OR actual_count<>partition_count OR lost<>0 OR added<>0 OR lost_bytes<>0 OR added_bytes<>0
 THEN RAISE EXCEPTION 'registry_partition_mismatch %/% missing % extra % bytes -%/+%',actual_count,partition_count,lost,added,lost_bytes,added_bytes; END IF;
END $compare$;
SELECT '339|173|0|0|0|0';
ROLLBACK;
"""
assert compare.count(' EXCEPT ALL ')==4
P('compare.sql').write_text(compare)
print('comparison',sha(compare),'bytes',len(compare.encode()))
