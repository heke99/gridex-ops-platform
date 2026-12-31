# Called from the fresh Unix-only private cluster in run.py. No access to other databases.
def noninterference():
 assert query("begin;set local lock_timeout='120ms';select gridex_missing_values.lock_facility_v2(gen_random_uuid(),"+facility+");select gridex_missing_values.lock_facility_v2("+company+",'735999888000000130');rollback;")==''
def sample_condition(check,a,b=None):
 end=time.monotonic()+3
 while time.monotonic()<end:
  assert a.poll() is None
  if b is not None:assert b.poll() is None
  if query(check)=='t':return
  time.sleep(0.018)
 raise AssertionError('Expected lock state not observed')
def race(name,first_sql,end_first,second_sql,expected_error):
 workers=[]
 def start_sql(worker,command):
  proc=sp.Popen(cmd,cwd=tmp,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE,text=True)
  workers.append(proc)
  proc.stdin.write("set application_name='mv1158_"+worker+"';set statement_timeout='8s';set idle_in_transaction_session_timeout='10s';begin;"+command+"\n")
  proc.stdin.flush()
  return proc
 try:
  holder=start_sql('first',first_sql)
  sample_condition("""select exists(select from pg_stat_activity a join pg_locks l on l.pid=a.pid
   where a.application_name='mv1158_first' and a.state='idle in transaction' and l.locktype='advisory' and l.granted);""",holder)
  noninterference()
  blocked=start_sql('second',second_sql+'commit;')
  sample_condition("""select exists(select from pg_stat_activity a,pg_stat_activity b
    where a.application_name='mv1158_first' and b.application_name='mv1158_second'
      and a.pid=any(pg_blocking_pids(b.pid)) and b.wait_event_type='Lock' and b.wait_event='advisory'
      and b.state='active' and a.state='idle in transaction');""",holder,blocked)
  footprint()
  ha,he=holder.communicate(end_first+';\n',timeout=5)
  assert holder.returncode==0,he[:260]
  sa,se=blocked.communicate(timeout=5)
  if expected_error:
   assert blocked.returncode==3 and ('ERROR:  '+expected_error) in se,(name,blocked.returncode,se[:260])
  else:
   assert blocked.returncode==0 and json.loads(sa)==expected,(name,blocked.returncode,se[:260])
  print('PASS concurrent',name,'blocked at advisory, unrelated tenant and other facility independent')
 finally:
  for worker in workers:
   if worker.poll() is None:
    worker.terminate()
    worker.wait(timeout=3)
def state(expected_count):
 assert query("select count(*)=1 from gridex_missing_values.question_evidence;")=='t'
 assert query("select count(*)="+str(expected_count)+" and count(sent_at)=0 from gridex_missing_values.delivery;")=='t'
 assert query("select count(*)=0 from gridex_missing_values.receipt;")=='t'
 assert query("select count(*)=0 from gridex_missing_values.original_receipt;")=='t'

# If a revision changes during the wait, a stale decision must not open another attempt.
acquire="select gridex_missing_values.lock_facility_v2("+company+","+facility+");"
race('changed contract while waiting',acquire+"update public.customer_contracts set contract_version='v2';",'commit',
 read()+reserve(),'missing_values_original_basis_changed')
state(0)
# Restore only our own simulated version. No shared fixture touched.
query("begin;"+acquire+"update public.customer_contracts set contract_version='v1';commit;")
# A second reserver for a rolled-back first transaction is allowed, but remains unsent.
# Abort the second transaction for isolation and prove that the provisional row was unique.
race('rolled back holder',read()+reserve(),'rollback',
 read()+reserve()+"""do $$begin if (select count(*) from gridex_missing_values.delivery)<>1 then
   raise exception 'expected_one_pending';end if;end$$;rollback;begin;""",None)
state(0)
# After a holder commits, the second writer must re-read and refuse before issuing another reservation.
race('committed holder',read()+reserve(),'commit',read()+reserve(),'missing_values_existing_or_uncertain_step')
state(1)
deny('same channel after commit',why='missing_values_existing_or_uncertain_step')
deny('alternate channel after commit',attempt=read('e73'),why='missing_values_existing_or_uncertain_step')
deny('reminder without confirmed outcome',attempt=read('reminder'),why='missing_values_existing_or_uncertain_step')
state(1)
assert query("select bool_and(operation_key="+lit(expected['caseNumber']+'/email')+" and step='email') from gridex_missing_values.delivery;")=='t'
for role in ('anon','authenticated','service_role'):
 assert query("select not bool_or(has_function_privilege("+lit(role)+",oid,'EXECUTE')) from pg_proc where pronamespace='gridex_missing_values'::regnamespace and proname in ('locked_inquiry_v2','lock_facility_v2');")=='t'
print('PASS one pending only, zero delivery timestamps, zero receipts, no API access')
