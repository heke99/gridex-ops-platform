"""Small, disposable local PostgreSQL test. Source schema from stdin, no network."""
from pathlib import Path
import os, subprocess as sp, socket, hashlib, re, sys, tempfile, fcntl, time
pg=Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
def digest(b):return hashlib.sha256(b).hexdigest()
here=Path(__file__).resolve().parent
assert __debug__ and here==Path.cwd() and os.getuid()!=0
for family in (socket.AF_INET,socket.AF_INET6):
 try: socket.socket(family)
 except PermissionError: pass
 else: raise RuntimeError('IP sockets must be disabled')
raw=sys.stdin.buffer.read()
assert digest(raw)=='483deb67a66844685d03335a2b7177dbf2fbeacf264a4d220c087283558ffd4c'
schema=raw.decode()
assert digest(Path('../z03916/files.sha256').read_bytes())=='9dd1f066ade241937075266ed591331da4cb6a753f78f8bfa6ad07818a04537f'
assert '159 expected denials.' in Path('../z03916/final.log').read_text()
migration=Path('../join904/sql/20270120679286_signed_contract_source_check.sql').read_bytes()
assert digest(migration)=='579eef51f970ab2115c5ba8e36fbdcf7271bc5964e1e513fc0229acd1f3f98a4'
check=migration.decode().split('CREATE FUNCTION gridex_contract_source_intake.check_v1',1)[1].split('END $$;',1)[0]
check='CREATE FUNCTION gridex_contract_source_intake.check_v1'+check+'END $$;'
assert "ct.signed_version IS DISTINCT FROM ct.contract_version" in check and check.split('AS $$',1)[1].split('$$;',1)[0] == schema.split('CREATE FUNCTION gridex_contract_source_intake.check_v1(',1)[1].split('AS $$',1)[1].split('$$;',1)[0]
def extract(name):
 start=schema.index("CREATE FUNCTION public."+name+"(")
 symbol=re.search(r' AS (\$[a-zA-Z0-9_]*\$)',schema[start:start+2000])[1]
 end=schema.index(symbol+";",schema.index(symbol,start)+len(symbol))+len(symbol)+1
 return schema[start:end]
name='gridex_finalize_signature_before_new_business_v1'
entry=extract('gridex_finalize_customer_contract_signature_v2')
writer=extract(name)
assert name+'(' in entry
assert 'signed_version=contract_version,' in extract('gridex_finalize_website_before_new_business_v1')
types="uuid|jsonb|text|timestamp with time zone|timestamp without time zone|date|boolean|bigint|integer|numeric"
tables="""companies customers customer_contracts customer_contract_signature_requests contract_price_snapshots
 contract_publication_versions contract_publications tenant_contract_assignments contract_product_versions
 price_plan_versions legal_bundle_versions legal_bundle_version_documents customer_legal_acceptances
 customer_contract_acceptances customer_contract_evidence powers_of_attorney customer_operation_jobs customer_cases""".split()
setup=[]
for tab in tables:
 decl=schema.split('CREATE TABLE public.'+tab+' (',1)[1].split('\n);',1)[0]
 fields=re.findall(r'^    ([a-z0-9_]+) ('+types+r')(\[\])?(?=[\s,(]|$)',decl,re.M)
 assert fields and len(fields)==len(set(f[0] for f in fields))
 setup.append('create table public.'+tab+' ('+','.join(f+' '+t+a for f,t,a in fields)+');')
setup.append(re.sub('@([0-9]+)',lambda m:"'00000000-0000-4000-8000-"+m[1].zfill(12)+"'",Path('synthetic.sql').read_text()))
setup.extend([writer,entry,check,"revoke all on function public."+name+"(text,text,text,text,boolean,text[],text) from public;"])
patch=Path('version.sql').read_text()
sign="select public.gridex_finalize_customer_contract_signature_v2(repeat('a',64))->>'already_signed';"
evidence="""select encode(sha256(convert_to(jsonb_build_array(
(select to_jsonb(c) from customer_contracts c),(select to_jsonb(r) from customer_contract_signature_requests r),
(select to_jsonb(e) from customer_contract_evidence e),(select to_jsonb(l) from customer_legal_acceptances l),
(select to_jsonb(a) from customer_contract_acceptances a))::text,'UTF8')),'hex');"""
result="""select signed_version,terms_signed_version,gridex_contract_source_intake.check_v1(c,'{}'),
signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex'),
signature_snapshot#>>'{payment_obligation,accepted}' from customer_contracts c;"""
os.umask(0o077)
with open('/tmp/gridex-heavy820.lock','a') as lock:
 fcntl.flock(lock,fcntl.LOCK_EX)
 with tempfile.TemporaryDirectory(prefix='terms918-',dir='/dev/shm') as tmp:
  env=dict(HOME=tmp,TMPDIR=tmp,PATH='/usr/bin:/bin',LANG='C.UTF-8',TZ='UTC',PGCONNECT_TIMEOUT='2')
  def run(*cmd):sp.run(cmd,check=True,env=env,cwd=tmp,stdout=sp.DEVNULL,timeout=12)
  def sql(stmt,expect_error=None):
   cmd=[pg/'psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55918','-U','fixture','-d','postgres']
   data=sp.run(cmd,env=env,cwd=tmp,input=stmt,text=True,capture_output=True,timeout=8)
   if expect_error:
    assert data.returncode and expect_error in data.stderr,data.stderr[:550]
   elif data.returncode:raise ValueError(data.stderr[:850])
   return data.stdout.strip()
  run(pg/'initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','fixture')
  try:
   run(pg/'pg_ctl','-D','data','-l','server.log','-w','-o',"-h '' -p 55918 -k "+tmp+" -F -c shared_buffers=8MB -c max_connections=8 -c log_min_error_statement=panic",'start')
   print('Synthetic PG',sql("show server_version;"),'AF_UNIX only. SHA-256',digest(patch.encode()))
   sql('\n'.join(setup))
   assert sql('begin;'+sign+result+'rollback;')=='false\nV-2026|V-2026|signature|t|true'
   print('PASS unchanged online v2 and 79208 reject mismatch before fix')
   def combined():
    return sql("begin;"+sign+evidence+patch.replace('BEGIN;','',1).replace('COMMIT;','reset search_path;')+sign+evidence+result+'rollback;').splitlines()
   before=combined()
   assert before[0]=='false' and re.fullmatch('[a-f0-9]{64}',before[1]) and before[2]=='true' and before[1]==before[3] and before[4]=='V-2026|V-2026|signature|t|true',before
   print('PASS prior signed row, request, evidence and acceptances byte-identical across change and replay')
   assert sql('select status,signed_at is null from customer_contracts;')=='pending_signature|t'
   pending=sql(evidence)
   sql(patch)
   assert sql(evidence)==pending
   sql(patch,'online_signed_version_source_changed')
   assert sql('select status,signed_at is null from customer_contracts;')=='pending_signature|t'
   assert sql(evidence)==pending
   print('PASS pending row remains pending and unexpected source rejected')
   for term,expected in [("'V-2026'",'V-2026'),("'AVTAL.2027'",'AVTAL.2027'),("null",'v1')]:
    got=sql("begin;update customer_contracts set terms_version="+term+";"+sign+evidence+result+sign+evidence+"rollback;").splitlines()
    assert got[0]=='false' and got[2]=='AVTAL.2027|'+expected+'|poa|t|true' and got[3]=='true' and got[1]==got[4],got
   print('PASS distinct, equal and null terms. Existing 79208 check reaches poa hold, digest verified and replay unchanged')
   assert sql("begin;update customer_contracts set energy_direction='production';"+sign+result+"rollback;")=='false\nV-2026|V-2026|signature|t|true'
   sql("begin;update customer_contract_signature_requests set metadata='{}';"+sign,'payment_obligation_required')
   sql("begin;update contract_product_versions set power_of_attorney_required=true;"+sign,'poa_explicit_consent_required')
   sql("begin;update customer_contract_signature_requests set revoked_at=now();"+sign,'signature_link_revoked')
   sql("begin;update contract_publication_versions set locked_at=null;"+sign,'signature_exact_locked_chain_invalid')
   assert sql("begin;"+sign+"delete from customer_contract_evidence;"+result+"rollback;")=='false\nAVTAL.2027|V-2026|signature|t|true'
   assert sql(evidence)==pending
   print('PASS production direction unchanged, missing payment acknowledgement, mandatory POA, revoked link, unlocked publication, missing evidence held')
  finally:
   if (Path(tmp)/'data/postmaster.pid').exists():run(pg/'pg_ctl','-D','data','-m','fast','-w','stop')
print('PASS temporary test database disposed. No sender, no Ediel payload.')
