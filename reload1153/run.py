"""Local-only command. No source other than fake1003. Never connect to an existing cluster."""
import os,sys,hashlib,subprocess as sp,socket,fcntl,tempfile,json,time,re,shutil,base64,datetime
import xml.etree.ElementTree as ET
from pathlib import Path
from collections import Counter
assert os.getuid()!=0 and __debug__ and not any(k.startswith('PG') for k in os.environ)
os.umask(0o077)
area=Path(__file__).parent.resolve()
j=area.parent
assert area==Path('/workspace/gridex-kontroll/las337/reload1153')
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
raw=pin(j/'fake1003/companies.xml','f197c0e624dd73762aea344279a436e45f26a6757878a569769f7a0d5f61320c')
data=json.loads(pin(j/'fake1003/data.json','2f6eb84ae9bc533632a1715ad7b2ca7d2b87ab6f9cebd90fb99a064e8e87cff5'))
pin(j/'registry982/load.cjs','eee5d2e5aaa924e85f5235c43961c444d552f466475025c8da8ffc53b24f7714')
pin(repo/'supabase/schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
root=ET.fromstring(raw)
generated=root.find('Header').attrib['GeneratedAt']
assert datetime.timedelta(0)<datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(generated.replace('Z','+00:00'))<datetime.timedelta(days=1)
assert len(data)==374==len(root.findall('Market/Company'))
expected={}
for row,c in zip(data,root.findall('Market/Company'),strict=True):
    assert row['name']==c.findtext('Name') and row['org']==c.findtext('Identifiers/Key[@Type="OrgNo"]')
    assert row['id']==c.findtext('Identifiers/Key[@Type="EdielId"]')
    assert row['roles']==[r.text for r in c.findall('Roles/Role')]
    assert row['email'].endswith('.invalid') and row['org'].startswith('999991')
    if 'Netowner' in row['roles']: expected[row['id']]=[k for k in ('PRODAT','UTILTS') if row[k.lower()]]
assert len(expected)==173 and sum(map(len,expected.values()))==339
log('Only synthetic fake1003',sha(raw),generated,'374 parties 173 owners 339 expected paths')
def seed():
    return """BEGIN;
    CREATE TEMP TABLE synthetic_input ON COMMIT DROP AS
      SELECT gen_random_uuid() aid,x->>'id' eid,x->>'org' org,x->>'name' label,x->'roles' roles,x->>'email' mail,x->>'sub' sub,
      (x->>'prodat')::boolean is_prodat,(x->>'utilts')::boolean is_utilts,gen_random_uuid() history_id,
      """+literal(generated)+"""::timestamptz file_time FROM jsonb_array_elements("""+doc(data)+"""::jsonb) x;
    INSERT INTO public.platform_actor_import_runs(id,source,import_type,status,safe,records_seen,records_upserted,started_at,completed_at,created_by,metadata)
      SELECT history_id,'previous-'||eid||'.invalid','companies_xml','completed',true,1,1,file_time-interval '4 days',file_time-interval '1 day',"""+actor+""",'{"mode":"apply","importedFromUi":true,"source":"actor_registry_ui"}' FROM synthetic_input;
    INSERT INTO public.platform_market_actors(id,name,legal_name,org_number,country_code,match_status,metadata,created_at,updated_at)
      SELECT aid,label,label,org,'SE','verified','{"market":"EL"}',file_time-interval '3 days',file_time-interval '2 days' FROM synthetic_input;
    INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
      SELECT aid,'EdielId',eid,true FROM synthetic_input;
    INSERT INTO public.platform_actor_aliases(actor_id,alias,alias_source,is_verified,metadata,created_at,updated_at)
      SELECT aid,label,'actor_registry_ui',true,jsonb_build_object('importRunId',history_id),file_time-interval '3 days',file_time-interval '2 days'
      FROM synthetic_input WHERE roles?'ESP' OR roles?'ASP';
    INSERT INTO public.platform_actor_roles(actor_id,actor_role,role_source,metadata,created_at,updated_at)
      SELECT aid,r,CASE WHEN r IN ('ESP','ASP') THEN 'actor_registry_ui' ELSE 'xml_import' END,
             CASE WHEN r='other' THEN '{"source":"xml_import"}'::jsonb WHEN r IN ('ESP','ASP') THEN jsonb_build_object('importRunId',history_id)
                  ELSE jsonb_build_object('market','EL','importRunId',history_id) END,
             file_time-interval '3 days',file_time-interval '2 days'
      FROM synthetic_input s CROSS JOIN LATERAL (
          SELECT CASE WHEN s.roles?'Netowner' THEN 'grid_owner' ELSE 'electricity_supplier' END AS r
          UNION ALL SELECT 'other' WHERE s.roles?'Netowner'
          UNION ALL SELECT 'ASP' WHERE s.roles?'ASP'
          UNION ALL SELECT 'ESP' WHERE s.roles?'ESP'
      ) x;
    INSERT INTO public.grid_owners(platform_market_actor_id,name,owner_code,ediel_id,org_number,organization_number,communication_email,default_prodat_subaddress,created_at,updated_at)
      SELECT aid,label,eid,eid,org,org,CASE WHEN is_prodat THEN mail END,CASE WHEN is_prodat THEN sub END,
             file_time-interval '3 days',file_time-interval '2 days'
      FROM synthetic_input WHERE roles?'Netowner';
    INSERT INTO public.platform_actor_certificates(actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
      SELECT aid,eid,'encryption','valid',encode(sha256(convert_to('offline-synthetic-'||eid,'UTF8')),'hex'),
             now()-interval '2 days',now()+interval '2 days','synthetic marker only, not PEM'
        FROM synthetic_input WHERE roles?'Netowner';
    SELECT count(*),count(*) filter(where g.id IS NOT NULL),count(*) filter(where t.actor_id IS NOT NULL)
      FROM synthetic_input s JOIN public.platform_market_actors a ON a.id=s.aid AND a.org_number=s.org AND a.name=s.label
      JOIN public.platform_actor_identifiers i ON i.actor_id=s.aid AND i.identifier_value=s.eid AND i.identifier_type='EdielId'
      JOIN public.platform_actor_import_runs h ON h.id=s.history_id
      LEFT JOIN public.grid_owners g ON g.platform_market_actor_id=s.aid AND g.ediel_id=s.eid AND g.name=s.label AND g.org_number=s.org
      LEFT JOIN public.platform_actor_roles t ON t.actor_id=s.aid AND t.actor_role='other'
     WHERE NOT EXISTS (SELECT FROM public.platform_actor_roles r WHERE r.actor_id=s.aid
       AND (NOT (h.started_at<r.created_at AND r.created_at<=r.updated_at AND r.updated_at<s.file_time)
         OR (r.actor_role IN ('ESP','ASP') AND r.metadata->>'importRunId' IS DISTINCT FROM h.id::text)));
    COMMIT; ANALYZE;"""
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
        for src,role_definition in [('create role anon;', 'create role anon nologin noinherit;'), ('create role authenticated;', 'create role authenticated nologin noinherit;'), ('create role service_role;', 'create role service_role nologin noinherit bypassrls;'), ('create schema auth;', 'create schema auth;\ngrant usage on schema auth to anon, authenticated, service_role, postgres;'), ('create schema storage;', 'create schema storage;\ngrant usage on schema storage to anon, authenticated, service_role, postgres;')]:
            assert initial.count(src)==1,src
            initial=initial.replace(src,role_definition)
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
        query('detached receipt sample at 79276','create database case_positive template postgres;')
        db='case_positive'
        uid=query('synthetic superadmin',"""WITH u AS (insert into auth.users(id) values(gen_random_uuid()) returning id),
            p AS (insert into public.user_profiles(id) select id from u returning id)
            insert into public.admin_users(user_id,role) select id,'super_admin' from p returning user_id;""")
        assert re.fullmatch('[0-9a-f-]{36}',uid)
        actor=literal(uid)
        body=pin(j/'reload1150/body.sql','c7835e020c9590f70b203d3779472b70dea1f78eeff4d0d3c9e2045a1b86c831').decode()
        def install(b):
            query('offline function body only',"""CREATE OR REPLACE FUNCTION public.ediel_registry_file_decision_v1(p_actor_user_id uuid,p_preview_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$"""+b+" $$;")
        install(body)
        def read_new(label):
            row=query('read only '+label,"BEGIN READ ONLY;SET LOCAL ROLE service_role;SET LOCAL statement_timeout='8000ms'; SELECT public.ediel_registry_file_decision_v1("+actor+','+ref+'); ROLLBACK;')
            return json.loads(row) if row else None
        def check_receipt(stage,want,raw_hash=None,mutation=None):
            h=raw_hash or sha(raw)
            sql=pin(j/'receipt1134/read.sql','4dcca3d454c95909f1a3fd296d6787de585a09913b4694a1d3355bcea979c0c5').decode().replace('__SHA256__',h)
            if mutation:
                old,new=mutation
                assert sql.count(old)==1
                sql=sql.replace(old,new)
            got=query('read only '+stage,sql)
            log('readback',stage,got)
            assert got==want,(got,want)
        try:
            db='case_positive'
            log('CASE positive control, all 172 UTILTS addresses empty')
            raw=pin(j/'high1021/companies.xml','724d5222865beccae12bcb51afc66d0484c4bc6be8348d4ab605b075c5882e2e')
            positive=json.loads(pin(j/'high1021/data.json','84c1bead2353741ce32c0a64de66b9eaaafccf93183e17805292857956963c80'))
            pin(j/'high1021/app.cjs','c0a681438731cf66779a90c5920d213fe27813ae66c852577be63389190fda57')
            assert len(positive)==len(data)==374
            assert all(p==dict(r,sub=(r['sub'] if r['prodat'] else None)) for r,p in zip(data,positive,strict=True))
            assert sum(1 for r,p in zip(data,positive,strict=True) if r!=p)==3
            data=positive
            assert ET.fromstring(raw).find('Header').attrib['GeneratedAt']==generated
            check_receipt('no file', '0|0|0|0|0|0')
            assert query('existing synthetic EL actors',seed())=='374|173|173'
            invariant('initial')
            before=query('initial register',image(register))
            roles="""select encode(sha256(convert_to(jsonb_agg(to_jsonb(t) order by t.id)::text,'UTF8')),'hex') from public.platform_actor_roles t where actor_role in ('other','ESP','ASP');"""
            oldroles=query('historic role hashes',roles)
            def rpc(name,args):
                return json.loads(query('RPC '+name,"SET ROLE service_role;SET statement_timeout='8000ms';select public."+name+'('+args+');'))
            snap=rpc('ediel_registry_review_snapshot_v1',actor)
            rec=json.loads(js(j/'high1021/app.cjs',json.dumps(snap,ensure_ascii=False)))
            log('review files SHA256',sha(doc(rec['files']).encode()))
            plan=doc(rec['plan']);records=doc(rec['records'])
            source=rpc('ediel_archive_registry_preview_v1',','.join([actor,literal(base64.b64encode(raw).decode()),literal(sha(raw)),literal(snap['snapshotHash']),plan]))
            assert source['sourceSha256']==sha(raw)
            ref=literal(source['previewId'])
            args=','.join([actor,ref,plan,records])
            query('observe','select pg_stat_reset(); select offline_measure.pg_stat_statements_reset();')
            try:
                preview=json.loads(query('RPC ediel_preview_registry_changes_v1', "SET ROLE service_role;SET statement_timeout='8000ms';select public.ediel_preview_registry_changes_v1("+args+");"))
            finally:
                log(query('times by statement', r'''select calls,round(total_exec_time::numeric,1),round(total_plan_time::numeric,1),left(regexp_replace(query,'[[:space:]]+',' ','g'),98)
                   from offline_measure.pg_stat_statements where not toplevel and dbid=(select oid from pg_database where datname=current_database())
                     and lower(query) not like '%audit_logs%' and calls>1 order by total_exec_time+total_plan_time desc limit 27'''))
                log(query('times',"select schemaname||'.'||funcname,calls,round(total_time::numeric,1),round(self_time::numeric,1) from pg_stat_user_functions where calls>0 order by self_time desc limit 15"))
            assert preview['previewId']==source['previewId'] and not preview['published'] and preview['decisionId'] is None
            binding=preview['bindingSha256']
            assert re.fullmatch('[0-9a-f]{64}',binding)
            effect,=preview['effects']
            assert effect['version']==4 and not effect['legacyAutoHolds']
            owners=effect['ownerResults']['owners']
            assert set(owners)==set(expected)
            assert Counter(v['reason'] for v in owners.values())==Counter({None:173}),Counter(v['reason'] for v in owners.values())
            log('preview owner outcomes',Counter(v['reason'] for v in owners.values()))
            log('by family and subaddress',Counter(('+'.join(expected[r['id']]),bool(r['sub']),owners[r['id']]['reason']) for r in data if r['id'] in expected))
            assert query('unchanged after preview',image(register))==before
            invariant('preview','1|1|0|0|0|0')
            check_receipt('preview only', '1|0|0|0|0|0')
            assert read_new("no decision") is None
            follow=args+','+literal(binding)
            decision=rpc('ediel_confirm_registry_changes_v1',follow)
            assert decision['published'] is False and decision['bindingSha256']==binding and decision['previewId']==source['previewId'] and decision['decisionId']
            assert query('unchanged after confirm',image(register))==before
            invariant('confirm','1|1|1|1|0|0')
            check_receipt('decision only','1|1|1|0|0|0')
            try:
                row=read_new("unpublished")
                assert not row['published'] and row['registerReadback']['receiptId'] is None
                saved=rpc('ediel_commit_registry_changes_v1',follow)
            except RuntimeError:
                invariant('abort','1|1|1|1|0|0')
                assert query('unchanged after aborted commit',image(register))==before
                log('FAIL time or SQL; verified abort before register changes')
                raise
            assert saved['published'] is True and saved['decisionId']==decision['decisionId'] and saved['bindingSha256']==binding
            invariant('commit','1|1|1|1|1|1')
            assert query('historic roles unchanged',roles)==oldroles
            audit="""SELECT count(*) FROM public.audit_logs l
             JOIN gridex_registry_import.batches b ON b.source_sha256=l.metadata->>'sourceSha256'
             JOIN gridex_registry_import.xml_file_decisions d ON d.id::text=l.metadata->>'decisionId'
             JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id
             JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=d.preview_id
             JOIN gridex_registry_import.electricity_sources s ON s.plan_id::text=l.metadata->>'planId'
             WHERE l.action='registry_electricity_source_committed' AND l.actor_user_id=d.actor_user_id
              AND b.ui_run_id::text=l.entity_id AND b.actor_user_id=d.actor_user_id AND b.actor_user_id="""+actor+"""
              AND d.source_sha256=b.source_sha256 AND d.preview_id="""+ref+"""
              AND b.source_sha256="""+literal(sha(raw))+""" AND w.binding_sha256=l.metadata->>'bindingSha256'
              AND w.binding_sha256="""+literal(binding)+""" AND l.id="""+literal(saved['receiptId'])+"""
              AND b.ui_run_id="""+literal(saved['uiRunId'])+""" AND s.plan_id="""+literal(saved['planId'])+"""
              AND d.id="""+literal(decision['decisionId'])+""" AND b.result->>'errors'='0'
              AND a.confirmed_at>=greatest(w.shown_at,d.approved_at);"""
            assert query('connected receipt',audit)=='1'
            assert query('same 3 helpers + ACL',pin(j/'fast1034/compare.sql','fd42bd9f913cd4defd2f52a52588ae76f60b18229e4db63bc5685ffea7509e1d').decode())=='339|173|692|3'
            assert query('O6.3 full row comparison',pin(j/'active1044/compare.sql','a97c50bfd13e6740960ccf8a699f8bea0b72d45c07327e60ca77d61ead32c4f7').decode())=='339|173|0|0|0|0'
            state=json.loads(query('saved owners',"""select jsonb_object_agg_unique(g.ediel_id,jsonb_build_array(g.supplier_switch_ready,g.utilts_ready_for_metering_flow,g.verified_for_customer_flow,a.name,a.org_number)) from public.grid_owners g join public.platform_market_actors a on a.id=g.platform_market_actor_id;"""))
            assert set(state)==set(owners)
            for row in data:
                eid=row['id']
                if eid not in owners:continue
                summary=owners[eid]
                ok=summary['reason'] is None
                assert summary['families']==(expected[eid] if ok else []),(eid,summary['reason'],summary['families'])
                assert state[eid]==[ok and row['prodat'],ok and row['utilts'],ok and row['prodat'],row['name'],row['org']],(eid,summary['reason'],state[eid][:3])
            actual=json.loads(query('saved paths',"""select jsonb_agg(jsonb_build_array(t.party_id,t.message_family,t.interchange_party_id,t.communication_address,t.subaddress,t.auto_send_allowed,i.identifier_value))
               from public.platform_actor_routes t join public.platform_actor_identifiers i on i.actor_id=t.actor_id and i.identifier_type='EdielId'
               where t.registry_market='EL' and t.environment='production';"""))
            assert len(actual)==339
            assert sorted(actual)==sorted([[r['id'],family,r['id'],r['email'],r['sub'] if family=='PRODAT' else None,False,r['id']] for r in data for family in expected.get(r['id'],[])])
            assert query('all paths',counts(['public.platform_actor_routes']))=='339'
            assert any(o['reason'] is None and 'PRODAT' in o['families'] for o in owners.values())
            assert any(o['reason'] is None and 'UTILTS' in o['families'] for o in owners.values())
            log('PASS synthetic only. Preview, confirm and commit separate transactions. 339 exact EL paths, unchanged historical roles, verified audit, no auto or queued messages.')

            check_receipt('applied','1|1|1|1|1|1')
            check_receipt('other source','0|0|0|0|0|0','0'*64)
            for i,k in enumerate(['previewId','decisionId','planId','bindingSha256','recordsSha256','importRunId']):
                check_receipt('wrong '+k,'1|1|1|1|1|0',mutation=("l.metadata->>'"+k+"'", "l.metadata->>'other_"+k+"'"))
            for _ in range(2):
                row=read_new("saved")
                assert not row['published'] and row['registerReadback']==dict(previewId=source['previewId'],decisionId=decision['decisionId'],sourceSha256=sha(raw),receiptId=saved['receiptId'])
            for k in ('previewId','decisionId','planId','bindingSha256','recordsSha256','importRunId'):
                part=body.split('l.metadata @>')[1].split('WHERE x.id')[0]
                assert part.count("'"+k+"'")==1
                install(body.replace(part,part.replace("'"+k+"'","'other_"+k+"'")))
                assert read_new('excluded '+k)['registerReadback']['receiptId'] is None
            install(body)
            assert read_new('recovered')['registerReadback']['receiptId']==saved['receiptId']
            log('PASS reload1153 preview, interrupted, twice committed, six mismatched audit links, recovered')
            invariant('readback' ,'1|1|1|1|1|1')
        finally:
            db='postgres'
        db='case_positive'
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
