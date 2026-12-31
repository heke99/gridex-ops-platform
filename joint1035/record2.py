from pathlib import Path as P
from hashlib import sha256
import re,sys
sha=lambda v:sha256(v.encode()).hexdigest()
raw=P('/tmp/gridex-maintenance870/supabase/schema.sql').read_bytes().decode()
assert sha(raw)=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
raw=raw.replace("\r\n","\n")
name='gridex_registry_import.require_write_binding_v1'
f='CREATE FUNCTION '+name
i=raw.index(f+'(')
v=raw[i:raw.index('\n--\n',i)].strip()
def swap(s,old,new):
 assert s.count(old)==1,old
 return s.replace(old,new)
t=swap(v,f,'CREATE OR REPLACE FUNCTION '+name)
t=swap(t,' fragment text;',' fragment text; candidate_routes jsonb;')
t=swap(t,' FOR a IN SELECT value FROM jsonb_array_elements(p_records)',""" -- Decode each route only once, without deduplication or type conversion.
 SELECT coalesce(jsonb_object_agg(k,bucket),'{}'::jsonb) INTO candidate_routes
 FROM (
   SELECT q->>'edielId' AS k,jsonb_agg(q) AS bucket
   FROM jsonb_array_elements(p_plan->'routes') q
   WHERE q->>'status'='candidate' AND q->>'edielId' IS NOT NULL
   GROUP BY q->>'edielId'
 ) per_party;
 -- Materialize toasted source bytes once before searching each fragment.
 p_source:=p_source || ''::bytea;
 FOR a IN SELECT value FROM jsonb_array_elements(p_records)""")
t=swap(t,"IF NOT EXISTS(SELECT FROM jsonb_array_elements(p_plan->'routes') q","IF NOT EXISTS(SELECT FROM jsonb_array_elements(candidate_routes->eid) q")
sigh=sha(v.split('$_$')[1])
assert v.count('EXCEPT ALL')==2 and t.count('EXCEPT ALL')==2
s="""-- Local only. Identical route predicates, including multiplicity.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $only$
DECLARE f regprocedure:='gridex_registry_import.require_write_binding_v1(bytea,jsonb,jsonb,text)'::regprocedure;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=f AND NOT prosecdef AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='"""+sigh+"""')
   OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=f AND a.grantee<>p.proowner)
 THEN RAISE EXCEPTION 'require_binding_changed';END IF;
END $only$;
"""+t+"""
COMMIT;
"""
P('record.sql').write_text(s)
P('binding').write_text('joint1035/record.sql@'+sha(s))
print('binding',sigh,sha(t.split('$_$')[1]),sha(s))
