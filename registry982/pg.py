import os,sys,hashlib,subprocess as sp, socket,fcntl,tempfile,json,time,re,shutil
from pathlib import Path
assert os.getuid()!=0 and __debug__
os.umask(0o077)
here=Path(__file__).parent.resolve()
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
lock=open('/tmp/gridex-heavy820.lock','a');fcntl.flock(lock,fcntl.LOCK_EX)
stat=dict(z.split() for z in Path('/sys/fs/cgroup/memory.stat').read_text().splitlines())
assert int(Path('/sys/fs/cgroup/memory.max').read_text())-sum(int(stat[k]) for k in ['anon','kernel','shmem'])>1750*1024**2
assert shutil.disk_usage('/dev/shm').free>500*1024**2
assert not any(k.startswith('PG') for k in os.environ)
def log(*a):print(*a,flush=True)
def js(name,inp=''):
 t=sp.run(['node',here/name],cwd=repo,input=inp.encode(),capture_output=True,timeout=60)
 if t.returncode:log(name,'error',re.findall(rb"(?:Error: |code: ')([a-zA-Z0-9_]{2,75})",t.stderr)[:2]);raise SystemExit(2)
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
   log('failed',label,safe[:4],re.findall(r'function ([a-z0-9_.]+)\([^\n]*?\) line ([0-9]+)',err)[:8])
   if label in ['schema','seed']:log(first[:180])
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
  res=json.loads(query('simulation',sql))
  assert res['published'] is False
  log('preview result',sorted(res.keys()))
  a=res['effects'][0]
  from collections import Counter
  log('version',a['version'],'actors',len(a['actors']),'statuses',Counter(v['reason'] for v in a['ownerResults']['owners'].values()))
  tables=['public.platform_market_actors','public.platform_actor_routes','public.grid_owners','public.ediel_outbox','public.manual_email_outbox','public.tenant_email_outbox','gridex_registry_import.batches']
  assert query('rollback','select '+','.join('(select count(*) from '+t+')' for t in tables)+';')=='|'.join(['0']*len(tables))
  log('preview only, no register or outbox rows remain')
 finally:
  if (Path(tmp)/'data/postmaster.pid').exists():ctl('pg_ctl','-D','data','-m','fast','-w','stop')
