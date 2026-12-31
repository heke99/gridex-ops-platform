from pathlib import Path as P
import re,hashlib
j=P.cwd().parent
sha=lambda v:hashlib.sha256(v.encode()).hexdigest()
raw=(j/'batch1022/hooks.log').read_text()
assert raw.count('PASS synthetic only.')==2 and raw.count('PASS negative')==5
sources={}
for name,h in re.findall(r'Pinned local SQL (.*?) ([0-9a-f]{64})',raw):
 text=(j/name).read_text()
 assert sha(text)==h
 sources[name]=text
assert len(sources)==11
def extract(src,start,end):
 i=src.index(start)
 return src[i:src.index(end,i)]
def ensure_replace(s,a,b):
 assert s.count(a)==1,a
 return s.replace(a,b)
base=sources['history1019/base.sql']
prior=sources['owner1006/forward.sql']
fast=sources['owner1006/fast.sql']
cache=sources['fast1015/names.sql']
terminal=sources['batch1022/history.sql']
retired=sources['fast1008/retired.sql']
bounded=sources['batch1022/bounded.sql']
function="CREATE FUNCTION gridex_registry_import."
replacement="CREATE OR REPLACE FUNCTION gridex_registry_import."
revoke="REVOKE ALL ON FUNCTION gridex_registry_import."
pieces=[
"""-- Isolerad integration av modellerna för import av den granskade XML-filen.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
DO $local$
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR current_setting('server_version_num')::integer/10000<>17
 THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)'::regprocedure)
      IS DISTINCT FROM '7e1b8ed8663d922fdff830c59f8b45ccef8543ac2322d09e2c5f53580666d8e1'
 THEN RAISE EXCEPTION 'owner_check_basis_changed'; END IF;
END $local$;""",
 base,
 extract(prior,function+'historical_owner_roles_v1',function+'reviewed_owners_with_history_v1'),
 extract(fast,function+'batch_current_el_actor_source_v1',function+'batch_ediel_verify_registry_grid_owner_v1'),
 extract(cache,replacement+'batch_ediel_verify_registry_grid_owner_v1',replacement+'reviewed_owners_with_history_v1').replace(replacement,function),
 extract(fast,revoke+'batch_ediel_verify_registry_grid_owner_v1',replacement+'reviewed_owners_with_history_v1'),
 extract(terminal,replacement+'reviewed_owners_with_history_v1','COMMIT;').replace(replacement,function),
 extract(prior,revoke+'reviewed_owners_with_history_v1','commit;'),
 extract(retired,'DO $guard$','COMMIT;'),
 extract(bounded,'DO $guard$','COMMIT;'),
 """DO $acl$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.pronamespace='gridex_registry_import'::regnamespace
    AND p.proname IN ('historical_owner_roles_v1','owner_xml_declarations_v1','historical_identity_v1','reviewed_owners_with_history_v1',
     'batch_current_el_actor_source_v1','batch_route_source_v1','batch_require_el_route_v1','batch_ediel_verify_registry_el_actor_v1',
     'batch_ediel_verify_registry_grid_owner_v1','verify_owner_outcomes_v1','owner_state_v1','retired_el_route_v1','commit_registry_write_v1')
    AND (a.grantee<>p.proowner OR p.prosecdef))
 THEN RAISE EXCEPTION 'private_registry_scope_required';END IF;
END $acl$;
COMMIT;"""]
sql='\n\n'.join(v.strip() for v in pieces)+'\n'
print('functions',sql.count('CREATE FUNCTION'),sql.count('CREATE OR REPLACE FUNCTION'),sql.count('REVOKE ALL ON FUNCTION'))
def defs(s):
 for m in re.finditer(r'CREATE (?:OR REPLACE )?FUNCTION gridex_registry_import\.(\w+)\(',s):
  tag=re.search(r'\bAS (\$[a-z_]*\$)',s[m.end():])[1]
  yield m[1],sha(s[m.end():].split(tag)[1])
d={}
for text in sources.values():d.update(defs(text))
assert d==dict(defs(sql)) and len(d)==13
assert sql.count('REVOKE ALL ON FUNCTION')==9
P('single.sql').write_text(sql)
P('defs.tsv').write_text(''.join(n+'\t'+h+'\n' for n,h in sorted(d.items())))
P('args').write_text('batch1030/single.sql@'+sha(sql)+' identity1006/declared.sql@'+sha(sources['identity1006/declared.sql']))
print(sha(sql),len(sql),len(d))
