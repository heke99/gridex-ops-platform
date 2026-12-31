"""Private PG17 concurrency probe on exact mail889, using its small synthetic schema."""
from contextlib import contextmanager
from pathlib import Path
import fcntl, hashlib, json, os, re, socket, subprocess as sp, sys, tempfile, time

here = Path(__file__).resolve().parent
pg = Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
source = here.parent/'mail889'
def checked(path, expected):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f'wrong SHA-256 for {path.name}')
    return data.decode('utf8')

env = dict(PATH='/usr/bin:/bin', LANG='C.UTF-8', TZ='UTC', HOME=str(here), PGCONNECT_TIMEOUT='2')
if not __debug__ or os.getuid() == 0 or here != Path.cwd():
    raise SystemExit('working directory or actor mismatch')
if sys.argv[1:] != ['--private']:
    fence=here.parent/'pilot701/offline.py'
    checked(fence,'7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9')
    os.execve(sys.executable,[sys.executable,'-IB',str(fence),sys.executable,'-IB',str(here/'probe.py'),'--private'],env)
for family in (socket.AF_INET,socket.AF_INET6):
    try: socket.socket(family)
    except PermissionError: pass
    else: raise SystemExit('offline boundary required')

sha='3aa13ad83d7e4b6d44cc9d190fac74ebf1f2c86f1849f5e8503a80bb25d82c25'
migration=checked(source/'supabase/migrations/20270120679255_first_mail_gate.sql',sha)
test=checked(source/'__tests__/first-mail-gate.test.ts','c71102522ea8a8ff504b1707a33f080a1e1420287b574c201c555094674ccda8')
def uid(n): return '00000000-0000-4000-8000-%012d'%n
company,owner,binding=uid(1),uid(3),uid(4)
schema=test.split('beforeAll(async () => {\n  await db.exec(`\n',1)[1].split('${readFileSync(',1)[0]
for k,v in dict(company=company,owner=owner,binding=binding).items():
    schema=schema.replace('${'+k+'}',v)
schema=re.sub(r'\$\{uuid\((\d+)\)\}',lambda m:uid(int(m[1])),schema)
assert '${' not in schema and 'create role service_role' in schema
def digest(parts):
    return hashlib.sha256(json.dumps(parts,separators=(',',':')).encode()).hexdigest()

class Connection:
    def __init__(self, process):
        self.p=process
    def start(self,sql,expected='00000'):
        self.expect=expected
        self.p.stdin.write(("\\set ON_ERROR_STOP 0\n" if expected!='00000' else '')+
             sql.strip()+"\n\\echo _done_ :SQLSTATE\n\\set ON_ERROR_STOP 1\n")
        self.p.stdin.flush()
    def finish(self):
        rows=[]
        for line in self.p.stdout:
            s=line.strip()
            if s.startswith('_done_'):
                assert s=='_done_ '+self.expect,(s,self.expect)
                return rows
            rows.append(s)
        raise RuntimeError('psql ended early')
    def __call__(self,sql,expected='00000'):
        self.start(sql,expected)
        return self.finish()
    def one(self,sql):
        rows=self(sql)
        assert len(rows)==1,rows
        return rows[0]

@contextmanager
def session(tmp):
    args=[pg/'psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55889','-U','fixture','-d','postgres']
    with sp.Popen(args,cwd=tmp,env=env,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE,text=True) as p:
        s=Connection(p)
        try:
            s("set statement_timeout='5s'; set lock_timeout='3s'; set idle_in_transaction_session_timeout='8s';")
            assert s.one(f"""select current_user='fixture' and current_database()='postgres'
              and inet_server_addr() is null and current_setting('listen_addresses')=''
              and current_setting('data_directory')='{tmp}/data'
              and current_setting('server_version_num')::integer between 170000 and 179999;""")=='t'
            s(f"set app.actor='{owner}';")
            yield s
        finally:
            p.stdin.close()
            p.wait(timeout=6)
            if p.returncode: print(p.stderr.read()[-600:],file=sys.stderr)

def await_lock(a,pid_b):
    deadline=time.monotonic()+2
    while time.monotonic()<deadline:
        if a.one(f'select pg_backend_pid()=any(pg_blocking_pids({pid_b}));')=='t': return
        time.sleep(0.01)
    raise RuntimeError('second session never waited for first')

def probe(a,b,manual,scenario):
    ch='manual_email' if manual else 'customer_email'
    table='manual_email_outbox' if manual else 'tenant_email_outbox'
    modes=['concurrent','insert_first','receipt_uncommitted','before_trigger','after_trigger']
    kind=(['facility_identifier_lookup','metering_values_request','grid_area_confirmation',
           'metering_point_lookup','facility_lookup'] if manual else
          ['contract.confirmation_sent','contract.signature_requested','contract.completion_reminder',
           'contract.application_received','contract.power_of_attorney_required'])[scenario]
    def mid(n): return uid(scenario*1000+n)
    if manual and scenario:
        a(f"insert into grid_owner_information_requests(id,company_id,grid_owner_id,request_type) values('{mid(10)}','{company}','{uid(11)}','{kind}');")
    scope=digest([mid(10),uid(11),uid(9),uid(12),kind,None]) if manual else None
    content=digest(['to@example.invalid','from@example.invalid',None,'Probe','<p>Probe</p>',None])
    shared="'to@example.invalid','from@example.invalid','Probe','<p>Probe</p>','[]'"
    def queue(n):
        base=f"insert into {table} values('{mid(n)}','{company}','queued',"
        return base+(shared+f",null,null,null,null,'to@example.invalid',true,'{mid(10)}');" if manual else
                     f"'{kind}',"+shared+",null,null,null,null);")
    def claim(n):
        lock=("status='sending',locked_by=" if manual else "status='processing',lock_token=")
        return f"update {table} set {lock}'{mid(n+100)}' where id='{mid(n)}';"
    def receipt(n):
        return f"update {table} set status='sent',sent_at=now(),provider_message_id='synthetic-receipt' where id='{mid(n)}';"
    def args(n):
        return f"'{company}','{ch}','{mid(n)}'"
    def transport(n):
        sc=f"'{scope}'" if scope else 'null'
        return f"select public.gridex_first_mail_transport_v1({args(n)},'{mid(n+100)}','{content}',{sc});"
    def review(s,n):
        return s.one(f"select public.gridex_review_first_mail_v1({args(n)})->>'basis';")
    def confirm(n,h):
        return f"select public.gridex_confirm_first_mail_v1({args(n)},'{binding}','{h}',true);"
    tally=f"select count(*) from gridex_first_mail.decisions where channel='{ch}' and purpose='{kind}'"
    pid_b=int(b.one('select pg_backend_pid();'))
    a(queue(20)+queue(21))
    a('set role authenticated;')
    b('set role authenticated;')
    h=review(a,20)
    g=review(b,21)
    assert h==review(b,20) and h!=g
    a('begin;')
    assert a.one(confirm(20,h))=='t'
    b(confirm(20,h),'55P03') # Same row NOWAIT.
    b.start(confirm(21,g),'23505') # Other row, same type, unique approval.
    await_lock(a,pid_b)
    a('commit;')
    b.finish()
    assert b.one(confirm(20,h))=='t' # Replayed click, same approval.
    a('reset role;')
    assert a.one(tally+';')=='1'
    a(claim(20)+'set role service_role;')
    b('set role service_role;')
    a('begin;')
    assert a.one(transport(20))=='allowed'
    b(transport(20),'55P03')
    a('commit;')
    assert b.one(transport(20))=='mail_delivery_unverified'
    b(claim(21))
    assert b.one(transport(21))=='first_mail_owner_consent_required'
    b('reset role;')
    assert b.one(tally+' and accepted_at is not null;')=='0'
    b('begin; set role service_role;')
    if scenario==0:
        a('begin;'+receipt(20))
        b(queue(22))
        a('commit;')
    else:
        a('reset role; begin;')
        if scenario in (1,2):
            # Delay lookup of the receipt at the decision table.
            a('lock table gridex_first_mail.decisions in access exclusive mode;')
        else:
            # Synthetic delay before or after a genuine row insert.
            a('select pg_advisory_xact_lock(889);')
            b("set local probe.wait='"+modes[scenario]+"';")
        a('set role service_role;')
        if scenario==2: a(receipt(20))
        b.start(queue(22))
        await_lock(a,pid_b)
        if scenario!=2: a(receipt(20))
        a('commit;')
        b.finish()
    b('commit;reset role;')
    assert b.one(tally+' and accepted_at is not null;')=='1'
    b('set role service_role;'+queue(23))
    assert b.one(f"select id from {table} where id in ('{mid(21)}','{mid(22)}','{mid(23)}') and first_mail_receipt_stamp is not null;")==mid(23), (ch,modes[scenario],'stamp')
    b(f"update {table} set first_mail_receipt_stamp=(select first_mail_receipt_stamp from {table} where id='{mid(23)}') where id='{mid(22)}';")
    # Attempt to transfer a new receipt via ON CONFLICT as well.
    b(queue(22)[:-1]+" on conflict(id) do update set first_mail_receipt_stamp=excluded.first_mail_receipt_stamp;")
    assert b.one(f"select first_mail_receipt_stamp is null from {table} where id='{mid(22)}';")=='t'
    b(claim(22)+claim(23))
    for n in (21,22): assert b.one(transport(n))=='mail_delivery_unverified',(ch,modes[scenario],n)
    assert b.one(transport(23))=='allowed'
    a('reset role;')
    b('reset role;')
    print(ch,modes[scenario],'PASS')

os.umask(0o077)
with open('/tmp/gridex-heavy820.lock','a') as lock:
    fcntl.flock(lock,fcntl.LOCK_EX)
    started=time.monotonic()
    with tempfile.TemporaryDirectory(prefix='mailpg889-',dir='/dev/shm') as tmp:
        env.update(HOME=tmp,TMPDIR=tmp)
        def run(*cmd): sp.run(cmd,check=True,env=env,cwd=tmp,stdout=sp.DEVNULL,timeout=12)
        run(pg/'initdb','-D','data','--no-sync','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','fixture')
        options="-h '' -p 55889 -k "+tmp+" -F -c shared_buffers=8MB -c max_connections=8 -c log_min_error_statement=panic"
        try:
            run(pg/'pg_ctl','-D','data','-l','server.log','-w','-o',options,'start')
            with session(tmp) as a, session(tmp) as b:
                assert a.one('select pg_backend_pid();')!=b.one('select pg_backend_pid();')
                print('PostgreSQL',a.one('show server_version;'),'local AF_UNIX two backends, SQL SHA-256',sha)
                a(schema)
                a("update customers set email='to@example.invalid';")
                a(migration)
                assert a.one('select count(*) from gridex_first_mail.decisions;')=='0'
                a('grant insert on public.tenant_email_outbox, public.manual_email_outbox to service_role;')
                a("""create function public.simulate_wait() returns trigger language plpgsql as $$
                 begin
                   if current_setting('probe.wait',true)=lower(tg_when)||'_trigger' then
                     perform pg_advisory_xact_lock(889);
                   end if;
                   return new;
                 end $$;""")
                for table in ('tenant_email_outbox','manual_email_outbox'):
                    for event in ('before','after'):
                        a(f"create trigger a_wait_{event} {event} insert on {table} for each row execute function public.simulate_wait();")
                for scenario in range(5):
                    for manual in (False,True): probe(a,b,manual,scenario)
                assert a.one('select count(*) from gridex_first_mail.decisions where accepted_at is not null;')=='10'
                print('Every pair: one decision, competing row 23505, worker 55P03, duplicate/old/overlap/upsert held, post-commit permitted')
        finally:
            if (Path(tmp)/'data/postmaster.pid').exists():
                run(pg/'pg_ctl','-D','data','-m','fast','-w','stop')
    print('PASS synthetic rows only, cluster disposed, duration %.2fs'%(time.monotonic()-started))
