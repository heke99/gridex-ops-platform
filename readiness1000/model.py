"""Private, isolated comparison only. Never run on a live database."""
from pathlib import Path
import re,hashlib
assert __debug__
digest=lambda text: hashlib.sha256(text.encode()).hexdigest()
def pin(name,sha):
    text=Path(name).read_bytes().decode()
    assert digest(text)==sha,name
    return text
schema=pin('/tmp/gridex-maintenance870/supabase/schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
batch=pin('../fast1000/owner1001.sql','77b05d4f4887cf0a0b1060e60e08d498a758dff1c07c3171d9db208e652d34d4')
def extract(text,name):
    anchor='CREATE FUNCTION '+name+'('
    assert text.count(anchor)==1
    pos=text.index(anchor)
    tag=re.search(r' AS (\$\w*\$)',text[pos:pos+950])[1]
    sql=text[pos:text.index(tag+';',pos)+len(tag)+1]
    assert sql.count(tag)==2
    return sql,sql.split(tag)[1]
def swap(src,old,new):
    assert src.count(old)==1,old
    return src.replace(old,new)
g='gridex_registry_import.'
main=g+'batch_ediel_verify_registry_grid_owner_v1'
orig,body=extract(batch,main)
_,refresh=extract(schema,g+'refresh_grid_owners_v1')
assert 'LANGUAGE plpgsql SECURITY INVOKER' in orig
sig=main+'(uuid,uuid,jsonb)'
pins={sig:body,g+'refresh_grid_owners_v1(uuid)':refresh}
for key in [g+'lock_import_graph_v1()','public.gridex_grid_owner_name_key(text)','public.gridex_audit_critical_row_change()','gridex_internal.actor_open_blocking_conflict_counts()']:
    pins[key]=extract(schema,key.partition('(')[0])[1]
header="""-- OFFLINE model after fast1000/owner1001.sql on the exact frozen schema only. No migration.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
"""
for name,source in pins.items():
    header+=f""" IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='{name}'::regprocedure)
      IS DISTINCT FROM '{digest(source)}' THEN RAISE EXCEPTION 'frozen_source_required {name}'; END IF;
"""
header+=f""" IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
          WHERE p.oid='{sig}'::regprocedure AND acl.grantee<>p.proowner)
    OR (SELECT prosecdef FROM pg_proc WHERE oid='{sig}'::regprocedure) IS NOT FALSE
    THEN RAISE EXCEPTION 'private_comparison_only'; END IF;
END $guard$;
"""
quick=swap(orig,'CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ')
quick=swap(quick,' ready public.actor_readiness_status%rowtype;', ' ready public.actor_readiness_status%rowtype; owner_name_key text;')
quick=swap(quick,'public.gridex_grid_owner_name_key(a.name)','owner_name_key')
quick=swap(quick,' SELECT array_agg(x.id) INTO owners',' owner_name_key:=public.gridex_grid_owner_name_key(a.name);\n SELECT array_agg(x.id) INTO owners')
# Embed only the locked single-actor path in the batch function. The original refresh entrypoint stays intact.
anchor=" IF gridex_registry_import.refresh_grid_owners_v1(a.id)<>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict'; END IF;"
content=refresh[refresh.index(' WITH scoped AS ('):refresh.index(' GET DIAGNOSTICS n=ROW_COUNT;')]
assert 'p_actor_id IS NULL OR a.id=p_actor_id' in content
renamed=re.sub(r'\b([agr])\b',r'fresh_\1',content)
assert re.sub(r'\bfresh_([agr])\b',r'\1',renamed)==content
snapshot=swap(renamed,'JOIN public.actor_readiness_status fresh_r ON','JOIN pg_catalog.unnest(ARRAY[ready]::public.actor_readiness_status[]) fresh_r ON')
block=""" -- Preserve the original materialization if latest certificate ordering could be ambiguous.
 IF ready.platform_market_actor_id IS DISTINCT FROM a.id OR a.id IS DISTINCT FROM p_actor_id OR EXISTS(
   SELECT FROM public.platform_actor_certificates rc WHERE rc.actor_id=p_actor_id
    AND rc.environment='production' AND rc.purpose='encryption'
    GROUP BY rc.valid_to HAVING count(*)>1
 ) THEN
"""+anchor+"""
 ELSE
"""+snapshot+""" GET DIAGNOSTICS ready_refresh_count=ROW_COUNT;
 IF ready_refresh_count<>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict'; END IF;
 END IF;"""
combined=swap(quick,anchor,block)
combined=swap(combined,'owner_name_key text;', 'owner_name_key text; ready_refresh_count bigint;')
assert combined.count('clock_timestamp()')==orig.count('clock_timestamp()')
assert combined.count('RAISE EXCEPTION')==orig.count('RAISE EXCEPTION')+1
assert combined.count('FOR UPDATE')==orig.count('FOR UPDATE')+1
assert combined.count('SET search_path')==orig.count('SET search_path')==1
assert combined.index('SELECT * INTO ready FROM')<combined.index('INSERT INTO public.grid_owners(')<combined.index('JOIN pg_catalog.unnest(ARRAY[ready]')
for filename,out in [('model.sql',combined),('nameonly.sql',quick)]:
    result=header+out+'\nCOMMIT;\n'
    Path(filename).write_text(result)
    print(filename,digest(result))
