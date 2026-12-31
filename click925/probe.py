"""Private PG17 concurrency probe on exact mail901, using its small synthetic schema."""
from contextlib import contextmanager
from pathlib import Path
import fcntl, hashlib, json, os, re, socket, subprocess as sp, sys, tempfile, time

here = Path(__file__).resolve().parent
pg = Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
source = here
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

owner='00000000-0000-4000-8000-000000000003'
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
        assert len(rows)==1,len(rows)
        return rows[0]

@contextmanager
def session(tmp,name='postgres'):
    assert name in ['postgres','race1','race2','race3','template1']
    args=[pg/'psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55889','-U','fixture','-d',name]
    with sp.Popen(args,cwd=tmp,env=env,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE,text=True) as p:
        s=Connection(p)
        try:
            s("set statement_timeout='5s'; set lock_timeout='3s'; set idle_in_transaction_session_timeout='8s';")
            assert s.one(f"""select current_user='fixture' and current_database()='{name}'
              and inet_server_addr() is null and current_setting('listen_addresses')=''
              and current_setting('data_directory')='{tmp}/data'
              and current_setting('server_version_num')::integer between 170000 and 179999;""")=='t'
            s(f"set app.actor='{owner}';")
            yield s
        finally:
            p.stdin.close()
            p.wait(timeout=6)
            if p.returncode: print('fixture ended',p.returncode,file=sys.stderr)

def await_lock(a,pid_b):
    deadline=time.monotonic()+2
    while time.monotonic()<deadline:
        if a.one(f'select pg_backend_pid()=any(pg_blocking_pids({pid_b}));')=='t': return
        time.sleep(0.01)
    raise RuntimeError('second session never waited for first')

os.umask(0o077)
with open('/tmp/gridex-heavy820.lock','a') as lock:
    fcntl.flock(lock,fcntl.LOCK_EX)
    started=time.monotonic()
    with tempfile.TemporaryDirectory(prefix='c925-',dir=here) as tmp:
        env.update(HOME=tmp,TMPDIR=tmp)
        def run(*cmd): sp.run(cmd,check=True,env=env,cwd=tmp,stdout=sp.DEVNULL,timeout=12)
        run(pg/'initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','fixture')
        options="-h '' -p 55889 -k "+tmp+" -F -c shared_buffers=8MB -c max_connections=8 -c log_min_error_statement=panic"
        try:
            run(pg/'pg_ctl','-D','data','-l','server.log','-w','-o',options,'start')
            with session(tmp) as a, session(tmp) as b:
                assert a.one('select pg_backend_pid();')!=b.one('select pg_backend_pid();')
                node='/workspace/gridex-kontroll/runtime/node_modules/node/bin/node'
                data=json.loads(sp.check_output([node,'payload.cjs'],cwd=here,env=env,timeout=25))
                print('Prepared four synthetic independent commands using app code, IP disabled.')
                def lit(v):
                    if v is None:return 'NULL'
                    return "'"+(v if isinstance(v,str) else json.dumps(v)).replace("'","''")+"'"
                for batch in data['parts']:
                    a(batch.strip().rstrip(';')+';')
                a('commit;')
                first,second,automatic,other_auto=[r['params'] for r in data['values']]
                template=data['values'][0]['template']
                assert template
                a('insert into company_email_templates select * from jsonb_populate_record(null::company_email_templates,'+lit(template)+');')
                import shutil
                assert shutil.disk_usage(tmp).free>48*1024*1024
            with session(tmp,'template1') as manager:
                for n in (1,2,3):manager('create database race'+str(n)+' template postgres strategy file_copy;')
            for i,(l,r) in enumerate([(first,second),(automatic,other_auto),(first,automatic),(automatic,first)]):
              name=['postgres','race1','race2','race3'][i]
              with session(tmp,name) as a,session(tmp,name) as b:
                for session0 in [a,b]:
                    session0("set fixture.active='true';set fixture.claim='authenticated';")
                def cmd(row):
                    assert all(re.fullmatch('p_[a-z_]+',k) for k in row)
                    row['p_mail']['template_id']=template['id']
                    row['p_mail']['template_updated_at']=template['updated_at']
                    return "select public.gridex_queue_customer_contract_signature_command_v1("+','.join(k+'=>'+lit(v) for k,v in row.items())+");"
                assert first['p_command_id']==second['p_command_id']
                pid=int(b.one('select pg_backend_pid();'))
                def counts(n):
                    for t in ['customer_contract_signature_requests','communication_logs','tenant_email_outbox']:
                        assert a.one('select count(*) from '+t+';')==str(n)
                    assert a.one('select count(*) from gridex_first_mail.decisions;')=='0'
                    assert a.one('select count(*) from tenant_email_outbox where sent_at is not null or attempts<>0 or provider_message_id is not null;')=='0'
                counts(0)
                a('begin;set local role service_role;')
                current=json.loads(a.one(cmd(l)))
                assert current['replayed'] is False
                b('begin;set local role service_role;')
                same=l['p_command_id']==r['p_command_id']
                b.start(cmd(r),'00000' if same else '23514')
                await_lock(a,pid)
                a('commit;')
                other=b.finish()
                if same:
                    twin=json.loads(other[0]);assert twin['replayed'] is True and twin['communication_log_id']==current['communication_log_id']
                    b('commit;')
                else:b('rollback;')
                counts(1)
                a('begin;set local role service_role;')
                retry=json.loads(a.one(cmd(l)))
                assert retry['replayed'] is True and retry['communication_log_id']==current['communication_log_id'] and retry['request']==current['request']
                a('commit;')
                counts(1)
                assert a.one('''select count(*) from customer_contract_signature_requests r join communication_logs c on c.id::text=r.metadata->>'signature_command_log_id' join tenant_email_outbox t on t.communication_log_id=c.id
                     where t.id::text=r.metadata->>'signature_command_outbox_id' and c.metadata->>'signature_request_id'=r.id::text
                     and c.contract_id=r.customer_contract_id and r.company_id=c.company_id and c.company_id=t.company_id
                     and t.customer_id=r.customer_id and c.customer_id=r.customer_id and c.sent_at is null and c.provider_message_id is null;''')=='1'
                print('Race',i+1,'second waited,', 'same receipt' if same else 'stale command held','retry returned same record, 1 request + 1 log + 1 outbox, 0 delivery attempts.')
        finally:
            run(pg/'pg_ctl','-D','data','-m','fast','-w','stop')
