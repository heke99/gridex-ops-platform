"""Static source/column/contract checks only. No PostgreSQL execution."""
from pathlib import Path
import re,hashlib
def read(name,sha):
 b=Path(name).read_bytes()
 assert hashlib.sha256(b).hexdigest()==sha,name
 return b.decode()
schema=read('../capture839/verified-schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
gate=read('../gap1161/v2/body.sql','733a680591a9b48f76819d79b3cb9d117d143795088d7eb0717506662d73264f')
att=read('../choice1160/v3/productionAttestation.ts','b119d29b6f980fab0bac0c1b74d94bb8f95f6533013eca9b39ec1e818e7e931c')
sql=read('projection.sql','c749d3d3579c6601236b0993e18d4eb0bb0760b6b0852fdc8c4d56d7b5848956')
src=sql.split('AS $expected$')[1].split('$expected$;')[0]
src=re.sub(r'--.*','',src)
assert not re.search(r'\b(UPDATE|DELETE|INSERT|MERGE|TRUNCATE|SET|ALTER|GRANT|EXECUTE|DROP|CALL|LOCK|CREATE)\b',src,re.I)
assert src.count('(')==src.count(')') and ';' not in src
assert 'pg_temp.joint_expected(p_company_id uuid,p_actor_user_id uuid,p_capability_fingerprint text)' in sql
assert 'SECURITY INVOKER SET search_path=pg_catalog' in sql
print('PASS SQL-only SELECT structure, private interface')
def columns(tbl):
 s=schema.split('CREATE TABLE '+tbl+' (',1)[1].split('\n);',1)[0]
 return set(re.findall(r'^    ([a-z0-9_]+)\s',s,re.M))
for alias,tbl,section in [
 ('a','gridex_ediel_readiness.production_attestations',src.split('), profiles AS')[0]),
 ('p','public.ediel_route_profiles',src.split('), profiles AS')[1].split('), validated AS')[0]),
 ('reg','public.platform_actor_routes',src),
 ('st','public.ediel_actor_settings',src),
 ('m','public.ediel_mailboxes',src),
 ('c','public.ediel_certificates',src),
]:
 cols=set(re.findall(r'\b'+alias+r'\.([a-z0-9_]+)',section))
 assert len(cols) and not cols-columns(tbl),(tbl,cols-columns(tbl))
 print('PASS frozen schema field names',tbl,len(cols))
calls=set(re.findall(r'\b((?:public|gridex_[a-z_]+)\.[a-z_0-9]+)\(',src))
for fun in calls:
 assert 'CREATE FUNCTION '+fun+'(' in schema,fun
print('PASS frozen function names',len(calls))
targets=schema.split('CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_targets_v1(',1)[1].split('END $_$;',1)[0]
requested=set(re.findall(r"\bt->>?'([a-zA-Z]+)'",src))
assert requested
for k in requested:assert "'"+k+"'" in targets,k
assert 'chosen.routes.find(r => r.preparedForApproval && r.receiverEdielId)' in att and 'ORDER BY r.ord LIMIT 1' in src
assert 'ORDER BY approval_route.prepared DESC NULLS LAST,r.route_name,r.id' in gate
print('PASS target keys',len(requested),'and ordered first prepared profile')
assert 'messageCode = row.message_code ?? messageCode' in att and "coalesce(p.message_code,s.capability#>>'{codes,0}')" in src
assert "AND cap.value->'approvedAt'=to_jsonb(a.attested_at)" in src
for k in ('actorRole','messageFamily','routeProfileId','messageCode','routeVersion','evidenceReference','approvedAt','receiverSubAddress','senderSubAddress','edielId','productionMailboxId'):
 assert "'"+k+"'" in src.split('THEN jsonb_object_agg(role_key')[1],k
print('PASS eleven output keys, server order and typed timestamp preservation')
