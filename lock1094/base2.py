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

sha='edcaf346a1c2da4d21bc26adde416bb88f03ef899e034d5082233d4d1435d8e0'
migration=checked(here.parent/'complaint1080/work/supabase/migrations/20270120679293_first_mail_gate.sql',sha)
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
    a(checked(here.parent/'owner905/fixture.sql',FIXTURE))
    a(checked(here.parent/'owner905/candidate.sql','6d2433111788cfaaa6de771314d20127d8eb0e84e5437fa9760e7d731bfd894b'))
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
    a(checked(here.parent/'owner905/owner-mail-preview.sql',TARGET))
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

def signature_check(a,b):
    # Reuse the already loaded owner905 state after its unchanged assertions.
    def ids(q):
        return re.sub(r'@(\d+)',lambda m:"'"+uid(int(m[1]))+"'",q)
    def subblock(data,start,end):
        return data[data.index(start):data.index(end,data.index(start)+len(start))]
    a(ids(checked(here/'fixture914.sql','1b92604c936aacf1a995abac2849930364b3dbb39917a19145769da53aa4489f').replace('add column merged_into_customer_id uuid, ','').replace('alter table public.customers add column archived_at timestamptz,add column anonymized_at timestamptz;','')))
    a(checked(here/'protected.sql','4daff4e8a6e2971cad3fa2001989656d7b9bafd7b6ebad16943cfe003a9a9858'))
    f=checked(here.parent/'z03912/fixtures.sql','36703948e002c4b8aa23eb5b7dbf87eb9c91a98a02e3ac58e5ba4151ede321be').replace('add column merged_into_customer_id uuid, ','').replace('alter table public.customers add column archived_at timestamptz,add column anonymized_at timestamptz;','')
    a(f[:f.index('alter table public.supplier_switch_requests')]+f[f.index('update public.customers set'):])
    real=json.loads(checked(here/'types.json','fc9ee2e1594e4a20d0a99dd553aa8d4897f4b4e655371ebc3519ef58e558bf7a'))
    checked_types=0
    mismatches=[]
    for t,columns in real.items():
        assert t.isidentifier()
        rows=a(f"select attname,format_type(atttypid,atttypmod) from pg_attribute where attrelid='public.{t}'::regclass and attnum>0 and not attisdropped;")
        assert rows
        for row in rows:
            name,actual=row.split('|')
            if name=='first_mail_receipt_stamp': continue # private addition
            if columns.get(name)!=actual: mismatches.append((t,name,actual,columns.get(name)))
            checked_types+=1
    assert not mismatches,mismatches
    assert a.one("select contract_version='v1' and signed_version is null and signature_snapshot='{}'::jsonb from customer_contracts;")=='t'
    print('Fixture field types against schema.sql PASS',checked_types,'default version text v1, signed version null')
    add=checked(here.parent/'join904/sql/20270120679286_signed_contract_source_check.sql','579eef51f970ab2115c5ba8e36fbdcf7271bc5964e1e513fc0229acd1f3f98a4')
    a(subblock(add,'CREATE FUNCTION gridex_contract_source_intake.facts_v1(','CREATE FUNCTION gridex_contract_source_intake.check_v1('))
    a(subblock(z03,'create function gridex_first_z03.source_v1(','create function public.gridex_first_z03_status_v1('))
    a(subblock(z03,'create function gridex_first_z03.allows_v1(','-- Turning automation on'))
    chain=checked(here.parent/'z03912/chain.sql','36c40220593c91af196de0eec87b7fe334915971efcdca6309d9cafc534f8bbd')
    a(chain[:chain.index('create table proof912.signed')]+subblock(chain,'create function proof912.basis(','create function proof912.review(')+'commit;')
    h='29eee3814e220ea741339650d3efd4003b383608d3b581e97cae0ca0f6be55c7'
    a('alter table communication_logs add column complained_at timestamptz;')
    a(Path('interface.sql').read_text())
    a(checked(here.parent/'mail914/signature-preview.sql',h).replace("signature_preview_v1","before_signature_preview_v1"))
    a(checked(here/'signature-preview.sql','216d655cb0ec26f2d8db8e7686e16ee99217a26b76332a6f890d98053eed1649'))
    print('Private signature extension SQL SHA-256',h)
    fn='gridex_first_mail.signature_preview_v1'
    for role in ['anon','authenticated','service_role']:
        assert a.one(f"select has_function_privilege('{role}','{fn}(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)','execute');")=='f'
    def read(args):
        return ids(fn+'('+','.join('null' if i is None else '@'+str(i) for i in args)+')')
    base=[1,3,4,101,9,601,603,501]
    stop=lambda args:'select '+read(args)+' is null;'
    q=read(base)
    assert a.one(stop(base))=='t'
    # Existing historical test records only. No approval or queue RPC.
    a(ids("""insert into gridex_first_z03.decisions
       select @4,@1,@3,@9,c.id,gridex_first_z03.source_v1(c,@4),now()-interval '2 hours','first_production_prodat_z03'
       from customer_contracts c where c.id=@601;"""))
    assert a.one(stop(base))=='t'
    a(ids("""insert into proof912.chosen select @4,proof912.basis(c,@4) from customer_contracts c where c.id=@601;"""))
    digest_all="select sha256(convert_to(concat_ws('|',"+','.join("(select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from "+x+" t)" for x in [
      'customers','customer_contracts','customer_contract_signature_requests','communication_logs','tenant_email_outbox',
      'manual_email_outbox','gridex_first_mail.decisions','gridex_first_z03.decisions','gridex_first_z03.owner_bindings',
      'gridex_first_z03.first_messages','gridex_first_z03.receipts','proof912.chosen'])+"),'UTF8'));"
    unchanged=a.one(digest_all)
    def preview():
        result=a.one('select '+q+';')
        assert result,'preview missing'
        data=json.loads(result)
        assert set(data)=={'reviewed','contractHash','signatureBasis'}
        assert re.fullmatch('[a-f0-9]{64}',data['signatureBasis'])
        assert re.fullmatch('[a-f0-9]{64}',data['contractHash'])
        assert data['reviewed']==json.loads(a.one(ids("select gridex_first_mail.owner_mail_preview_v1(@1,@3,@4,@101,@9,'customer_email',@501,null,null);")))
        assert set(data['reviewed'])=={'address','id','channel','purpose','bindingId','basis'}
        return data
    valid=preview()
    a("begin;update communication_logs set complained_at=now() where status='queued';")
    assert a.one('select '+q.replace('signature_preview_v1','before_signature_preview_v1')+' is not null;')=='t'
    assert a.one(stop(base))=='t'
    a('rollback;')
    a('begin;')
    guard(a,ids,"signature",valid,501)
    a("rollback;")
    print('Matching private evidence for pre-existing Z03 selection and unsigned contract PASS')
    held=2
    for index in range(len(base)):
        for other in [None,999]:
            args=base.copy();args[index]=other
            assert a.one(stop(args))=='t',index
            held+=1
    changes=[
      "set local app.actor=@604","set local fixture.active=false","set local fixture.claim=service_role",
      "update company_memberships set is_active=false","update companies set outbound_frozen=true",
      "update ediel_production_state set configuration_snapshot_id=@999","update gridex_first_z03.owner_bindings set revoked_at=now()",
      "update gridex_first_z03.decisions set source_hash=sha256('wrong')","update gridex_first_z03.decisions set customer_id=@23",
      "update gridex_first_z03.decisions set contract_id=@999","update gridex_first_z03.decisions set decided_at=clock_timestamp()",
      "update proof912.chosen set digest=sha256('other')","insert into gridex_first_z03.first_messages values(@4,@999,now())",
      "update customers set merged_into_customer_id=@23 where id=@9","update customers set identity_number='different'",
      "update customers set email='new@example.invalid'","insert into customer_protected_identities values(@1,@9,null)",
      "update customer_sites set protected_identity=true","update customer_addresses set city='changed'",
      "update metering_points set is_test_data=true","update grid_owners set is_active=false",
      "update customer_contracts set contract_version='v2'","update customer_contracts set signed_at=now()",
      "update customer_contracts set status='draft'","update customer_contracts set signature_snapshot='{\"unexpected\":true}'",
      "update customer_contracts set company_id=@2","update customer_contracts set customer_id=@23",
      "update customer_contracts set contract_price_snapshot_id=@999","update customer_contracts set signed_version='v1'",
      "update customer_contracts set contract_number='C-2'","update customer_contracts set customer_site_id=@13",
      "update tenant_email_outbox set communication_log_id=null","update tenant_email_outbox set provider_idempotency_key='other'",
      "update tenant_email_outbox set email_type='contract.confirmation_sent'","update tenant_email_outbox set attempts=1",
      "update tenant_email_outbox set html_body='no link'","update tenant_email_outbox set text_body=text_body||'x'",
      "update tenant_email_outbox set html_body=html_body||' /sign/contract/'||repeat('a',64)",
      "update tenant_email_outbox set company_id=@2","update tenant_email_outbox set customer_id=@23",
      "update communication_logs set contract_id=null","update communication_logs set company_id=@2",
      "update communication_logs set customer_id=@23","update communication_logs set contract_id=@999",
      "update communication_logs set status='sent'","update communication_logs set provider_message_id='synthetic'",
      "update communication_logs set event_key='different'","update communication_logs set recipient_email='other@example.invalid'",
      "update communication_logs set metadata=metadata-'signature_request_id'",
      "update communication_logs set metadata=metadata||jsonb_build_object('signature_request_id',@999)",
      "update communication_logs set metadata=metadata||jsonb_build_object('contract_id',@999)",
      "update communication_logs set metadata=metadata||jsonb_build_object('signature_expires_at','bad')",
      "insert into communication_logs(id,company_id,event_key,metadata) select @999,company_id,event_key,metadata from communication_logs",
       "insert into tenant_email_outbox(id,company_id,communication_log_id,email_type,customer_id,to_email) values(@999,@1,@602,'contract.signature_requested',@9,'recipient@example.invalid')",
      "insert into customer_contract_signature_requests(id,company_id,customer_contract_id,expires_at) values(@999,@1,@601,now()+interval '1 hour')"
    ]+['update customer_contract_signature_requests set '+k for k in [
      'company_id=@2','customer_id=@23','customer_contract_id=@999','revoked_at=now()','used_at=now()','expires_at=now()',
      "recipient_email='other@example.invalid'","token_hash=repeat('0',64)","metadata=metadata-'signature_command_outbox_id'",
      "metadata=metadata||jsonb_build_object('signature_command_log_id',@999)","metadata=metadata-'signature_command_result'",
      "metadata=jsonb_set(metadata,'{signature_command_result,company_id}',to_jsonb(@2::text))",
      "metadata=jsonb_set(metadata,'{signature_command_scope,customerId}',to_jsonb(@23::text))",
      "metadata=jsonb_set(metadata,'{price_plan_version_id}',to_jsonb(@999::text))",
      "metadata=jsonb_set(metadata,'{signature_command_result,legal_bundle_version_id}',to_jsonb(@999::text))"]]
    a('begin;')
    a(ids("insert into tenant_email_outbox(id,company_id,communication_log_id,email_type) values(@999,@1,@602,'contract.signature_requested');"),'23514')
    a("rollback;")
    assert preview()==valid
    print('PASS 79293 incomplete duplicate stopped at insert 23514, signed recipient duplicate also tested')
    for index,change in enumerate(changes):
        a('begin;'+ids(change)+';')
        assert a.one(stop(base))=='t',index
        a('rollback;');held+=1
    for change,key in [('update communication_logs set metadata=metadata||jsonb_build_object(\'revision\',2)','signatureBasis'),
             ("update tenant_email_outbox set html_body=html_body||' amended'","signatureBasis")]:
        a('begin;'+change+';')
        assert preview()[key]!=valid[key]
        a('rollback;')
    pid_b=int(b.one('select pg_backend_pid();'))
    race=0
    for change in ["update customer_contract_signature_requests set revoked_at=now()","update communication_logs set contract_id=null",
                   "update tenant_email_outbox set attempts=1","update customer_contracts set signed_at=now()",
                   "update gridex_first_z03.decisions set contract_id=@999","update proof912.chosen set digest=sha256('changed')",
                   "update customers set merged_into_customer_id=@23","update company_memberships set is_active=false",
                   "update customer_addresses set city='changed'","update grid_owners set is_active=false"]:
        change=ids(change)
        a('begin;');assert preview()==valid
        b.start('begin;'+change+';');await_lock(a,pid_b)
        a('rollback;');b.finish();b('rollback;')
        b('begin;'+change+';')
        assert a.one(stop(base))=='t'
        b('rollback;');race+=2
    assert a.one(digest_all)==unchanged
    print('Signature holds PASS',held,'stale review changes PASS 2','two-session waits and refused reads PASS',race)
    print('No application grant, no changed business state or approval, no delivery PASS')

os.umask(0o077)
with open('/tmp/gridex-heavy820.lock','a') as lock:
    fcntl.flock(lock,fcntl.LOCK_EX)
    started=time.monotonic()
    with tempfile.TemporaryDirectory(prefix='mailpg914-',dir='/dev/shm') as tmp:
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
                a(Path('../contact923/normalizer-fixture.sql').read_text())
                a('alter table customers add column merged_into_customer_id uuid, add column archived_at timestamptz, add column anonymized_at timestamptz;')
                a(migration)
                assert a.one("select count(*)=1 from pg_trigger where tgname='first_mail_signature_contact' and tgenabled='O';")=='t'
                read_only(a,b)
                signature_check(a,b)
        finally:
            if (Path(tmp)/'data/postmaster.pid').exists():
                run(pg/'pg_ctl','-D','data','-m','fast','-w','stop')
    print('PASS synthetic rows only, cluster disposed, duration %.2fs'%(time.monotonic()-started))
