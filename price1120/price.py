"""Client only. Requires committed seed1061 in snapshot1062 in a disposable verify1061."""
import json, os, re, select, socket, subprocess as sp, sys, time
from pathlib import Path
from contextlib import contextmanager
if not __debug__: raise SystemExit(2)
assert len(sys.argv)==2 and os.getuid()!=0 and not any(k.startswith('PG') for k in os.environ)
assert Path.cwd()==Path('/workspace/gridex-kontroll/las337/price1120')
for fam in [socket.AF_INET,socket.AF_INET6]:
    try: socket.socket(fam)
    except PermissionError: pass
    else: raise SystemExit('Must run under offline.py')
print('Synthetic lock test, no attestation or company approval',flush=True)
tmp=sys.argv[1]
assert re.fullmatch(r'/dev/shm/c1007-[a-zA-Z0-9_]{8}',tmp)
sock=Path(tmp)/'.s.PGSQL.55007'
assert sock.resolve()==sock and sock.is_socket() and sock.stat().st_uid==os.getuid()
assert Path(tmp).stat().st_uid==os.getuid() and Path(tmp).stat().st_mode & 0o077==0
PSQL='/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin/psql'
cmd=[PSQL,'-X','-qAt','-w','-v','ON_ERROR_STOP=1','-v','VERBOSITY=terse','-P','pager=off','-h',tmp,'-p','55007','-U','postgres','-d','snapshot1062']
def send(p,sql):
    assert '\\' not in sql
    p.stdin.write((sql+'\n').encode());p.stdin.flush()
def answer(p):
    assert select.select([p.stdout],[],[],12)[0], 'Session timeout'
    z=p.stdout.readline()
    if not z:
        err=p.stderr.read(256).decode(errors='replace')
        raise RuntimeError('psql error '+str(re.findall(r'ERROR:\s+([a-zA-Z0-9_]{2,64})',err)))
    return z.strip().decode()
def read(p,sql):
    send(p,sql)
    return answer(p)
def uid(i):
    return f"'10610000-0000-4000-8000-{i:012d}'"
co,cu,ct,rq=[uid(i) for i in [1,2,7,8]]
inactive="'10620000-0000-4000-8000-000000000009'"
tok="encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex')"
pincheck="(SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex')='dba5c1dbba198dae7a0ea4784761cf06645ecc38487a4583137452525057c521' FROM pg_proc WHERE oid='public.gridex_upsert_internal_contract_offer_v3(uuid,uuid,jsonb,jsonb,uuid)'::regprocedure)"
checks=f"""SELECT current_setting('server_version_num')::integer/10000=17 AND current_setting('listen_addresses')=''
  AND inet_server_addr() IS NULL AND inet_client_addr() IS NULL AND current_setting('data_directory')='{tmp}/data'
  AND current_setting('session_replication_role')='origin' AND current_database()='snapshot1062' AND session_user='postgres'
  AND current_setting('transaction_isolation')='read committed'
  AND EXISTS(SELECT FROM public.companies WHERE id={co} AND operating_environment='test' AND outbound_frozen
    AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
  AND NOT EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled)
  AND NOT EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
  AND EXISTS(SELECT FROM public.customers WHERE id={cu} AND company_id={co} AND source='seed1061')
  AND EXISTS(SELECT FROM public.customer_contracts WHERE id={ct} AND company_id={co} AND customer_id={cu}
    AND start_date_source='internal_offer_switch' AND signed_at IS NULL AND status='pending_signature'
    AND legal_bundle_version_id={uid(14)} AND contract_price_snapshot_id={uid(18)})
  AND EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id={rq} AND token_hash={tok} AND customer_contract_id={ct}
    AND company_id={co} AND customer_id={cu} AND used_at IS NULL AND revoked_at IS NULL)
  AND (SELECT count(*)=1 FROM public.companies) AND (SELECT count(*)=1 FROM public.customers)
  AND NOT EXISTS(SELECT FROM public.ediel_outbox) AND NOT EXISTS(SELECT FROM public.tenant_email_outbox)
  AND NOT EXISTS(SELECT FROM public.manual_email_outbox) AND NOT EXISTS(SELECT FROM gridex_first_z03.decisions)
  AND NOT EXISTS(SELECT FROM gridex_production_settings.term_versions)
  AND NOT EXISTS(SELECT FROM gridex_production_settings.offer_decisions) AND NOT EXISTS(SELECT FROM auth.users)
  AND NOT gridex_ediel_readiness.new_business_gate_enabled_v1() AND {pincheck};"""
svc="""SET LOCAL "request.jwt.claim.role"='service_role';
 SET LOCAL "request.jwt.claims"='{"role":"service_role"}'; SET LOCAL ROLE service_role;"""
begin="""BEGIN; SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='6s';
DO $mock$
DECLARE actor uuid := gen_random_uuid(); addr text := actor::text||'@example.invalid';
BEGIN
 INSERT INTO auth.users(id,email,email_confirmed_at) VALUES(actor,addr,now());
 INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(actor,addr,'Synthetic 1120','active');
 INSERT INTO public.admin_users(user_id,role,is_active) VALUES(actor,'super_admin',true);
 PERFORM set_config('price1120.actor',actor::text,true);
END $mock$;"""
actor="current_setting('price1120.actor')::uuid"
def lit(o):
    return "'"+json.dumps(o,separators=(',',':'),ensure_ascii=False).replace("'","''")+"'::jsonb"
def model(margin='-2',pay=False):
    m=dict(kind='quarter_hour',name='Kvartspris',adjustmentOrePerKwh=margin,monthlyFeeSekExVat='0',
           negativePrice='floor_zero',sharedUnusedCompensated=False)
    if pay: m.update(negativePrice='pay_negative_spot_only', accountingApproval='Synthetic 1120')
    return m
def publish(kind='production_contract',amount='-1'):
    terms=lit(dict(priceModel=model(amount),validFrom='2001-01-01',noticeScope='none',termsText='Syntetiska villkor'))
    return f"{svc} SELECT public.ediel_save_production_terms_v1({co},{actor},'{kind}',{terms})->>'id'; RESET ROLE;"
def checkid(value):
    assert re.fullmatch('[a-f0-9-]{36}',value), 'expected UUID'
    return value
def checkwait(holder,pid,mode):
    for _ in range(60):
        if read(holder,f"""SELECT pg_backend_pid()=any(pg_blocking_pids({pid})) AND EXISTS(
          SELECT FROM pg_locks waiter JOIN pg_locks holder USING(database,classid,objid,objsubid,locktype)
          WHERE waiter.locktype='advisory' AND waiter.pid={pid} AND NOT waiter.granted
          AND waiter.mode='{mode}' AND holder.pid=pg_backend_pid() AND holder.granted);""")=='t':return
        time.sleep(.025)
    raise RuntimeError('No verified wait on advisory lock '+mode)
def stale(p,call):
    assert read(p,f"""{svc}
     DO $$ BEGIN
      BEGIN PERFORM {call}; RAISE EXCEPTION 'missing_rejection';
      EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'production_price_version_changed' THEN RAISE; END IF; END;
     END$$; RESET ROLE; SELECT true;""")=='t'
def prices(a,b,pa,pb):
    old=checkid(read(a,begin+f"""
      INSERT INTO gridex_production_settings.offer_decisions(company_id,enabled,valid_from,reason,decided_by)
         VALUES({co},true,current_date - 1,'Synthetic 1120',{actor});
      INSERT INTO gridex_production_settings.term_versions(company_id,kind,price_model,valid_from,created_by)
         VALUES({co},'production_contract',{lit(model())},current_date - 1,{actor}) RETURNING id;"""))
    source=Path('../product940/test.sql').read_text()
    def data(key):
        text=source.split(' '+key+" jsonb:='",1)[1].split("';",1)[0].replace('variable_hourly','variable_monthly').replace('"consumption"','"production"')
        return json.loads(text)
    payload=data('payload');payload.update(name="Pris 1120",slug="pris-1120")
    pricing=data('pricing')
    pricing.update(interval_resolution='monthly',production=dict(enabled=True,price_model=model(),price_model_version_id=old,compensation_ore_per_kwh=None,compensation_sek_per_kwh=None,settlement_mode='self_billing',resolution='quarterly'))
    def command():
        return f"public.gridex_upsert_internal_contract_offer_v3({co},NULL,{lit(payload)},{lit(pricing)},{actor})"
    call=command()
    checkid(read(b,begin+publish()))
    send(a,svc+f" SELECT {call}#>>'{{offer,id}}'; RESET ROLE;")
    checkwait(b,pa,'ShareLock')
    assert read(b,'ROLLBACK; SELECT true;')=='t'
    offer=checkid(answer(a))
    saved=f"""SELECT energy_direction='production' AND commercial_snapshot->'production'={lit(pricing['production'])} FROM public.contract_offers WHERE id='{offer}' AND company_id={co};"""
    assert read(a,saved)=='t'
    print('PASS 79285 price writer first, verified ShareLock wait, writer rolled back, full offer saved with exact model and ID',flush=True)
    pricing['production']['price_model']=model('-3')
    stale(a,command())
    pricing['production']['price_model']=model()
    send(b,begin+publish())
    checkwait(a,pb,'ExclusiveLock')
    assert read(a,'ROLLBACK; SELECT true;')=='t'
    checkid(answer(b))
    assert read(b,'ROLLBACK; SELECT true;')=='t'
    print('PASS 79285 wrong amount refused and competing writer waits until offer transaction ends',flush=True)
    fresh=checkid(read(a,begin+f"""INSERT INTO gridex_production_settings.offer_decisions(company_id,enabled,valid_from,reason,decided_by)
         VALUES({co},true,current_date - 1,'Synthetic 1120',{actor});"""+publish(amount='-2')))
    pricing['production']['price_model_version_id']=fresh
    saved_command=command()
    offer=checkid(read(a,svc+f" SELECT {saved_command}#>>'{{offer,id}}'; RESET ROLE;"))
    saved=f"""SELECT energy_direction='production' AND commercial_snapshot->'production'={lit(pricing['production'])} FROM public.contract_offers WHERE id='{offer}' AND company_id={co};"""
    assert read(a,saved)=='t'
    assert checkid(read(a,publish()))!=fresh
    stale(a,saved_command)
    assert read(a,saved)=='t'
    assert read(a,'ROLLBACK; SELECT true;')=='t'
    print('PASS 79285 later same-session price version refuses stale resave and leaves previous draft intact',flush=True)
def solar(a):
    receipt=f"public.gridex_get_customer_contract_signature_receipt_v1({tok})"
    for pay in [False, True]:
        old=checkid(read(a,begin+f"""
          INSERT INTO gridex_production_settings.term_versions(company_id,kind,terms_text,price_model,valid_from,created_by,created_at)
          SELECT company_id,'receipt_terms','[Bolagets namn] syntetiskt', {lit(model(pay=pay))},
            gridex_production_settings.stockholm_day_v1(created_at),{actor},created_at-interval '1 minute'
          FROM public.customer_contracts WHERE id={ct} RETURNING id;"""))
        first=json.loads(read(a,svc+f" SELECT {receipt}->'order_terms'; RESET ROLE;"))
        terms=first['production_receipt_terms']
        assert terms['id']==old and ('optional_payment' in terms)==pay
        assert 'accountingApproval' not in terms['price_model'] and 'Synthetic 1120' not in str(terms)
        assert all(w in terms['examples'] for w in ['50 öre','48 öre','2, 1 eller 0','−10 öre'])
        if pay:assert 'betalar jag 10 öre' in terms['optional_payment']
        fresh=checkid(read(a,publish('receipt_terms','-2')))
        assert fresh!=old
        assert read(a,f"""SELECT gridex_production_settings.order_terms_v1({co},clock_timestamp())#>>'{{production_receipt_terms,id}}';""")==fresh
        proof=json.loads(read(a,svc+f" SELECT jsonb_build_object('t',{receipt}->'order_terms','r',{receipt}#>>'{{switch_start,review}}'); RESET ROLE;"))
        assert first==proof['t'] and re.fullmatch('[a-f0-9]{64}',proof['r'])
        ans=dict(payment_obligation=dict(accepted=True,version=first['payment_obligation']['version']),
                 switch_review=dict(review=proof['r'],early_version=None),
                 production_receipt_terms=dict(id=old,sha256=terms['sha256'],accepted=False))
        def sign():
            return f"public.gridex_finalize_customer_contract_signature_v4({tok},encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),'price1120',NULL,false,'{{}}',NULL,'Z03',{lit(ans)})"
        choice=ans['production_receipt_terms']
        for changes in ([dict(id=fresh),dict(sha256='0'*64)] + ([] if pay else [dict(accepted=True)])):
            ans['production_receipt_terms']=choice|changes
            assert read(a,f"""{svc}
              DO $$ BEGIN
                BEGIN PERFORM {sign()}; RAISE EXCEPTION 'missing_rejection';
                EXCEPTION WHEN serialization_failure THEN IF SQLERRM <> 'receipt_version_changed' THEN RAISE; END IF; END;
              END$$; RESET ROLE; SELECT signed_at IS NULL FROM public.customer_contracts WHERE id={ct};""")=='t'
        for yes in ([True,False] if pay else [False]):
            ans['production_receipt_terms']=choice|dict(accepted=yes)
            assert read(a,f"SAVEPOINT attempt; {svc} SELECT {sign()}->>'already_signed';")=='false'
            assert read(a,f"SELECT {sign()}->>'already_signed'; RESET ROLE;")=='true'
            assert read(a,f"""SELECT c.status='signed'
               AND c.signature_snapshot#>>'{{production_receipt_terms,id}}'='{old}'
               AND c.signature_snapshot#>>'{{production_receipt_terms,sha256}}'='{terms['sha256']}'
               AND c.signature_snapshot#>'{{production_receipt_terms,accepted}}'='{str(yes).lower()}'::jsonb
               AND (c.signature_snapshot#>>'{{production_receipt_terms,accepted_at}}' IS NOT NULL)={yes}
               AND gridex_production_settings.accepted_spot_payment_v1(c,'{old}')={yes}
               AND NOT gridex_production_settings.accepted_spot_payment_v1(c,'{fresh}')
               AND NOT EXISTS(SELECT FROM public.ediel_outbox)
               AND NOT EXISTS(SELECT FROM public.tenant_email_outbox)
               AND NOT EXISTS(SELECT FROM public.manual_email_outbox)
               FROM public.customer_contracts c WHERE c.id={ct};""")=='t'
            assert read(a,'ROLLBACK TO attempt; SELECT true;')=='t'
            print('PASS 79290 synthetic V4 frozen prior terms, recheck, opt-in available',pay,'accepted',yes,'same signature replay',flush=True)
        assert read(a,'ROLLBACK; SELECT true;')=='t'
@contextmanager
def session():
    p=sp.Popen(cmd,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE,bufsize=0)
    try:
        assert read(p,"SET client_min_messages=error; SET statement_timeout='8s'; "+checks)=='t','not matching isolated snapshot1062 with 79285'
        yield p,int(read(p,'SELECT pg_backend_pid();'))
    finally:
        if p.poll() is None:p.stdin.close()
        try:p.wait(timeout=10)
        except sp.TimeoutExpired:p.kill();p.wait()
fail=0
for test in [solar,prices]:
    print('BEGIN',test.__name__,flush=True)
    try:
        with session() as (a,pa), session() as (b,pb):
            if test==solar: solar(a)
            else: prices(a,b,pa,pb)
            assert read(a,checks)=='t' and read(b,checks)=='t'
            print('PASS both sessions clean',flush=True)
    except Exception:
        import traceback
        traceback.print_exc()
        fail+=1
sys.exit(fail)
