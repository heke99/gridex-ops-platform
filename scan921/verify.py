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
name='gridex_finalize_admin_imported_signed_agreement_v1'
entry=extract('gridex_insert_jsonb_row')
writer=extract(name)
assert "    contract_version text DEFAULT 'v1'::text NOT NULL," in schema
trigger=next(l for l in schema.splitlines() if l.startswith('CREATE TRIGGER zz_customer_authorization_documents_finalize_signed_agreement_v '))
rights=[l for l in schema.splitlines() if l.startswith(('REVOKE ALL ON FUNCTION public.'+name+'()', 'GRANT ALL ON FUNCTION public.'+name+'()'))]
assert len(rights)==2 and 'TO service_role;' in rights[1]
types="uuid|jsonb|text|timestamp with time zone|timestamp without time zone|date|boolean|bigint|integer|numeric"
tables="""companies customers customer_contracts customer_contract_signature_requests contract_price_snapshots
 contract_publication_versions contract_publications tenant_contract_assignments contract_product_versions
 price_plan_versions legal_bundle_versions legal_bundle_version_documents customer_legal_acceptances
 customer_contract_acceptances customer_contract_evidence powers_of_attorney customer_operation_jobs customer_cases customer_authorization_documents customer_contract_documents""".split()
setup=[]
for tab in tables:
 decl=schema.split('CREATE TABLE public.'+tab+' (',1)[1].split('\n);',1)[0]
 fields=re.findall(r'^    ([a-z0-9_]+) ('+types+r')(\[\])?(?=[\s,(]|$)',decl,re.M)
 assert fields and len(fields)==len(set(f[0] for f in fields))
 setup.append('create table public.'+tab+' ('+','.join(f+' '+t+a for f,t,a in fields)+');')
setup.append(entry)
setup.append(re.sub('@([0-9]+)',lambda m:"'00000000-0000-4000-8000-"+m[1].zfill(12)+"'",Path('synthetic.sql').read_text()))
setup.extend([writer,*rights,check,trigger])
patch=Path('version.sql').read_text()
sign='update public.customer_authorization_documents set metadata=metadata;'
evidence='''select encode(sha256(convert_to(jsonb_build_array(
(select to_jsonb(c) from customer_contracts c),(select to_jsonb(r) from customer_contract_signature_requests r),
(select to_jsonb(e) from customer_contract_evidence e),(select to_jsonb(l) from customer_legal_acceptances l),
(select to_jsonb(d) from customer_contract_documents d),(select to_jsonb(p) from contract_price_snapshots p),
(select to_jsonb(a) from customer_contract_acceptances a))::text,'UTF8')),'hex');'''
result='''select signed_version,terms_signed_version,gridex_contract_source_intake.check_v1(c,'{}'),
signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex'),
signature_snapshot->>'schema'='gridex_imported_signed_contract_v1',
document_sha256=repeat('b',64) and signature_snapshot->>'signed_document_sha256'=document_sha256,
(signature_snapshot->>'declared_signed_date')::date=(now() at time zone 'Europe/Stockholm')::date-2,
(select revoked_at is not null from customer_contract_signature_requests),
(select acceptance_sha256=encode(sha256(convert_to(acceptance_snapshot::text,'UTF8')),'hex') from customer_contract_acceptances),
(select evidence_sha256=c.signature_snapshot_sha256 and evidence_snapshot=c.signature_snapshot from customer_contract_evidence)
from customer_contracts c;'''
os.umask(0o077)
with open('/tmp/gridex-heavy820.lock','a') as lock:
 fcntl.flock(lock,fcntl.LOCK_EX)
 with tempfile.TemporaryDirectory(prefix='scan921-',dir='/dev/shm') as tmp:
  env=dict(HOME=tmp,TMPDIR=tmp,PATH='/usr/bin:/bin',LANG='C.UTF-8',TZ='UTC',PGCONNECT_TIMEOUT='2')
  def run(*cmd):sp.run(cmd,check=True,env=env,cwd=tmp,stdout=sp.DEVNULL,timeout=12)
  def sql(stmt,expect_error=None):
   cmd=[pg/'psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55921','-U','fixture','-d','postgres']
   data=sp.run(cmd,env=env,cwd=tmp,input=stmt,text=True,capture_output=True,timeout=8)
   if expect_error:
    assert data.returncode and expect_error in data.stderr,data.stderr[:550]
   elif data.returncode:raise ValueError(data.stderr[:850])
   return data.stdout.strip()
  run(pg/'initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','fixture')
  try:
   run(pg/'pg_ctl','-D','data','-l','server.log','-w','-o',"-h '' -p 55921 -k "+tmp+" -F -c shared_buffers=8MB -c max_connections=8 -c log_min_error_statement=panic",'start')
   print('Synthetic PG',sql("show server_version;"),'AF_UNIX only. SHA-256',digest(patch.encode()))
   sql('\n'.join(setup))
   assert sql('select status,contract_version,terms_version from customer_contracts;')=='pending_signature|v1|V-2026'
   prior='V-2026|V-2026|signature|t|t|t|t|t|t|t'
   assert sql('begin;'+sign+result+'rollback;')==prior
   print('PASS 79208 rejects old version mismatch using original PDF import trigger and default contract version')
   same=evidence.replace('select to_jsonb(c)',"select to_jsonb(c)-'signed_version'")
   compare=sql('begin;savepoint prior;'+sign+same+result+'rollback to prior;'+
        patch.replace('BEGIN;','',1).replace('COMMIT;','reset search_path;')+sign+same+result+'rollback;').splitlines()
   assert compare[0]==compare[2] and compare[1]==prior and compare[3]=='v1|V-2026|poa|t|t|t|t|t|t|t',compare
   print('PASS same clock, same synthetic ID and inputs. Only signed_version differs across seven records including terms, document and signatures.')
   before=sql("begin;"+sign+evidence+patch.replace('BEGIN;','',1).replace('COMMIT;','reset search_path;')+sign+evidence+result+'rollback;').splitlines()
   assert re.fullmatch('[a-f0-9]{64}',before[0]) and before[0]==before[1] and before[2]==prior,before
   print('PASS previously signed contract, evidence, document, receipt, legal acceptance, outstanding link unchanged after migration and replay')
   row='select status,signed_at is null,(select count(*) from customer_contract_evidence) from customer_contracts;'
   assert sql(row)=='pending_signature|t|0'
   sql(patch)
   sql(patch,'import_signed_version_source_changed')
   assert sql(row)=='pending_signature|t|0'
   print('PASS no application data writes at install and unexpected source rejected')
   for version,term,shown in [('v1',"'V-2026'",'V-2026'),('v1',"'v1'",'v1'),('AVTAL.2027','null','v1'),('AVTAL.2027',"'V-2026'",'V-2026')]:
    got=sql("begin;update customer_contracts set contract_version='"+version+"',terms_version="+term+";"+sign+evidence+result+sign+evidence+"rollback;").splitlines()
    assert re.fullmatch('[a-f0-9]{64}',got[0]) and got[1]==version+'|'+shown+'|poa|t|t|t|t|t|t|t' and got[0]==got[2],got
   print('PASS same, separate or null terms and custom agreement version, link revoked, replay byte-identical. Existing gate stops for absent power of attorney.')
   assert sql("begin;update customer_contracts set energy_direction='production';"+sign+result+"rollback;")==prior
   assert sql("begin;set local fixture.wait='yes';"+sign+row+"rollback;")=='pending_signature|t|0'
   assert sql("begin;update customer_authorization_documents set status='inactive';"+row+"rollback;")=='pending_signature|t|0'
   assert sql("begin;"+sign+"delete from customer_contract_evidence;"+result+"rollback;")=='v1|V-2026|signature|t|t|t|t|t|t|'
   print('PASS production direction unchanged, wait stays pending, inactive document ignored, missing evidence still blocked')
   for change,msg in [
    ('created_by=null','actor_required'),('created_by=gen_random_uuid()','fixture_permission_missing'),
    ('company_id=gen_random_uuid()','contract_not_found_for_tenant'),('customer_id=gen_random_uuid()','contract_not_found_for_tenant'),
    ("mime_type='text/plain',file_path='fixture.txt'","pdf_required"),("storage_bucket=''",'document_evidence_incomplete'),
    ("file_checksum='1234'",'document_evidence_incomplete'),
    ("metadata=metadata||jsonb_build_object('declaredSignedDate','2099-12-31')","declared_signed_date_out_of_range")]:
    sql("begin;update customer_authorization_documents set "+change+";"+sign,msg if msg.startswith('fixture_') else 'admin_signed_contract_import_'+msg)
   for change,msg in [
    ("update contract_publication_versions set locked_at=null;","versions_not_locked"),
    ("update customer_contracts set legal_snapshot='{}';","exact_contract_chain_missing"),
    ("update contract_price_snapshots set snapshot_hash=repeat('c',64);","existing_receipt_requires_reconciliation"),
    (sign+"update customer_authorization_documents set file_checksum=repeat('c',64);","contract_already_finalized")]:
    sql('begin;'+change+sign,'admin_signed_contract_import_'+msg)
   assert sql(row)=='pending_signature|t|0'
   print('PASS 12 expected rejections across caller, company, customer, file, date, locked binding, price hash and changed signed document. No committed decisions.')
  finally:
   if (Path(tmp)/'data/postmaster.pid').exists():run(pg/'pg_ctl','-D','data','-m','fast','-w','stop')
print('PASS temporary test database disposed. No sender, no Ediel payload.')
