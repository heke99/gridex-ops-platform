"""Generate private offline model only, installed after the frozen owner1001 fixture."""
from pathlib import Path
import hashlib,re
def pin(p,expected):
 b=Path(p).read_bytes()
 if hashlib.sha256(b).hexdigest()!=expected:raise RuntimeError('source changed')
 return b.decode()
schema=pin('/tmp/gridex-maintenance870/supabase/schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
xs=pin('../owner1001/forward.sql','be087642d8757e3fbf0771682af2bc7e2205913b9255a940b5a7fc43d38ef93f')
g='gridex_registry_import.'
def extract(src,name):
 key='CREATE FUNCTION '+name+'('
 assert src.count(key)==1
 start=src.index(key);tag=re.search(r' AS (\$\w*\$)',src[start:start+1600])[1]
 return src[start:src.index(tag+';',start)+len(tag)+1]
def swap(src,old,new):
 if src.count(old)!=1:raise RuntimeError('anchor changed '+old[:45])
 return src.replace(old,new)
defs=[]
def helper(name,args,edges=(),fast=False):
 old=extract(schema,name)
 newname=g+'batch_'+name.split('.')[-1]
 new=swap(old,'CREATE FUNCTION '+name+'(','CREATE FUNCTION '+newname+'(')
 new=swap(new,') RETURNS jsonb',', p_scope jsonb) RETURNS jsonb')
 new=new.replace('p_route_id uuid DEFAULT NULL::uuid','p_route_id uuid')
 new=swap(new,'LANGUAGE plpgsql SECURITY DEFINER','LANGUAGE plpgsql SECURITY INVOKER')
 for dep,arg in edges:
  new=swap(new,dep+'('+arg+')',g+'batch_'+dep.split('.')[-1]+'('+arg+',p_scope)')
 if fast:
  for alias,tbl in [('n','normalized_batches'),('b','batches')]:
   new=swap(new,alias+' '+g+tbl+'%rowtype;',alias+' record;')
   new=swap(new,'SELECT * INTO '+alias+' FROM '+g+tbl+' WHERE',
    'SELECT *,tableoid::text AS proof_table,ctid::text AS proof_tid,xmin::text AS proof_xid INTO '+alias+' FROM '+g+tbl+' WHERE')
  left=new.index(" OR b.source_sha256 IS DISTINCT FROM encode(sha256(b.source_bytes)")
  right=new.index('<>1',new.index('FROM jsonb_array_elements(n.records)',left))+3
  segment=new[left:right]
  compact=lambda text:''.join(text.split())
  gate=Path('gate.inc').read_text().rstrip()
  assert compact(segment)==compact(' OR '+gate.split('ELSE')[1].split('END)')[0])
  new=swap(new,segment,'\n'+gate)
 for key in ('FOR SHARE','FOR UPDATE','RAISE EXCEPTION','clock_timestamp()','sha256(','LOCK TABLE','PERFORM '):
  assert old.count(key)==new.count(key),(key,name)
 sig=newname+'('+args+',jsonb)'
 defs.append(new+'\nREVOKE ALL ON FUNCTION '+sig+' FROM PUBLIC,anon,authenticated,service_role;')
 return sig
sigs=[helper(g+'current_el_actor_source_v1','uuid',fast=True),
      helper(g+'route_source_v1','uuid',fast=True),
      helper(g+'require_el_route_v1','uuid',[(g+'route_source_v1','rid')]),
      helper('public.ediel_verify_registry_el_actor_v1','uuid,uuid,uuid',[(g+'route_source_v1','r.id')]),
      helper('public.ediel_verify_registry_grid_owner_v1','uuid,uuid',[
         (g+'current_el_actor_source_v1','a.id'),(g+'require_el_route_v1','r.id'),
         ('public.ediel_verify_registry_el_actor_v1','p_actor_user_id,a.id,id')])]
name=g+'reviewed_owners_with_history_v1'
orig=extract(xs,name)
changed=swap(orig,'CREATE FUNCTION','CREATE OR REPLACE FUNCTION')
changed=swap(changed,' declarations jsonb;', ' declarations jsonb; local_stamp jsonb; local_buckets jsonb;')
anchor=' declarations:=gridex_registry_import.owner_xml_declarations_v1(b.source_bytes);'
changed=swap(changed,anchor,anchor+'\n'+Path('pin.inc').read_text())
changed=swap(changed,'public.ediel_verify_registry_grid_owner_v1(p_actor_user_id,candidate.actor)',g+"""batch_ediel_verify_registry_grid_owner_v1(p_actor_user_id,candidate.actor,
         jsonb_build_object('stamp',local_stamp,'party',candidate.legal,'items',local_buckets->(candidate.legal)))""")
assert changed.index("b.source_sha256 IS DISTINCT FROM encode(sha256(b.source_bytes)")<changed.index('INTO STRICT local_stamp')
assert changed.index("b.normalized_sha256 IS DISTINCT FROM encode(sha256(convert_to(records::text,'UTF8'))")<changed.index('INTO STRICT local_stamp')
header="""-- OFFLINE model after owner1001 only. Not a migration.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
     WHERE oid='gridex_registry_import.reviewed_owners_with_history_v1(uuid,uuid,boolean,text)'::regprocedure)
      IS DISTINCT FROM 'HASH' THEN RAISE EXCEPTION 'batch_basis_changed'; END IF;
END $guard$;
"""
t=re.search(r' AS (\$\w*\$)',orig)[1]
h=hashlib.sha256(orig.split(t)[1].encode()).hexdigest()
header=header.replace('HASH',h)
guards="""DO $acl$
DECLARE x text;
BEGIN
 FOREACH x IN ARRAY ARRAY[%s] LOOP
  IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=x::regprocedure AND a.grantee<>p.proowner)
   OR (SELECT prosecdef FROM pg_proc WHERE oid=x::regprocedure) IS NOT FALSE
  THEN RAISE EXCEPTION 'private_scope_required'; END IF;
 END LOOP;
END $acl$;
COMMIT;
"""%(','.join("'"+k+"'" for k in sigs+[name+'(uuid,uuid,boolean,text)']))
Path('owner1001.sql').write_text(header+'\n'.join(defs)+'\n'+changed+'\n'+guards)
print('private helpers',len(sigs),'outer prosrc',h)
