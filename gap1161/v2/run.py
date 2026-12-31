from pathlib import Path as P
import fcntl, hashlib, json, os, re, selectors, shutil, socket, subprocess as sp, tempfile, time
here=P.cwd()
assert os.getuid()!=0 and __debug__ and not any(k.startswith('PG') for k in os.environ)
for family in (socket.AF_INET,socket.AF_INET6):
 try:socket.socket(family)
 except PermissionError:pass
 else:raise SystemExit('IP socket access must be denied')
def pin(name,digest):
 raw=(P('..')/name).read_bytes()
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
with tempfile.TemporaryDirectory(prefix='gap1161-',dir='/dev/shm') as tmp:
 def ctl(*args):sp.run([pg/args[0],*args[1:]],cwd=tmp,check=True,stdout=sp.DEVNULL,timeout=20)
 ctl('initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','postgres')
 cmd=[pg/'psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55161','-U','postgres','-d','postgres']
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
  ctl('pg_ctl','-D','data','-l','server.log','-w','-o',"-h '' -p 55161 -k "+tmp+" -F -c shared_buffers=8MB -c maintenance_work_mem=4MB -c temp_buffers=1MB -c work_mem=1MB -c max_connections=7 -c autovacuum=off -c max_parallel_workers=0 -c max_worker_processes=0 -c log_min_error_statement=panic -c log_min_messages=panic -c jit=off",'start')
  assert query("select current_setting('server_version_num')::int/10000=17 and current_setting('listen_addresses')='' and inet_server_addr() is null and current_setting('data_directory')="+lit(tmp+'/data')+";")=='t'
  footprint()
  exec(P('build.py').read_text())
  def wrapper(version,sql):
   return f"""
create function {version}(p_role text,p_actor_user_id uuid) returns jsonb language plpgsql stable set search_path to pg_catalog as $probe$
declare p_company_id uuid:=public.shortid(1); decision jsonb; item record; unb_id text:='32222'; legal_id text:='32222'; routes jsonb;
begin
 select p_role role,'PRODAT' family into item;
 decision:=jsonb_build_object('basis','attested','evidenceReference','intyg:'||public.shortid(case p_role when 'supplier' then 4 else 5 end)::text);
 {selection(sql)}
 return coalesce(routes,'[]'::jsonb);
end $probe$;
"""
  tuple_src=s[s.index('CREATE FUNCTION gridex_registry_import.route_tuple_v1('):].split('$$;',1)[0]+'$$;'
  seed="insert into gridex_registry_import.route_market_sources select r.id,r.actor_id,'EL',repeat('a',64),gridex_registry_import.route_tuple_v1(r) from public.platform_actor_routes r;"
  query(P('mini.sql').read_text()+tuple_src+seed+body(source)+body(candidate)+wrapper('original',source)+wrapper('candidate',candidate))
  print('PASS function compiles on small model, running exact SELECT before and after')
  n=0
  def check(label,mutation,expected,old=None,actor=2):
   global n
   r=query(f"""begin;{mutation}
 select jsonb_build_array(original('supplier',shortid({actor})),original('esco',shortid({actor})),
      candidate('supplier',shortid({actor})),candidate('esco',shortid({actor})));rollback;""")
   ans=[[int(x['name']) for x in rows] for rows in json.loads(r)]
   assert ans[2:]==expected and (old is None or ans[:2]==old),(label,ans,expected,old)
   n+=1
   print('PASS',label,ans[:2],'->',ans[2:])
  empty=[[],[]]
  same=[[14,15],[13]]
  before=[[14,15,10,11],[13]]
  raw='delete from public.ediel_route_profiles where route_name::int>=13;'
  check('unprepared DDQ templates, disabled Z01',raw,empty,[[10,11],[]])
  check('family template',raw+"update public.ediel_route_profiles set application_reference='PRODAT' where route_name='10';",empty,[[10,11],[10]])
  check('prepared Z03, Z01 and DGI', '',same,before)
  check('only Z01 and DGI','delete from ediel_route_profiles where route_name=\'14\';',[[15],[13]])
  check('other superadmin','',empty,[[10,11],[]],3)
  check('viewer','',empty,[[10,11,12],[]],30)
  for state in ('live','paused'):
   legacy=[[10,11,12,14,15],[13]]
   check(state,"insert into ediel_production_state values(shortid(1),'"+state+"');",legacy,legacy)
  for label,sql in [('older','identity=\'{}\''),('settled','settled_at=now()'),('ended','ended_at=now()'),('other company','company_id=shortid(45)'),('other family',"message_family='UTILTS'")]:
   legacy=[[10,11,12],[]]
   check('single '+label,raw+'update gridex_ediel_readiness.production_attestations set '+sql+" where actor_role='supplier';",legacy,legacy)
  for label,sql in [('wrong actor','actor_user_id=shortid(3)'),('other tenant','company_id=shortid(2)'),('prior approval',"metadata=jsonb_set(metadata,'{preparation,attestation}','\"intyg:stale\"')"),('missing receipt','metadata=\'{}\'')]:
   check(label,'update public.audit_logs set '+sql+';',empty)
  for label,sql in [('version','route_version=18'),('different card','actor_setting_id=shortid(99)'),('missing certificate','receiver_certificate_id=null'),('TLS off','tls_required=false'),('wrong subaddress',"receiver_subaddress='X'"),('wrong email',"receiver_email='other@example.invalid'"),('wrong code',"message_code='Z99'"),('wrong reference',"application_reference='PRODAT'")]:
   check(label,'update ediel_route_profiles set '+sql+';',empty)
  check('stale source',"update gridex_registry_import.route_market_current set source_sha256=repeat('b',64);",empty)
  check('GAS',"update public.platform_actor_routes set registry_market='GAS';",empty)
  check('inactive channel',"update public.communication_routes set is_active=false;",empty)
  check('other approver on DGI',"update gridex_ediel_readiness.production_attestations set attested_by=shortid(3) where actor_role='esco';",[[14,15],[]])
  refresh="update gridex_registry_import.route_market_current set source_sha256=repeat('b',64);"
  renew=refresh+seed.replace("repeat('a',64)","repeat('b',64)")
  check('same EL tuple in later XML',renew,same,before)
  check('different tuple in later XML',"""update public.platform_actor_routes set edi_syntax='OTHER';"""+renew,empty,before)
  check('changed actor after refresh',renew+"update public.platform_actor_routes set actor_id=shortid(55);",empty)
  check('old XML source removed',renew+"delete from gridex_registry_import.route_market_sources where source_sha256=repeat('a',64);",empty)
  check('expired registry row',"update public.platform_actor_routes set valid_to=current_date-1;",empty)
  check('future registry row',"update public.platform_actor_routes set valid_from=current_date+1;",empty)
  print('PASS assertions',n)
  footprint()
 finally:
  if (P(tmp)/'data/postmaster.pid').exists():ctl('pg_ctl','-D','data','-m','fast','-w','stop')
assert not P(tmp).exists()
print('PASS local cluster disposed',round(time.monotonic()-start,2),'seconds')
