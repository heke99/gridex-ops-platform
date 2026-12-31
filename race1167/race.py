"""Private PG17 concurrency model. Never connects to an existing cluster."""
import os,hashlib,subprocess as sp,socket,shutil,tempfile,uuid,re,json,time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import psycopg2
from psycopg2.extras import Json
assert os.getuid()!=0 and not any(k.startswith('PG') for k in os.environ)
for af in [socket.AF_INET,socket.AF_INET6]:
 try:socket.socket(af)
 except PermissionError:pass
 else:raise RuntimeError('IP must be disabled')
mem=Path('/sys/fs/cgroup')
free=lambda:(int((mem/'memory.max').read_text())-int((mem/'memory.current').read_text()))//1048576
assert free()>512 and shutil.disk_usage('/dev/shm').free>200*1024**2
def pin(p,h):
 b=Path(p).read_bytes()
 assert hashlib.sha256(b).hexdigest()==h
 return b.decode()
def ddl():
 src=pin('/tmp/gridex-maintenance870/supabase/schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
 s=''
 tables=['ediel_go_live_events','ediel_production_readiness_checks']
 for t in tables:
  start=src.index('CREATE TABLE public.'+t+' (')
  s+=src[start:src.index('\n);',start)+3]
 s+=pin('../joint1162/link6/check.sql','d843aa03a92e449bc33e1cca2880b4839270dac6db82fac5abbcb3896abb72ed')
 suite=pin('../joint1162/link6/after.sql','bebba63584573f09e305077ad1b8ef3c55c25b8f1e4eb7e22d26d7f474898eab')
 last=pin('../joint1162/link6/last.sql','cfd5f949a739199f68136dae9a2f6a12538e1bada35e42a846869669c4dbba76')
 proven=pin('../joint1162/v4/check.sql','cd4e46bfda2e10a485eba7f30074b18a4040365ec012f3bfd733745ae443b58b')
 assert suite.count(last)==suite.count(proven)==1
 # Use the same four tables, with the three *named* ON DELETE CASCADE
 # nondeferrable company foreign keys from the frozen schema.
 s+="""CREATE TABLE public.companies(id uuid PRIMARY KEY);
 CREATE TABLE public.ediel_configuration_snapshots(id uuid PRIMARY KEY,company_id uuid,snapshot_version bigint,configuration_hash text);"""
 for t in tables+['ediel_configuration_snapshots']:
  for key in (['_pkey'] if t in tables else []) + ['_company_id_fkey']:
   start=src.index('ALTER TABLE ONLY public.'+t+'\n    ADD CONSTRAINT '+t+key+' ')
   c=src[start:src.index(';',start)+1]
   if key.endswith('fkey'): assert 'FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;' in c
   s+=c
 groups=re.findall(r'\$data\$(.+?)\$data\$',suite)
 assert len(groups)==2
 return s+proven+last,groups
sql,groups=ddl()
pg=Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
uid=lambda:str(uuid.uuid4())
def one(c,q,*args):
 with c.cursor() as cur:
  cur.execute(q,args or None)
  return cur.fetchone()[0] if cur.description else None
def sample():
 vals=[]
 for p in Path('/proc').glob('[0-9]*/cmdline'):
  try:
   if str(tmp).encode() in p.read_bytes() or p.parent.name==str(os.getpid()):
    vals.append(int((p.parent/'smaps_rollup').read_text().split('Pss:')[1].split()[0]))
  except (OSError,IndexError): pass
 return (sum(vals)//1024, sum(p.stat().st_size for p in Path(tmp).rglob('*') if p.is_file())//1048576)
def plant(c,src):
 g=json.loads(src)
 # Give each independently committed experiment a fresh tenant and globally unique PKs.
 # Preserve the frozen timestamps, all logical links and all security fields.
 for x in [g['companyId'],g['snapshotId']]+[r['id'] for r in g['events']+g['checks']]:
  src=src.replace(x,uid())
 g=json.loads(src)
 one(c,'INSERT INTO public.companies VALUES (%s)',g['companyId'])
 one(c,'INSERT INTO public.ediel_configuration_snapshots VALUES (%s,%s,4,%s)',g['snapshotId'],g['companyId'],g['hash'])
 for key,t in [('checks','ediel_production_readiness_checks'),('events','ediel_go_live_events')]:
  one(c,'INSERT INTO public.'+t+' SELECT * FROM jsonb_populate_recordset(NULL::public.'+t+',%s)',Json(g[key]))
 c.commit()
 assert verify(c,g) is True
 c.commit()
 return g
def verify(c,g):
 return one(c,'SELECT pg_temp.last_checked(%s,%s,%s,%s,%s,%s)',g['companyId'],g['actorUserId'],g['snapshotId'],g['readinessId'],g['lastId'],Json(g['expected']))
def wait_for(owner,waiting,f):
 until=time.monotonic()+3
 while time.monotonic()<until:
  if f.done(): raise AssertionError(('did not block',f.result()))
  if one(owner,'SELECT pg_backend_pid()=ANY(pg_blocking_pids(%s))',waiting.get_backend_pid()): return
  time.sleep(0.008)
 raise AssertionError('missing lock barrier')
def write(c,g,kind):
 cid=g['companyId']
 if kind=='check':
  return one(c,"INSERT INTO public.ediel_production_readiness_checks(company_id,status,blocking_issues) VALUES(%s,'blocked','[1]') RETURNING true",cid)
 if kind=='event':
  return one(c,"INSERT INTO public.ediel_go_live_events(company_id,event_type,to_status) VALUES(%s,'production_dry_run','blocked') RETURNING true",cid)
 if kind=='version':
  return one(c,"INSERT INTO public.ediel_configuration_snapshots VALUES(gen_random_uuid(),%s,5,repeat('e',64)) RETURNING true",cid)
 if kind=='replace':
  return one(c,"UPDATE public.ediel_production_readiness_checks SET blocking_issues='[1]' WHERE company_id=%s AND id=%s RETURNING true",cid,g['readinessId'])
 if kind=='new_pair':
  nxt=json.loads(groups[0])
  for x in ['checks','events']:
   nxt[x]=json.loads(json.dumps(nxt[x]).replace(nxt['companyId'],cid).replace(nxt['snapshotId'],g['snapshotId']))
  check,event=nxt['checks'][0],nxt['events'][0]
  check.update(id=uid(),configuration_hash=g['hash'])
  event.update(id=uid(),readiness_check_id=check['id'],configuration_hash=g['hash'])
  event['metadata']['previewMetadata']['selection'].update(trialGroupId=uid(),trialId=uid())
  check.pop('checked_at');check.pop('created_at');event.pop('created_at')
  # New trial opening: changed primary keys, explicit current server clock for new rows.
  for row,t,cols in [(check,'ediel_production_readiness_checks',['checked_at','created_at']),(event,'ediel_go_live_events',['created_at'])]:
   assert one(c,'INSERT INTO public.'+t+' SELECT * FROM jsonb_populate_record(NULL::public.'+t+',%s::jsonb||jsonb_build_object('+','.join(["'"+col+"',clock_timestamp()" for col in cols])+')) RETURNING true',Json(row))
  return True
 raise AssertionError('kind')
def first_read(c,g):
 # Prior read without the final lock, just as a caller holds K4's identifier.
 assert one(c,'SELECT id=%s FROM public.ediel_production_readiness_checks WHERE company_id=%s ORDER BY checked_at DESC LIMIT 1',g['readinessId'],g['companyId']) is True
def run(a,b,pool):
 for conn in [a,b]:
  one(conn,"set statement_timeout='8s'; set lock_timeout='6s'; set idle_in_transaction_session_timeout='15s'")
  assert one(conn,'SELECT inet_server_addr() IS NULL AND current_setting(\'server_version_num\')::integer BETWEEN 170000 AND 179999 AND current_setting(\'transaction_isolation\')=\'read committed\'')
  conn.commit()
 assert a.get_backend_pid()!=b.get_backend_pid()
 one(a,sql);a.commit()
 assert one(a,"SELECT count(*) FROM pg_constraint WHERE contype='f' AND NOT condeferrable AND convalidated AND confrelid='public.companies'::regclass")==3
 a.commit()
 print('PASS PG17 two distinct AF_UNIX sessions, three immediate FK, 8 s statement cap. No activation API.')
 for src in groups:
  order=[d['metadata']['previewMetadata']['selection']['messageCode'] for d in json.loads(src)['events']]
  print('Order',order)
  for kind in ['check','event','version','replace','new_pair']:
   g=plant(a,src);first_read(a,g)
   assert write(b,g,kind)
   f=pool.submit(verify,a,g);wait_for(b,a,f)
   b.commit()
   assert f.result(timeout=3) is False
   a.rollback()
   print('PASS',kind,'writer first: waiting verified, committed change blocked old approval')
   g=plant(a,src)
   assert verify(a,g)
   f=pool.submit(write,b,g,kind);wait_for(a,b,f)
   assert verify(a,g)
   a.rollback()
   assert f.result(timeout=3); b.commit()
   assert verify(a,g) is False
   a.rollback()
   print('PASS',kind,'final reader first: writer waited, unchanged while held, next read refused')
   g=plant(a,src);other=plant(a,src)
   assert verify(a,g)
   assert write(b,other,kind)
   b.commit()
   assert verify(a,g)
   assert verify(a,other) is False
   a.rollback()
   print('PASS',kind,'different tenant commits independently, own evidence unaffected')
  g=plant(a,src)
  first_read(a,g)
  assert write(b,g,'new_pair')
  f=pool.submit(verify,a,g);wait_for(b,a,f)
  b.rollback()
  assert f.result(timeout=3) is True
  a.rollback()
  print('PASS same tenant: writer rolls back, previous evidence intact')
  # The query has read the snapshot and holds the tenant lock when paused
  # on D2. B can still update K4 before it is read. Verify a fresh K read.
  g=plant(a,src);first_read(a,g)
  one(b,'SELECT id FROM public.ediel_go_live_events WHERE id=%s FOR UPDATE',g['lastId'])
  f=pool.submit(verify,a,g);wait_for(b,a,f)
  assert write(b,g,'replace')
  b.commit()
  assert f.result(timeout=3) is False
  a.rollback()
  print('PASS inside function: D2 locked, K4 blocker committed between reads, approval refused')
  print('sample PSS / cluster disk MiB',sample())
 print('PASS 34 checks (17 per order). No send, no state transition.')
with tempfile.TemporaryDirectory(dir='/dev/shm',prefix='race1167-') as tmp:
 def ctl(c,*args):
  sp.run([pg/c,*args],cwd=tmp,stdout=sp.DEVNULL,check=True,timeout=30)
 ctl('initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','postgres')
 try:
  ctl('pg_ctl','-D','data','-o',f"-p 55167 -c listen_addresses='' -k {tmp} -c shared_buffers=4MB -c max_connections=8 -c work_mem=1MB -c autovacuum=off -c jit=off",'-l','output.log','-w','start')
  def connect():return psycopg2.connect(host=tmp,port=55167,dbname='postgres',user='postgres',connect_timeout=3)
  a,b=connect(),connect()
  try:
   with ThreadPoolExecutor(max_workers=1) as pool:run(a,b,pool)
  finally:a.close();b.close()
 finally:
  if Path(tmp,'data/postmaster.pid').exists():ctl('pg_ctl','-D','data','-m','fast','-w','stop')
