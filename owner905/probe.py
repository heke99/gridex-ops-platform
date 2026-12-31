"""Private owner905 projection probe on exact mail901 using its small synthetic schema."""
from contextlib import contextmanager
from pathlib import Path
import fcntl, hashlib, json, os, re, socket, subprocess as sp, sys, tempfile, time

here = Path(__file__).resolve().parent
pg = Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
source = here.parent/"mail901"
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

sha='c94102dbb9bedaa003393bbbbac22a09552b9bb14d4ccd9d29ee8a0df885e5b9'
migration=checked(source/'supabase/migrations/20270120679255_first_mail_gate.sql',sha)
test=checked(source/'__tests__/first-mail-gate.test.ts','45f8817b5b8936ace7140ffd5e707f6818b8e1cd49f8d18e6ff3fc87321fbec9')
def uid(n): return '00000000-0000-4000-8000-%012d'%n
company,owner,binding=uid(1),uid(3),uid(4)
z03=checked(source/'supabase/migrations/20270120679209_first_z03_owner_consent.sql','129968c6fb2006bddaf1086614c3d6c7a94277082ed8b6dd8e7f70ddf688da34')
part=z03.split('-- Keep automation preferences')[0]
assert 'create function gridex_first_z03.current_owner_v1' in part and 'first_z03_close_assignment' in part
schema=test.split('beforeAll(async () => {\n  await db.exec(`\n',1)[1].split("${readFileSync('supabase/migrations/20270120679255_",1)[0]
schema=re.sub(r'\$\{readFileSync\(.+?79209_.+?\}',lambda _: part,schema)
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

TARGET='fecee102e2314089b6283ea7cdc66a908c2eb544f60afd05b5a8e0e98d902039'
FIXTURE='cadc65c101cbd333faa698275097d4cb8d3d704857044af4110f72aa037eaeea'

def read_only(a,b):
    a(checked(here/'fixture.sql',FIXTURE))
    a(checked(here/'candidate.sql','6d2433111788cfaaa6de771314d20127d8eb0e84e5437fa9760e7d731bfd894b'))
    for s in [a,b]:
        s("set fixture.claim='authenticated';set fixture.active='true';")
    # Hash only inside the private test. No recipient is written to a log.
    unchanged="""select sha256(convert_to(concat_ws('|',
      (select jsonb_agg(t order by t.id) from tenant_email_outbox t),
      (select jsonb_agg(m order by m.id) from manual_email_outbox m),
      (select jsonb_agg(d) from gridex_first_mail.decisions d),
      (select jsonb_agg(z) from gridex_first_z03.decisions z),
      (select jsonb_agg(g) from gridex_first_z03.owner_bindings g)),'UTF8'));"""
    pid_b=int(b.one('select pg_backend_pid();'))
    original=a.one(unchanged)
    a(checked(here/'owner-mail-preview.sql',TARGET))
    fn='gridex_first_mail.owner_mail_preview_v1'
    sig=fn+'(uuid,uuid,uuid,uuid,uuid,text,uuid,uuid,uuid)'
    for r in ['anon','authenticated','service_role']:
        assert a.one(f"select has_function_privilege('{r}','{sig}','execute');")=='f'
    print('No public or application grant PASS')
    base=[company,owner,binding,uid(101),uid(9),'customer_email',uid(501),None,None]
    manual=[company,owner,binding,uid(101),uid(9),'manual_email',uid(503),uid(12),uid(11)]
    def query(args):
        return fn+'('+','.join('null' if x is None else "'"+x+"'" for x in args)+')'
    def masked(args): return 'select '+query(args)+' is null;'
    def proof(s,args):
        q=query(args)
        result=s.one('select '+q+';')
        data=json.loads(result)
        ch=args[5]
        review=json.loads(s.one(f"select public.gridex_review_first_mail_v1('{company}','{ch}','{args[6]}');"))
        assert set(review)=={'basis','binding'}
        assert data==dict(address='recipient@example.invalid' if args is base else 'owner@example.invalid',
            id=args[6],bindingId=review['binding'],basis=review['basis'],channel=ch,
            purpose='contract.signature_requested' if args is base else 'facility_identifier_lookup')
        assert review['binding']==binding and re.fullmatch('[a-f0-9]{64}',review['basis'])
        return review['basis']
    stop=0
    mut=0
    for args in [base,manual]:
        token=proof(a,args)
        for index in range(len(args)):
            bad=args.copy()
            bad[index]='unknown' if index==5 else uid(997)
            assert a.one(masked(bad))=='t',index
            stop+=1
        table='tenant_email_outbox' if args is base else 'manual_email_outbox'
        for change in [
            "set local fixture.active='false'", "set local fixture.claim='service_role'",
            f"set local app.actor='{uid(22)}'",
            "update company_memberships set is_active=false",
            "update company_memberships set is_active=false;update company_memberships set is_active=true",
            "update ediel_production_state set configuration_snapshot_id=gen_random_uuid()",
            "update ediel_production_state set readiness_check_id=gen_random_uuid()",
            "update gridex_first_z03.owner_bindings set revoked_at=now()",
            "update gridex_first_z03.owner_bindings set require_platform_owner=false",
            "update companies set is_paused=true","update companies set outbound_frozen=true",
            f"update companies set outbound_frozen_channels=array['{args[5]}']",
            "update platform_outbound_state set globally_frozen=true",
            f"update platform_outbound_state set frozen_channels=array['{args[5]}']",
            f"update {table} set status='sent'",f"update {table} set attempts=1",
            f"update {table} set sent_at=now()",f"update {table} set provider_message_id='synthetic'",
            f"update {table} set delivery_uncertain_at=now()",f"update {table} set to_email='wrong@example.invalid'",
            f"update {table} set to_email=upper(to_email)",
            f"insert into gridex_first_mail.decisions(company_id,channel,purpose,outbox_id,actor_id,binding_id,basis) values('{company}','{args[5]}','{'contract.signature_requested' if args is base else 'facility_identifier_lookup'}','{args[6]}','{owner}','{binding}',sha256('synthetic'))"
        ]+([
            "update customers set email='different@example.invalid'","update customers set email=upper(email)",
            f"update tenant_email_outbox set customer_id='{uid(23)}'",
            "update tenant_email_outbox set communication_log_id=gen_random_uuid()",
            "update tenant_email_outbox set email_type='password_reset'",
            "update tenant_email_outbox set lock_token=gen_random_uuid()"
        ] if args is base else [
            "update manual_email_outbox set actual_recipient_email='wrong@example.invalid'",
            "update manual_email_outbox set external_delivery=false",
            "update manual_email_outbox set recipient_resolution=recipient_resolution-'selected_to_email'",
            "update grid_owner_information_requests set recipient_email='wrong@example.invalid'",
            "update grid_owner_information_requests set request_type='metering_values_request'",
            "update grid_owner_information_requests set recipient_verified_at=null",
            "update grid_owner_information_requests set recipient_contact_channel_id=gen_random_uuid()",
            "update grid_owner_contact_channels set is_verified=false","update grid_owner_contact_channels set is_enabled=false",
            "update grid_owner_contact_channels set channel_type='power_of_attorney'",
            "update grid_owner_contact_channels set email='old@example.invalid'",
            "insert into gridex_ediel_readiness.manual_contact_technical_addresses_v1 values('owner@example.invalid')",
            "insert into grid_owner_contact_channels select gen_random_uuid(),company_id,grid_owner_id,channel_type,email,source,is_enabled,is_verified,verified_at from grid_owner_contact_channels",
            f"insert into grid_owner_contact_channels select gen_random_uuid(),'{company}',grid_owner_id,channel_type,'override@example.invalid',source,true,true,now() from grid_owner_contact_channels",
        ]):
            a('begin;'+change+';')
            assert a.one(masked(args))=='t',(args[5],stop)
            a('rollback;')
            stop+=1
        # A stale review cannot describe the current body or another recipient.
        a(f"begin;update {table} set subject='OTHER';")
        assert proof(a,args)!=token
        a('rollback;')
        assert proof(a,args)==token
        # Existing owner, queue, cutover and recipient evidence must remain
        # locked until the trusted server has collected the matching projection.
        for change in [
            'update company_memberships set is_active=false',
            'update companies set is_paused=true',
            'update ediel_production_state set readiness_check_id=gen_random_uuid()',
            'update gridex_first_z03.owner_bindings set revoked_at=now()',
            f"update {table} set to_email='wrong@example.invalid'",
            'update platform_outbound_state set globally_frozen=true',
            "update customers set email='old@example.invalid'"
        ]+([] if args is base else [
            'update grid_owner_contact_channels set is_verified=false',
            'update grid_owner_information_requests set recipient_email=null'
        ]):
            a('begin;')
            assert proof(a,args)==token
            b.start("begin;"+change+";")
            await_lock(a,pid_b)
            a("rollback;");b.finish();b('rollback;')
            mut+=1
            b('begin;'+change+';')
            assert a.one(masked(args))=='t'
            b('rollback;')
            mut+=1
    a('begin;update tenant_email_outbox set email_type=\'contract.confirmation_sent\';')
    assert a.one(f"select {query(base)}->>'purpose';")=='contract.confirmation_sent'
    a('rollback;')
    for index,value in [(0,uid(2)),(4,uid(23)),(6,uid(502))]:
        bad=base.copy();bad[index]=value
        assert a.one(masked(bad))=='t'
        stop+=1
    assert a.one(unchanged)==original
    print('Three allowed purposes and original authenticated review digest PASS')
    print('Identity, appointment, company, cutover, queue, freeze, address and existing decision holds PASS',stop)
    print('Observed waits and NOWAIT nondisclosure PASS',mut)
    print('Queue, owner bindings, Z03 and mail decisions unchanged PASS')

os.umask(0o077)
with open('/tmp/gridex-heavy820.lock','a') as lock:
    fcntl.flock(lock,fcntl.LOCK_EX)
    started=time.monotonic()
    with tempfile.TemporaryDirectory(prefix='ownerpg905-',dir='/dev/shm') as tmp:
        env.update(HOME=tmp,TMPDIR=tmp)
        def run(*cmd): sp.run(cmd,check=True,env=env,cwd=tmp,stdout=sp.DEVNULL,timeout=12)
        run(pg/'initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','fixture')
        options="-h '' -p 55889 -k "+tmp+" -F -c shared_buffers=8MB -c max_connections=8 -c log_min_error_statement=panic"
        try:
            run(pg/'pg_ctl','-D','data','-l','server.log','-w','-o',options,'start')
            with session(tmp) as a, session(tmp) as b:
                assert a.one('select pg_backend_pid();')!=b.one('select pg_backend_pid();')
                print('PostgreSQL',a.one('show server_version;'),'local AF_UNIX two backends, SQL SHA-256',sha)
                a(schema)
                a(migration)
                read_only(a,b)
        finally:
            if (Path(tmp)/'data/postmaster.pid').exists():
                run(pg/'pg_ctl','-D','data','-m','fast','-w','stop')
    print('PASS synthetic rows only, cluster disposed, duration %.2fs'%(time.monotonic()-started))
