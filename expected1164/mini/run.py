from pathlib import Path as P
import fcntl, hashlib, json, os, re, selectors, shutil, socket, subprocess as sp, tempfile, time
here=P.cwd()
assert os.getuid()!=0 and __debug__ and not any(k.startswith('PG') for k in os.environ)
for family in (socket.AF_INET,socket.AF_INET6):
 try:socket.socket(family)
 except PermissionError:pass
 else:raise SystemExit('IP socket access must be denied')
def pin(name,digest):
 raw=(P('../..')/name).read_bytes()
 assert hashlib.sha256(raw).hexdigest()==digest
 return raw.decode()
def lit(s):return "'"+s.replace("'","''")+"'"
pg=P('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
lock=open('/tmp/gridex-heavy820.lock','r')
fcntl.flock(lock,fcntl.LOCK_EX)
mib=1024**2
cg=P('/sys/fs/cgroup')
stat=dict(z.split() for z in (cg/'memory.stat').read_text().splitlines())
available=int((cg/'memory.max').read_text())-max(int((cg/'memory.current').read_text()),sum(int(stat[k]) for k in ['anon','kernel','shmem']))
print('headroom MiB',available//mib)
assert available>700*mib and shutil.disk_usage('/dev/shm').free>500*mib
start=time.monotonic()
with tempfile.TemporaryDirectory(prefix='joint1164-',dir='/dev/shm') as tmp:
 def ctl(*args):sp.run([pg/args[0],*args[1:]],cwd=tmp,check=True,stdout=sp.DEVNULL,timeout=20)
 ctl('initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','postgres')
 cmd=[pg/'psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55174','-U','postgres','-d','postgres']
 def query(sql,error=None):
  result=sp.run(cmd,cwd=tmp,capture_output=True,timeout=12,input=("set statement_timeout='5s'; set client_min_messages=error;\n"+sql).encode())
  err=result.stderr.decode()
  if error:
   assert result.returncode==3 and ('ERROR:  '+error) in err,(error,err[:200])
   return
  if result.returncode!=0:raise RuntimeError(err[:340])
  return result.stdout.decode().strip()
 def footprint():
  pids=[os.getpid(),int((P(tmp)/'data/postmaster.pid').read_text().splitlines()[0])]
  tasks=set()
  for pid in pids:
   if pid in tasks:continue
   tasks.add(pid)
   try:pids.extend(map(int,P(f'/proc/{pid}/task/{pid}/children').read_text().split()))
   except (FileNotFoundError,ProcessLookupError):pass
  pss=0
  for pid in tasks:
   try:pss+=int(re.search('^Pss:\\s+(\\d+)',P(f'/proc/{pid}/smaps_rollup').read_text(),re.M)[1])*1024
   except (FileNotFoundError,ProcessLookupError):pass
  local=sum(f.stat().st_blocks*512 for f in P(tmp).rglob('*') if f.is_file())
  print('sample PSS+tmpfs MiB',int((pss+local)/mib))
  assert pss+local<400*mib
 try:
  ctl('pg_ctl','-D','data','-l','server.log','-w','-o',"-h '' -p 55174 -k "+tmp+" -F -c shared_buffers=8MB -c maintenance_work_mem=4MB -c temp_buffers=1MB -c work_mem=1MB -c max_connections=7 -c autovacuum=off -c max_parallel_workers=0 -c max_worker_processes=0 -c log_min_error_statement=panic -c log_min_messages=panic -c jit=off",'start')
  assert query("select current_setting('server_version_num')::int/10000=17 and current_setting('listen_addresses')='' and inet_server_addr() is null and current_setting('data_directory')="+lit(tmp+'/data')+";")=='t'
  footprint()
  src=pin('capture839/verified-schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
  v1=pin('expected1164/projection.sql','c749d3d3579c6601236b0993e18d4eb0bb0760b6b0852fdc8c4d56d7b5848956')
  old=pin('gap1161/v2/mini.sql','42f770c51ea2fe536cc6270d19c10976c420eb2e4c645c35b066bce7a3152d91')
  gate=pin('gap1161/v2/body.sql','733a680591a9b48f76819d79b3cb9d117d143795088d7eb0717506662d73264f')
  linked=pin('joint1162/link3/check.sql','0abec1d14f34ad9d36724532c65e31d7c5d908710dd5f1530e438dea4e495fdb')
  groups=json.loads(pin('summary1164/export.json','b6185336d294cb326df45bb608813dcab6c888739a988f5d1ea753b2e0356e69'))
  v2=P('projection-v2.sql').read_text()
  assert v2.replace("    AND (nullif(p.receiver_message_subaddress,'') IS NULL OR p.receiver_message_subaddress=p.receiver_subaddress)\n",'')==v1
  assert 'receiver_message_subaddress text' in src.split('CREATE TABLE public.ediel_route_profiles (')[1].split('\n);')[0]
  route_sql=gate[gate.index("  SELECT jsonb_agg(jsonb_build_object('id',r.id,"):gate.index("  IF routes IS NULL THEN")]
  ddl=old[:old.index('create function shortid')]+old[old.index('alter table public.platform_actor_routes'):]
  for f in ('gridex_registry_import.route_tuple_v1','gridex_ediel_readiness.new_business_role_v1'):
   start_key=src.index('CREATE FUNCTION '+f+'(')
   ddl+=src[start_key:src.index('$$;',start_key)+3]
  for t in ('ediel_go_live_events','ediel_production_readiness_checks'):
   start_key=src.index('CREATE TABLE public.'+t+' (')
   ddl+=src[start_key:src.index('\n);',start_key)+3]
  ddl+=P('model.sql').read_text().replace('-- INSERT_UNCHANGED_ROUTE_QUERY',route_sql)
  ddl+=linked
  print('Loaded frozen sources. Original option SELECT and actual pg_temp.proven + pg_temp.last_checked.')
  def execute(g,sub,version,label):
   seed="create temp table run as select "+lit(json.dumps(g))+"::jsonb a,"+sub+"::text sub;"
   seed+=P('seed.sql').read_text()
   seed+="""
   insert into public.companies values(sid(1));
   insert into public.ediel_configuration_snapshots select (a->>'snapshotId')::uuid,sid(1),42,a->>'hash' from run;
   insert into public.ediel_production_readiness_checks select c.* from run,jsonb_populate_recordset(NULL::public.ediel_production_readiness_checks,a->'checks') c;
   insert into public.ediel_go_live_events select e.* from run,jsonb_populate_recordset(NULL::public.ediel_go_live_events,a->'events') e;
   create temp view projection as select pg_temp.joint_expected(sid(1),sid(78),repeat('f',64)) as x;
   create temp view verified as select
     pg_temp.proven(sid(1),sid(78),(a->>'snapshotId')::uuid,a->>'hash',(a->>'lastId')::uuid,x) v,
     pg_temp.last_checked(sid(1),sid(78),(a->>'snapshotId')::uuid,(a->>'readinessId')::uuid,(a->>'lastId')::uuid,x) k from projection cross join run;
   """
   sql="BEGIN; SET LOCAL timezone='UTC';"+ddl+version+seed
   sql+='select x from projection;select v and k from verified;'
   names=[]
   def test(name,mutation,expected=False,compare=False):
    nonlocal sql
    names.append(name)
    sql+='savepoint one;'+mutation+';'
    sql+=('select ((v and k) is '+('true' if expected else 'false')+') from verified;' if compare else 'select x is '+('not ' if expected else '')+'null from projection;')+'rollback to savepoint one;release savepoint one;'
   test('only one v2',"update gridex_ediel_readiness.production_attestations set identity=identity-'approvalFormVersion' where actor_role='esco'")
   test('settled',"update gridex_ediel_readiness.production_attestations set settled_at=now() where actor_role='esco'")
   test('ended',"update gridex_ediel_readiness.production_attestations set ended_at=now() where actor_role='supplier'")
   test('extra pending',"insert into gridex_ediel_readiness.production_attestations select * from gridex_ediel_readiness.production_attestations where actor_role='esco'")
   test('other approver',"update gridex_ediel_readiness.production_attestations set attested_by=sid(79) where actor_role='supplier'")
   test('other company',"update gridex_ediel_readiness.production_attestations set company_id=sid(15) where actor_role='esco'")
   test('held change',"update gridex_ediel_readiness.production_attestations set held_digest='old' where actor_role='esco'")
   test('wrong actor card',"update public.ediel_actor_settings set actor_role='supplier' where id=sid(11)")
   test('mailbox hidden',"update public.ediel_mailboxes set is_shared_platform_mailbox=false")
   test('other mailbox owner',"update public.ediel_mailboxes set company_id=sid(67)")
   test('stale version',"update public.ediel_route_profiles set route_version=8 where id=sid(31)")
   test('missing audit',"delete from public.audit_logs where entity_id=sid(30)::text")
   test('Z03 recode',"update public.ediel_route_profiles set message_code='Z03' where id=sid(30)")
   test('stale EL source',"update gridex_registry_import.route_market_current set source_sha256=repeat('z',64)")
   test('scope mismatch',"update public.synthetic_candidates set data=data-'receiverScopes' where role_key='esco'")
   test('unverified certificate',"update public.ediel_route_profiles set receiver_certificate_id=sid(88) where id=sid(30)")
   test('missing certificate',"delete from public.ediel_certificates")
   test('duplicate current target',"insert into public.synthetic_candidates select * from public.synthetic_candidates where role_key='supplier'")
   test('sender sub changed',"update public.ediel_route_profiles set sender_sub_address='X',sender_subaddress='X' where id=sid(31)")
   test('receiver shadow differs',"update public.ediel_route_profiles set receiver_sub_address='X' where id=sid(31)")
   test('matching third address',"update public.ediel_route_profiles set receiver_message_subaddress=receiver_subaddress where id=sid(30)",True)
   test('empty third address',"update public.ediel_route_profiles set receiver_message_subaddress='' where id=sid(30)",True)
   test('conflicting third address',"update public.ediel_route_profiles set receiver_message_subaddress='OTHER' where id=sid(30)",version==v1)
   test('conflicting third address ESCO',"update public.ediel_route_profiles set receiver_message_subaddress='OTHER' where id=sid(31)",version==v1)
   test('changed final primary',"""update public.ediel_production_readiness_checks set readiness_snapshot=jsonb_set(readiness_snapshot,'{summary,activeProductionRouteProfileId}',to_jsonb(sid(45))) where id=(select (a->>'readinessId')::uuid from run)""",False,True)
   test('mismatched Z03 in receipt',"""update public.ediel_go_live_events set metadata=jsonb_set(metadata,'{previewMetadata,selection,messageCode}','"Z03"') where metadata#>>'{previewMetadata,selection,actorRole}'='supplier'""",False,True)
   test('erase explicit null key',"""update public.ediel_go_live_events set metadata=metadata#-'{previewMetadata,senderSubAddress}' where metadata#>>'{previewMetadata,selection,actorRole}'='supplier'""",False,True)
   test('untouched after savepoints','select 1 where false',True,True)
   result=query(sql+'ROLLBACK;').splitlines()
   assert result[0]!='', 'base projection returned NULL'
   actual=json.loads(result[0])
   wanted={role:dict(values,actorRole=role,messageFamily='PRODAT',receiverSubAddress='SCH' if sub!='null' else None,senderSubAddress=None,edielId='88881',productionMailboxId='00000000-0000-4000-8000-000000000082') for role,values in g['expected'].items()}
   assert actual==wanted
   assert result[1]=='t','base pair failed'
   assert len(result)==len(names)+2,len(result)
   failed=[n for n,r in zip(names,result[2:]) if r!='t']
   assert not failed,failed
   print(label,sub,'PASS 2 role projections, 11 fields each, proven and last_checked,',len(names),'checks, rollback')
   print('  third address conflict both roles:', 'ACCEPTED (v1 limitation)' if version==v1 else 'BLOCKED')
   if version==v2 and sub=='null': print('  named checks:',', '.join(names))
  assert len(groups)==2
  for v,label in [(v1,'v1 baseline'),(v2,'v2 candidate')]:
   for i,g in enumerate(groups):
    execute(g,["'SCH'",'null'][i],v,label)
  footprint()
 finally:
  if (P(tmp)/'data/postmaster.pid').exists():ctl('pg_ctl','-D','data','-m','fast','-w','stop')
assert not P(tmp).exists()
print('PASS local cluster disposed',round(time.monotonic()-start,2),'seconds')
