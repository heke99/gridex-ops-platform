import os,sys,hashlib,subprocess as sp, socket,fcntl,tempfile,json,time,re,shutil
from pathlib import Path
assert os.getuid()!=0 and __debug__
os.umask(0o077)
area=Path(__file__).parent.resolve()
here=area.parent/'registry982'
assert here==Path('/workspace/gridex-kontroll/las337/registry982')
for fam in [socket.AF_INET,socket.AF_INET6]:
 try:socket.socket(fam)
 except PermissionError:pass
 else:raise SystemExit('external IP not disabled')
pg=Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
repo=Path('/tmp/gridex-maintenance870')
sha=lambda data:hashlib.sha256(data).hexdigest()
raw=(here.parent/'xml762/companies_2.xml').read_bytes()
assert sha(raw)=='ce07a2c09f5ad8aa5cc6d73a499cb59d03f376e2536b19b4b4eeaadb80592016'
assert sha((repo/'supabase/schema.sql').read_bytes())=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
import uuid, xml.etree.ElementTree as ET
def seed():
 approws=json.loads((here.parent/'xml708/app709.json').read_text())
 ownerrows=json.loads((here.parent/'xml708/g709.json').read_text())
 assert len(approws)==649 and len(ownerrows)==218 and all(r['company_id'] is None for r in ownerrows)
 xml=ET.fromstring(raw)
 mailmap={sha((e.text or '').strip().lower().encode()):e.text for e in xml.findall('.//CommunicationAddress')}
 def mail(h):
  if not h or h==sha(b''): return None
  return mailmap.get(h,'old-'+h[:20]+'@example.invalid')
 def val(x):
  if x==None:return 'null'
  return literal(str(x))
 cmds=[]
 def add(t,cols,data):
  assert len(cols.split(','))==len(data)
  cmds.append('insert into public.'+t+'('+cols+') values ('+','.join(map(val,data))+');')
 known={}
 idby={}
 active=auto=0
 for a in approws:
  aid=known.get(a['t'])
  if not aid:
   aid=str(uuid.uuid4());known[a['t']]=aid
   add('platform_market_actors','id,match_status,name,country_code,org_number,metadata',[aid,'verified' if 'grid_owner' in a['r'].split(',') else 'needs_review',a['name'],a['c'],a['o'],json.dumps({'market':a['m']})])
   for role in a['r'].split(','):
    legacy=role in ('other','grid_owner')
    source='xml_import' if legacy else 'actor_registry_ui'
    md={'source':source} if role=='other' else {'importRunId':str(uuid.uuid4())}
    if role in ('ESP','ASP'):
     add('platform_actor_import_runs','id,import_type,source,status,safe,started_at',[md['importRunId'],'companies_xml','previous.invalid','running',True,'2026-10-01T10:00:00Z'])
    add('platform_actor_roles','actor_id,actor_role,role_source,metadata,created_at,updated_at',[aid,role,source,json.dumps(md),'2026-10-02T10:00:00Z','2026-10-02T10:00:00Z'])
   for k,v in (('EIC','e'),('SvKId','sv')):
    if a[v]:add('platform_actor_identifiers','actor_id,identifier_type,identifier_value,is_verified',[aid,k,a[v],True])
   for p in (a.get('p') or []):
    p[5]=mail(p[5])
    act='grid_owner' in a['r'].split(',') and p[0] in ('PRODAT','UTILTS') and (a['i'],p[0]) not in [('10000','PRODAT'),('16405','UTILTS')]
    allow=act and not(p[0]=='PRODAT' and a['i'] in ('50500','91999','50600'))
    active+=act;auto+=allow
    add('platform_actor_routes','actor_id,message_family,environment,application_reference,subaddress,communication_type,communication_address,party_id,interchange_party_id,party_id_qualifier,party_id_responsible,interchange_id_qualifier,edi_charset,edi_syntax,is_verified,auto_send_allowed,status',[aid]+p+[act,allow,'active' if act else 'needs_review'])
  idby[a['i']]=aid
  add('platform_actor_identifiers','actor_id,identifier_type,identifier_value,is_verified',[aid,'EdielId',a['i'],True])
 for n,a in enumerate(ownerrows):
  g=a['ediel_id']
  review=g in ('10000','16405','44300','44600','52300')
  other=g in ('40480','50500','50600','60700','91999')
  valid=a['verified_for_customer_flow']
  link=idby.get(g) if review or other or valid else None
  state='verified' if valid else ('excluded_from_electricity_scope' if other else 'under_review')
  add('grid_owners','platform_market_actor_id,manual_review_required,actor_registry_status,owner_code,name,ediel_id,org_number,communication_email,default_prodat_subaddress,default_utilts_subaddress,is_active,verified_for_customer_flow',[link,review,state,'fixture'+str(n),a['name'],a['ediel_id'],a['org_number'],mail(a['mail']),a['default_prodat_subaddress'],a['default_utilts_subaddress'],a['is_active'],a['verified_for_customer_flow']])
 log('seed-model',len(known),active,auto)
 assert (len(known),active,auto)==(644,349,346)
 return 'BEGIN;\n'+'\n'.join(cmds)+'\nCOMMIT;ANALYZE;'

lock=open('/tmp/gridex-heavy820.lock','a');fcntl.flock(lock,fcntl.LOCK_EX)
stat=dict(z.split() for z in Path('/sys/fs/cgroup/memory.stat').read_text().splitlines())
assert int(Path('/sys/fs/cgroup/memory.max').read_text())-sum(int(stat[k]) for k in ['anon','kernel','shmem'])>1750*1024**2
assert shutil.disk_usage('/dev/shm').free>500*1024**2
assert not any(k.startswith('PG') for k in os.environ)
def log(*a):print(*a,flush=True)
def js(name,inp=''):
 t=sp.run(['node',here/name],cwd=repo,input=inp.encode(),capture_output=True,timeout=60)
 if t.returncode:log(name,'kind',re.findall(rb'XTEST: ([a-z0-9._]+)',t.stderr)[:4]);log(name,'error',re.findall(rb"(?:Error: |code: ')([a-zA-Z0-9_]{2,75})",t.stderr)[:2]);raise SystemExit(2)
 return t.stdout.decode()
def literal(x):return "'"+x.replace("'","''")+"'"
with tempfile.TemporaryDirectory(prefix='g982-',dir='/dev/shm') as tmp:
 def ctl(*a):sp.run([pg/a[0],*a[1:]],cwd=tmp,check=True,stdout=sp.DEVNULL,timeout=20)
 ctl('initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','postgres')
 def query(label,sql,mode='postgres'):
  started=time.monotonic()
  cmd=[pg/'psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55882','-U','postgres','-d',mode]
  work=sp.run(cmd,cwd=tmp,capture_output=True,input=('SET client_min_messages=error;SET statement_timeout=\'240s\';\n'+sql).encode(),timeout=300)
  log(label,round(time.monotonic()-started,3),'seconds')
  if work.returncode:
   err=work.stderr.decode(errors='replace')
   first=next((x for x in err.splitlines() if 'ERROR:' in x),'')
   safe=re.findall(r'(?i)\b(?:ediel_|gridex_|registry_|auth\.|public\.)[a-z0-9_]+',first)
   log('diagnosis',re.findall(r'(?i)column reference "[a-z_]+" is ambiguous|column [a-z_."]+ does not exist|syntax error at or near "[a-z_.]+"|operator does not exist: [a-z ]+|record "[a-z_]+" has no field "[a-z_]+"|unrecognized exception condition|could not identify an equality operator|query returned no rows|structure of query does not match function result type|permission denied for [a-z_ ]+',first))
   log('failed',label,safe[:4],re.findall(r'function ([a-z0-9_.]+)\([^\n]*?\) line ([0-9]+)',err)[:8])
   if label in ['schema','seed','model','install','matrix','baseline','fast','readiness']:log(re.sub(r'[^A-Za-z_ ]','',first.split(':  ')[-1].split('(')[0])[:90])
   raise SystemExit(1)
  return work.stdout.decode().strip()
 try:
  ctl('pg_ctl','-D','data','-l','server.log','-w','-o',"-h '' -p 55882 -k "+tmp+" -F -c shared_buffers=16MB -c max_connections=6 -c log_min_error_statement=panic -c log_min_messages=panic -c jit=off",'start')
  assert query('local',"SELECT current_setting('server_version_num')::int/10000=17 AND current_setting('listen_addresses')='' AND inet_server_addr() IS NULL AND current_setting('data_directory')="+literal(tmp+'/data')+";")=='t'
  query('schema',js('load.cjs'))
  uid=query('seed',"""WITH u AS (insert into auth.users(id) values(gen_random_uuid()) returning id),
   p AS (insert into public.user_profiles(id) select id from u returning id)
   insert into public.admin_users(user_id,role) select id,'super_admin' from p returning user_id;""")
  assert re.fullmatch('[0-9a-f-]{36}',uid)
  actor=literal(uid)
  app='SET ROLE service_role;'
  baseline=(area.parent/'baseline1000/patch.sql').read_bytes()
  assert sha(baseline)=='20b98f513f21f3cef6d9b85eb6c45b3cd7cf52562a001bc7bb13e5f5f864333b'
  query('baseline',baseline.decode())
  assert sha((area/'forward.sql').read_bytes())=='2b4af270d6350bbae2604cebb87794ad611642c1f77000d38f504656d2664bb7'
  query('install',(area/'forward.sql').read_text())
  cases=(area.parent/'roles990/cases.json').read_bytes()
  assert sha(cases)=='d7f4aa711720446fa7a033652eba21b51cd32d061c3de0a488cc99944fe1f253'
  matrix="""WITH cases AS (SELECT x FROM jsonb_array_elements("""+literal(cases.decode())+"""::jsonb) x),
   results AS (SELECT x,gridex_registry_import.historical_owner_roles_v1((x->'record')||jsonb_build_object('raw',x->'raw'),x->'roles',x#>'{raw,originalRoles}',(x->>'claims')::int) ok FROM cases)
   SELECT count(*),count(*) filter(where ok),array_agg(x->>'name') filter(where (x->>'expected')::boolean IS DISTINCT FROM ok) FROM results;"""
  result=query('matrix',matrix);log('matrix',result);assert result=='195|10|'
  acl=query('permissions',"""select count(*) from pg_proc p, pg_roles r where p.pronamespace='gridex_registry_import'::regnamespace and p.proname in ('historical_owner_roles_v1','owner_xml_declarations_v1','historical_identity_v1','reviewed_owners_with_history_v1','verify_owner_outcomes_v1') and r.rolname in ('service_role','authenticated','anon') and not has_function_privilege(r.oid,p.oid,'execute');""")
  assert acl=='15'
  for file,expected in [('load','52b7e3f240026fbce33e782bed13151f350d8d415d8408573ed083241fa4271a'),('aliases','f4cf1ab29376f76362ad26c19640c5b81468a78259e5df8dc1f49d951d783aa7')]:
   f=(area.parent/'identity1006'/(file+'.sql')).read_bytes()
   assert sha(f)==expected
   log(file,query('identity-tests',f.decode()))
  query('model',seed())
  image="select md5(coalesce(string_agg(h,',' order by h),'')) from ("+' union all '.join("select md5(to_jsonb(t)::text) h from "+t+" t" for t in ['public.platform_market_actors','public.platform_actor_identifiers','public.platform_actor_roles','public.platform_actor_routes','public.grid_owners','public.audit_logs'])+") q;"
  before=query('fixture hash',image)
  snap=query('snapshot',app+'select public.ediel_registry_review_snapshot_v1('+actor+');')
  record=json.loads(js('app.cjs',snap))
  plan=literal(json.dumps(record['plan'],separators=(',',':'),ensure_ascii=False))
  rows=record['records']
  log('actors',len(rows),'owners',sum('grid_owner' in a['roles'] for a in rows),'routes',sum(len(a['routes']) for a in rows))
  records=literal(json.dumps(rows,separators=(',',':'),ensure_ascii=False))
  import base64
  params=','.join([actor,literal(base64.b64encode(raw).decode()),literal(sha(raw)),literal(json.loads(snap)['snapshotHash']),plan])
  source=json.loads(query('original',app+'select public.ediel_archive_registry_preview_v1('+params+');'))
  assert source['sourceSha256']==sha(raw)
  log('date',source['generatedAt'])
  inputs=','.join([actor,literal(source['previewId']),plan,records])
  sql=app+'select public.ediel_preview_registry_changes_v1('+inputs+');'
  log('json lengths UTF8',len(snap.encode()),len(plan.encode()),len(records.encode()),len(sql.encode()))
  tables=['public.ediel_outbox','public.manual_email_outbox','public.tenant_email_outbox','gridex_registry_import.batches']
  import collections
  from collections import Counter
  query('synthetic marker fixture',"""insert into platform_actor_certificates
   (actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
   select actor_id,identifier_value,'encryption','valid',encode(sha256(convert_to('test'||identifier_value,'UTF8')),'hex'),now()-interval '1 day',now()+interval '1 day','syntetiskt prov'
   from platform_actor_identifiers i where identifier_type='EdielId' and exists(select from platform_actor_roles t where t.actor_id=i.actor_id and t.actor_role='grid_owner');""")
  digest=sha((area/'fast.sql').read_bytes())
  assert digest=='122c2a0872ddf51922ccdcac2d7fe42a97c44bb0161c8af55196ca7eb878ea88'
  assert all(r['market']=='EL' for r in rows)
  tags=query('check XML roles',"""with x as materialized (select r.k,r.v from gridex_registry_import.xml_previews p,lateral jsonb_each(gridex_registry_import.owner_xml_declarations_v1(p.source_bytes))r(k,v) where r.v->'roles' ? 'Netowner')
   select count(*), count(*) filter(where r#>>'{raw,originalRoles}'=(v->'roles')::text AND gridex_registry_import.historical_identity_v1(r,v,'2026-10-01','2026-10-02',now())) from jsonb_array_elements("""+records+"""::jsonb) r left join x on r->>'edielId'=k where r->'roles' ? 'grid_owner' and r->'roles'='["grid_owner"]'::jsonb;""")
  assert tags=='172|172',tags

  query('fast',(area/'fast.sql').read_text())
  readiness=(area.parent/'readiness1000/model.sql').read_bytes()
  assert sha(readiness)=='8e06c39fa954c37b01630c8f163edf4edd2a9fa5a41e5f208f46711df24a9a8b'
  query('readiness',readiness.decode())
  assert sha((area/'counts.sql').read_bytes())=='110a7d976cb2d3280e15f2772ff813505adbbe9da2d4b6deffaefdd3e3494607'
  query('counts',(area/'counts.sql').read_text())
  retired=(area.parent/'fast1008/retired.sql').read_bytes()
  assert sha(retired)=='ab498a9f4159fcd7e95bdcfbf831f9d7cd0af5b0010cb6a89fefc88e368d6dc8'
  query('retired',retired.decode())
  query('stats-reset','select pg_stat_reset();')
  certresult=json.loads(query('simulated cert status preview',"set track_functions='all';"+sql))
  rows=query("profile","select schemaname||'.'||funcname,calls,round(total_time::numeric,1),round(self_time::numeric,1) from pg_stat_user_functions where calls>0 order by self_time desc limit 25")
  log(rows)

  b=certresult['effects'][0]
  assert certresult['decisionId']==None and not certresult['published'] 
  log('mock statuses',Counter(v['reason'] for v in b['ownerResults']['owners'].values()))
  log('other holds',Counter(v['reason'] for v in b['ownerResults']['owners'].values() if v['reason']))
  for reason in ('contact','ambiguous','scope','manual_review','certificate'):
   log(reason,' '.join(k for k,v in b['ownerResults']['owners'].items() if v['reason']==reason and re.fullmatch('[0-9]{5}',k)))

  final=certresult
  reference=json.loads(query('original for comparison', "BEGIN;"+(area/'forward.sql').read_text().split('CREATE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1',1)[0][:0]+"CREATE OR REPLACE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1"+(area/'forward.sql').read_text().split('CREATE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1',1)[1].split('REVOKE ALL ON FUNCTION gridex_registry_import.reviewed_owners_with_history_v1',1)[0]+sql+'ROLLBACK;'))
  assert final==reference
  log('identical complete responses original and optimized')
  assert len(b['legacyAutoHolds'])==349 and sum(h['before']['autoSend'] for h in b['legacyAutoHolds'])==346
  assert not any(h['after']['verified'] or h['after']['autoSend'] or h['after']['status']!='needs_review' for h in b['legacyAutoHolds'])
  assert Counter(v['reason'] for v in b['ownerResults']['owners'].values())==Counter({None:150,'ambiguous':8,'contact':8,'scope':1,'manual_review':4,'certificate':2})
  assert query('restoration with markers',image)==before
  assert query('still no queues','select '+','.join('(select count(*) from '+t+')' for t in tables)+';')=='|'.join(['0']*len(tables))
 finally:
  if (Path(tmp)/'data/postmaster.pid').exists():ctl('pg_ctl','-D','data','-m','fast','-w','stop')
