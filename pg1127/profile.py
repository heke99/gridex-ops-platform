"""Local-only command. No source other than fake1003. Never connect to an existing cluster."""
import os,sys,hashlib,subprocess as sp,socket,fcntl,tempfile,json,time,re,shutil,base64,datetime
import xml.etree.ElementTree as ET
from pathlib import Path
from collections import Counter
assert os.getuid()!=0 and __debug__ and not any(k.startswith('PG') for k in os.environ)
os.umask(0o077)
area=Path(__file__).parent.resolve()
j=area.parent
assert area==Path('/workspace/gridex-kontroll/las337/pg1127')
repo=Path('/tmp/gridex-maintenance870')
pg=Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin')
for fam in [socket.AF_INET,socket.AF_INET6]:
    try:socket.socket(fam)
    except PermissionError:pass
    else:raise SystemExit('IP socket access must be disabled')
sha=lambda data:hashlib.sha256(data).hexdigest()
def log(*a):print(*a,flush=True)
def pin(f,h):
    b=f.read_bytes()
    assert sha(b)==h, f.name
    return b
def literal(x):return "'"+x.replace("'","''")+"'"
def doc(x):return literal(json.dumps(x,separators=(',',':'),ensure_ascii=False))
pin(j/'registry982/load.cjs','eee5d2e5aaa924e85f5235c43961c444d552f466475025c8da8ffc53b24f7714')
pin(repo/'supabase/schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')

opts=pin(j/'pg1029/params','21a0bbdc390a9930307b88afcc7eb3f94c818c8947c87c976ce6c7d26663b678').decode().split()
assert len(opts)==6
opts+=['batch1045/20270120679276_registry_review_owner_history.sql@f4fc2e90130c044f0f07430c15c3eff232d2c158cd4c55141f6ba52c84c77fc8']
patches=[]
for opt in opts:
    assert re.fullmatch(r'[A-Za-z0-9_-]+/[A-Za-z0-9._-]+\.sql@[0-9a-f]{64}',opt)
    name,h=opt.split('@')
    path=j/name
    assert path.resolve()==path and path.is_file()
    text=pin(path,h).decode()
    assert not re.search(r'(?m)^\s*\\',text)
    patches.append((name,text))
    log('Pinned local SQL',name,h)
def js(name,inp=''):
    p=sp.run(['node',name],cwd=repo,input=inp.encode(),capture_output=True,timeout=60,env=dict(os.environ,NODE_PATH=str(repo/'node_modules')))
    if p.returncode:
        log(name.name,'error',p.stderr.decode()[:500]);raise RuntimeError('local JS check failed')
    return p.stdout.decode()
def image(tables):
    return 'select '+','.join("(select encode(sha256(convert_to(coalesce(string_agg(h,',' order by h),''),'UTF8')),'hex') from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h from "+t+" t) z)" for t in tables)+';'
def counts(tables):return 'select '+','.join('(select count(*) from '+t+')' for t in tables)+';'
register=['public.'+t for t in 'platform_market_actors platform_actor_identifiers platform_actor_aliases platform_actor_roles platform_actor_routes platform_actor_certificates grid_owners platform_actor_import_runs'.split()]
queues=['public.'+t for t in 'ediel_outbox ediel_messages manual_email_outbox tenant_email_outbox canonical_event_outbox event_outbox'.split()]
proofs=['gridex_registry_import.'+t for t in 'xml_previews write_previews xml_file_decisions write_decisions batches electricity_sources'.split()]
lock=open('/tmp/gridex-heavy820.lock','a');fcntl.flock(lock,fcntl.LOCK_EX)
stat=dict(z.split() for z in Path('/sys/fs/cgroup/memory.stat').read_text().splitlines())
assert int(Path('/sys/fs/cgroup/memory.max').read_text())-sum(int(stat[k]) for k in ['anon','kernel','shmem'])>1750*1024**2
assert shutil.disk_usage('/dev/shm').free>500*1024**2
with tempfile.TemporaryDirectory(prefix='c1007-',dir='/dev/shm') as tmp:
    def ctl(*a):sp.run([pg/a[0],*a[1:]],cwd=tmp,check=True,stdout=sp.DEVNULL,timeout=20)
    ctl('initdb','-D','data','--no-sync','--wal-segsize=1','--auth-local=trust','--auth-host=reject','--locale=C','--encoding=UTF8','-U','postgres')
    db='postgres'
    def query(label,sql):
        cmd=[pg/'psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',tmp,'-p','55007','-U','postgres','-d',db]
        started=time.monotonic()
        work=sp.run(cmd,cwd=tmp,capture_output=True,input=("SET client_min_messages=error;SET statement_timeout='240s';\n"+sql).encode(),timeout=300)
        log(label,round(time.monotonic()-started,3),'seconds')
        if work.returncode:
            err=work.stderr.decode(errors='replace')
            first=next((x for x in err.splitlines() if 'ERROR:' in x),'')
            log('failed',label,first[:170],re.findall(r'function ([a-z0-9_.]+)\([^\n]*?\) line ([0-9]+)',err)[:10])
            raise RuntimeError(label)
        return work.stdout.decode().strip()
    def invariant(label,expected='0|0|0|0|0|0'):
        queue=query(label+' queues and auto',counts(queues+['public.platform_actor_routes where auto_send_allowed']))
        assert queue=='0|0|0|0|0|0|0',queue
        result=query(label+' registry receipts',counts(proofs))
        log(label,'counts',result,'queues and auto zero')
        assert result==expected,(result,expected)
    try:
        ctl('pg_ctl','-D','data','-l','server.log','-w','-o',"-h '' -p 55007 -k "+tmp+" -F -c shared_buffers=32MB -c shared_preload_libraries=pg_stat_statements -c pg_stat_statements.track=top -c max_parallel_workers_per_gather=1 -c work_mem=3500kB -c pg_stat_statements.track_planning=off -c max_connections=6 -c log_min_error_statement=panic -c log_min_messages=panic -c jit=off",'start')
        assert query('local',"SELECT current_setting('server_version_num')::int/10000=17 AND current_setting('listen_addresses')='' AND inet_server_addr() IS NULL AND current_setting('data_directory')="+literal(tmp+'/data')+";")=='t'
        initial=js(j/'registry982/load.cjs')
        for src,expected in [('create role anon;', 'create role anon nologin noinherit;'), ('create role authenticated;', 'create role authenticated nologin noinherit;'), ('create role service_role;', 'create role service_role nologin noinherit bypassrls;'), ('create schema auth;', 'create schema auth;\ngrant usage on schema auth to anon, authenticated, service_role, postgres;'), ('create schema storage;', 'create schema storage;\ngrant usage on schema storage to anon, authenticated, service_role, postgres;')]:
            assert initial.count(src)==1,src
            initial=initial.replace(src,expected)
        query('schema',initial)
        log('New IP-disabled synthetic cluster with repo bootstrap profile 899d8cf3072bff1aacb54e7bbb50b56191b85162')
        preflight=query('migration prerequisites',pin(j/'verify1040/preflight.sql','a8c73dd6862e69317a69a22465781c9bed913c99d804c8388473664effb345af').decode())
        log('preflight',preflight)
        assert [x.split('|')[1:4] for x in preflight.splitlines()]==[['9','0','0'],['16','0','0']]
        assert query('same checked O6.3 view and grants',pin(j/'active1044/preflight.sql','3b0dcc06460a18ef1a5bcf617e1b21681d447499650bde3a881f16a505d4879c').decode())=='9360|3d20f5cfe8a48b1c3eea8379c73e0f1ea69e9e861936e1165886744b2f63c35d|{security_invoker=true}|t'
        for label,text in patches:
            answer=query('install '+label,text)
        expected_bodies=[x.split('\t') for x in (j/'batch1045/defs.tsv').read_text().splitlines()]
        assert len(expected_bodies)==19
        bodies=query('compare private SQL with previous snapshots', '''SELECT p.proname,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.pronamespace='gridex_registry_import'::regnamespace and p.proname=any(array['''+','.join(literal(x[0]) for x in expected_bodies)+''']) order by 1;''')
        assert [x.split('|') for x in bodies.splitlines()]==expected_bodies
        receipt=json.loads(query('owner identities and ACL',pin(j/'batch1045/scripts/sql/ediel-registry-owner-baseline.sql','6fd800690ce038c9bcb0ee20ac9341fc79346b6ecf50937ef64353709f170d6e').decode()))
        assert receipt==dict(pgMajor=17,readOnly=True,privateFunctions=19,entryPoints=3,xmlCases=12,identityCases=11,roleCases=14)
        log('PASS owner identities and ACL',receipt)
        query('profiling', 'CREATE SCHEMA offline_measure; CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA offline_measure;')
        assert query('same settings', "select current_setting('pg_stat_statements.track'),current_setting('pg_stat_statements.track_planning'),current_setting('jit'),current_setting('track_functions'),current_setting('work_mem'),current_setting('max_parallel_workers_per_gather')")=='top|off|off|none|3500kB|1'
        register_before=query('A prior queues',counts(queues))
        assert register_before=='0|0|0|0|0|0'
        migrations=pin(j/'renumber1033/params','ed373153b33abc6111d05a86e50716e0d321fb97218002d0868782ee7c0c7564').decode().split()
        assert len(migrations)==19
        for n,migration in enumerate(migrations,79277):
            full,h=migration.split('@')
            assert re.fullmatch('renumber1033/202701206'+str(n)+'_[a-z0-9_]+[.]sql',full),full
            patch=pin(j/full,h).decode()
            assert not re.search(r'(?m)^\s*\\',patch)
            query('package A local only '+str(n),patch)
        assert query('A after queues',counts(queues))==register_before
        log('PASS 19 package A migrations on top of full registry stack, queues empty')

        sources=[]
        for file,expected in [('pre', '1284c28061263a1cee5a1bae2bac8c21346daac944061f4bd04db525f52457e5'), ('forward', '2a5f7581fcfba55c467d5066f6ca1262fc174f258aaffc5c9d0b3b6aa688b206'), ('post', 'b1e7c91a84d52ca177d34cf33b111eb4aee295cb82d3d42ef29aa26eea953bd5')]:
            sql=pin(j/'order1063'/(file+'.sql'),expected).decode()
            assert not re.search(r'(?m)^\s*\\',sql)
            sources.append(sql)
        invariant('before signing locks')
        query('install signing lock and verify seven procs and ACL','\n'.join(sources))
        invariant('after signing locks')
        log('PASS 7 signatures, owners, return types, ACL, config, prosrc')
        for i,(p,h,fn,expected_body) in enumerate((
          ('hold1078/20270120679297_hold_signed_contract_mail_revision.sql','ce904d98e968b2a3232ba766b944a67bc754ed10e76ee2b5f992aa70780678b9','public.gridex_queue_company_email_v1(uuid,jsonb,jsonb,text)','2c0c143edc22d983810edcaef9c0f8751615dc3453494259904a9075959aef3e'),
          ('complaint1080/forward.sql','d710c6bd67a7b82f0a174dd0127b1acf517ad3a800fff36efdbc01aa147de976','gridex_first_mail.lock_mail_v1(uuid,text,uuid)','82bfc2847fa85fcc573e1dfbc8f1efb4e03146ca4928147efd6b999566a4f609')
        ),79297):
            sql=pin(j/p,h).decode()
            assert not re.search(r'(?m)^\s*\\',sql)
            attr="select proowner,prosecdef,proconfig,proacl from pg_proc where oid='"+fn+"'::regprocedure;"
            before=query('owner and acl before '+str(i),attr)
            assert before
            query('package A direct '+str(i),sql)
            assert query('owner and acl after '+str(i),attr)==before
            assert query('check definition '+str(i),"select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid='"+fn+"'::regprocedure;")==expected_body
        invariant('after both mail locks')
        log('PASS 79277-79298, direct SQL without transition')

        for f,digest in [('recordclass.sql', '5ae691278af5d9bad815e87a84eeacd364c2d501d2d1a7c35a4093096858ba50'), ('base.sql', '742642699f7cc0f52af5bd2de0b5e614265b1c9704d88dddfc6003b6db395bb1'), ('normalize.sql', 'd8c847be0dfe6b82fb28aac13e81725e140acdad275068ee486bd177ff56d572'), ('shared.sql', '1f3b435d2490f08e770ab2465f2d768991d867b6f5cceab8117e743d14909c71')]:
            sql=pin(j/'verify1061'/f,digest).decode()
            result=query(f,sql)
        assert result.endswith('|1|0|0'),result
        assert query('check seed',"select count(*) from public.companies where outbound_frozen and operating_environment='test'")=='1'
        log('One test company, frozen, no mails or messages')
        seed=pin(j/'verify1061/snap1062.sql','b97a0819871bba1bd7cda48ec897aa730d4cde11702774ef4a6e3569bcaefcc6').decode().replace('/dev/shm/c1007-916a2jqg',tmp)
        query('snapshot',seed)
        log('synthetic socket',tmp)
        # One local schema for the next checks. No TCP, only our own Unix socket.
        import select
        fcntl.flock(lock,fcntl.LOCK_UN)
        deadline=time.monotonic()+2400
        while time.monotonic()<deadline:
            log('ready for synthetic SQL filename and hash')
            if not select.select([sys.stdin],[],[],max(0,deadline-time.monotonic()))[0]:break
            cmd=sys.stdin.readline().strip()
            if cmd in ('','stop'):break
            if not re.fullmatch(r'[a-z0-9_-]+[.]sql@[a-f0-9]{64}',cmd):log('refused');continue
            f,hashval=cmd.split('@')
            file=area/f
            assert file.resolve()==file
            text=pin(file,hashval).decode()
            assert not re.search(r'(?m)^\s*\\',text)
            try:
                result=query(f,'SET statement_timeout=8000; SET lock_timeout=3000;\n'+text)
                log(result[:650])
            except RuntimeError:log('check stopped',f)
    finally:
        if (Path(tmp)/'data/postmaster.pid').exists():ctl('pg_ctl','-D','data','-m','fast','-w','stop')
assert not Path(tmp).exists()
log('isolated PG17 cluster disposed')
