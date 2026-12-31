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
raw=pin('meter915/b/__tests__/initial-view-combined.test.ts','6c4b5bb083ba53a0f8b25b082de7d3bafe093ca7535984655cd5f6a715378bfb')
tables=raw.split('beforeAll(async()=>{\n await db.exec(`',1)[1].split('`)',1)[0]
assert tables.startswith('create table public.manual_inbound_messages(') and '${' not in tables
inbox=pin('meter915/b/local/missing-values-inbox.sql','320e9e14ba3fe3b4e9e1eb55f1960ef235fb1b88603b2bf70f22c9c9c2162516')
series=pin('meter915/b/local/missing-values-series.sql','2fe1e835ccb21d7f3b7bf33631c4d82c495abebf7f3f317ccb72fc20c51bbc63')
guard=pin('missing1152/lock/candidate.sql','90401e1f976c2718b97446be51cc675e96ca4023897b6a16598ba84832315560')
vectors=json.loads(pin('missing1152/lock/vectors.json','ac2a9168cda4678574169a0073607824c009e366149bcfec4ac7e3117620ad59'))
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
qkey=lit('11520000-0000-4000-8000-000000000008')
site=lit('11520000-0000-4000-8000-000000000009')
def vector_sql(v):
 r={k:lit(s) for k,s in v['request'].items()}
 h=v['expected']
 company,point,owner,customer,contract,supply,facility,a,b,d=[r[s] for s in 'companyId meteringPointId gridOwnerId customerId contractId supplyPeriodId facilityId periodStart periodEnd direction'.split()]
 return f"""
 select gridex_missing_values.lock_facility_v2({company},{facility});
 insert into public.grid_owners values ({owner},null,'98989');
 insert into public.customer_sites values ({site},{company},{customer},{facility},{owner});
 insert into public.metering_points values ({point},{company},{customer},{site},{site},{facility},{owner},{facility},'active',false,{d},'98989');
 insert into public.customer_contracts values
   ({company},{customer},{point},'active','2026-04-01 09:00+00','2027-03-01','2027-03-31',{d},'{{"interval_resolution":"quarter_hour"}}',{contract},{site},{site},{r['contractVersion']},{r['signedVersion']});
 insert into public.customer_supply_periods values(
   {supply},{company},{customer},{point},{contract},'ediel_qualified_source',{a},{b},5,true,gen_random_uuid(),repeat('b',64),{contract});
 insert into gridex_missing_values.question
   (id,company_id,customer_id,environment,point_id,grid_owner_id,case_number,facility_id,period_start,period_end)
   values ({qkey},{company},{customer},'production',{point},{owner},{lit(h['caseNumber'])},{facility},{a},{b});
 """
v=vectors[0]
req=v['request']
company,facility,expected=lit(req['companyId']),lit(req['facilityId']),v['expected']
binding=lit(expected['bindingSha256'])
def read(step='email',c=company,fac=facility,b=binding):
 return f"select gridex_missing_values.locked_inquiry_v2({c},{fac},{qkey},{b},{lit(step)});"
def reserve(step='email'):
 return f"""insert into gridex_missing_values.delivery(question_id,step,operation_key,decision_id)
   values ({qkey},{lit(step)},{lit(expected['caseNumber']+'/'+step)},gen_random_uuid());"""
with tempfile.TemporaryDirectory(prefix='mv1158-',dir='/dev/shm') as tmp:
 def ctl(*args):sp.run([pg/args[0],*args[1:]],cwd=tmp,check=True,stdout=sp.DEVNULL,timeout=20)
 ctl('initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','postgres')
 cmd=[pg/'psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55158','-U','postgres','-d','postgres']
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
  ctl('pg_ctl','-D','data','-l','server.log','-w','-o',"-h '' -p 55158 -k "+tmp+" -F -c shared_buffers=8MB -c maintenance_work_mem=4MB -c temp_buffers=1MB -c work_mem=1MB -c max_connections=7 -c autovacuum=off -c max_parallel_workers=0 -c max_worker_processes=0 -c log_min_error_statement=panic -c log_min_messages=panic -c jit=off",'start')
  assert query("select current_setting('server_version_num')::int/10000=17 and current_setting('listen_addresses')='' and inet_server_addr() is null and current_setting('data_directory')="+lit(tmp+'/data')+";")=='t'
  footprint()
  query("create role anon nologin;create role authenticated nologin;create role service_role nologin;\n"+tables)
  query(inbox)
  query(series)
  query(guard)
  print('installed exact local model and private SQL')
  for i,sample in enumerate(vectors):
   response=query('begin;'+vector_sql(sample)+read(b=lit(sample['expected']['bindingSha256']))+'rollback;')
   assert json.loads(response)==sample['expected']
  print('PASS 4/4 PG17 identity vectors')
  query('begin;'+vector_sql(v)+'commit;')
  def deny(label,prior='',attempt=None,why='missing_values_original_basis_changed'):
   query('begin;'+prior+(attempt or read())+'rollback;',why)
   print('PASS refused',label)
  deny('other company',attempt=read(c='gen_random_uuid()'),why='query returned no rows')
  deny('other facility',attempt=read(fac=lit('735999888000000130')),why='query returned no rows')
  deny('missing approval hash',attempt=read(b='null'),why='missing_values_invalid_booking')
  deny('stale version hash',attempt=read(b=lit(vectors[1]['expected']['bindingSha256'])),why='missing_values_binding_changed')
  deny('unknown step',attempt=read(step='invoice'),why='missing_values_invalid_booking')
  deny('reminder before email',attempt=read(step='reminder'),why='missing_values_step_order')
  deny('repeatable read',prior='set transaction isolation level repeatable read;',why='missing_values_scope_unavailable')
  for label,mutation in [('contract revision',"contract_version='v3'"),('signed revision',"signed_version='v3'"),('frequency',"""price_snapshot='{"interval_resolution":"hour"}'"""),('inactive',"status='expired'"),('direction',"energy_direction='production'")]:
   deny(label,'update public.customer_contracts set '+mutation+';')
  deny('replaced supply',"update public.customer_supply_periods set id=gen_random_uuid();")
  deny('supply source no longer qualified',"update public.customer_supply_periods set qualified=false;")
  deny('owner no longer matches','update public.customer_sites set grid_owner_id=gen_random_uuid();')
  deny('closed question','update gridex_missing_values.question set closed_at=now();',why='query returned no rows')
  def overlap(extra):
   return """insert into gridex_missing_values.question(id,company_id,customer_id,environment,point_id,grid_owner_id,case_number,facility_id,period_start,period_end,closed_at)
     select gen_random_uuid(),company_id,gen_random_uuid(),environment,gen_random_uuid(),grid_owner_id,'GX-MV-'||repeat('P',32),facility_id,"""+extra+",now() from gridex_missing_values.question;"
  deny('legacy closed one microsecond overlap',overlap("period_end-interval '1 microsecond',period_end+interval '1 hour'"),why='missing_values_overlapping_history')
  assert json.loads(query('begin;'+overlap("period_end,period_end+interval '1 hour'")+read()+'rollback;'))==expected
  print('PASS adjacent period')
  deny('outstanding email reservation',reserve(),why='missing_values_existing_or_uncertain_step')
  deny('uncertain email precludes E73',reserve(),read('e73'),'missing_values_existing_or_uncertain_step')
  assert query('select count(*) from gridex_missing_values.delivery;')=='0'
  print('PASS no existing reservations before race')
  if (here/'race.py').exists():exec((here/'race.py').read_text())
 finally:
  if (P(tmp)/'data/postmaster.pid').exists():ctl('pg_ctl','-D','data','-m','fast','-w','stop')
assert not P(tmp).exists()
print('PASS local cluster disposed',round(time.monotonic()-start,2),'seconds')
