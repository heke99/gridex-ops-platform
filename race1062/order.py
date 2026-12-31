"""Client only. Requires committed seed1061 and inactive.sql in a disposable verify1061."""
import json, os, re, select, socket, subprocess as sp, sys, time
from pathlib import Path
from contextlib import contextmanager
if not __debug__: raise SystemExit(2)
assert len(sys.argv)==3 and os.getuid()!=0 and not any(k.startswith('PG') for k in os.environ)
assert Path.cwd()==Path('/workspace/gridex-kontroll/las337/race1062')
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
cmd=[PSQL,'-X','-qAt','-w','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-P','pager=off','-h',tmp,'-p','55007','-U','postgres','-d','postgres']
def send(p,sql):
    assert '\\' not in sql
    p.stdin.write((sql+'\n').encode());p.stdin.flush()
def answer(p):
    assert select.select([p.stdout],[],[],12)[0], 'Session timeout'
    z=p.stdout.readline()
    if not z:
        err=p.stderr.read(256).decode(errors='replace')
        raise RuntimeError('psql error '+str(re.findall(r'ERROR:\s+([A-Z0-9]{5})\b',err)))
    return z.strip().decode()
def read(p,sql):
    send(p,sql)
    return answer(p)
def uid(i):
    return f"'10610000-0000-4000-8000-{i:012d}'"
co,cu,ct,rq=[uid(i) for i in [1,2,7,8]]
inactive="'10620000-0000-4000-8000-000000000009'"
tok="encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex')"
version=sys.argv[2]
assert version in ('lock1056','order1063')
pins=json.loads(Path('../'+version+'/pins.json').read_text())
assert len(pins)==(5 if version=='lock1056' else 7)
for pin in pins:
    assert re.fullmatch(r'public\.[a-z_0-9]+\([a-z,\[\]]+\)',pin['target']) and re.fullmatch('[a-f0-9]{64}',pin['new'])
pincheck=' AND '.join(f"""(SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex')='{pin['new']}'
   FROM pg_proc WHERE oid='{pin['target']}'::regprocedure)""" for pin in pins)
checks=f"""SELECT current_setting('server_version_num')::integer/10000=17 AND current_setting('listen_addresses')=''
  AND inet_server_addr() IS NULL AND inet_client_addr() IS NULL AND current_setting('data_directory')='{tmp}/data'
  AND current_setting('session_replication_role')='origin' AND current_database()='postgres' AND session_user='postgres'
  AND current_setting('transaction_isolation')='read committed'
  AND EXISTS(SELECT FROM public.companies WHERE id={co} AND operating_environment='test' AND outbound_frozen
    AND NOT live_ediel_enabled AND NOT ediel_production_enabled)
  AND NOT EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled)
  AND NOT EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
  AND EXISTS(SELECT FROM public.customers WHERE id={cu} AND company_id={co} AND source='seed1061')
  AND EXISTS(SELECT FROM public.customer_addresses WHERE id={inactive} AND company_id={co} AND customer_id={cu} AND NOT is_active)
  AND EXISTS(SELECT FROM public.customer_contracts WHERE id={ct} AND company_id={co} AND customer_id={cu}
    AND start_date_source='internal_offer_switch' AND signed_at IS NULL AND status='pending_signature'
    AND legal_bundle_version_id={uid(14)} AND contract_price_snapshot_id={uid(18)})
  AND EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id={rq} AND token_hash={tok} AND customer_contract_id={ct}
    AND company_id={co} AND customer_id={cu} AND used_at IS NULL AND revoked_at IS NULL AND metadata ? 'accepted_order')
  AND 1=(SELECT count(*) FROM gridex_ediel_readiness.waiting_new_business
    WHERE customer_contract_id={ct} AND customer_id={cu} AND company_id={co} AND action='contract_sign'
      AND status='waiting' AND finished_at IS NULL AND channel='online_link' AND request_key={rq}::text)
  AND NOT gridex_ediel_readiness.new_business_gate_enabled_v1() AND {pincheck};"""
svc="""SET LOCAL "request.jwt.claim.role"='service_role';
 SET LOCAL "request.jwt.claims"='{"role":"service_role"}'; SET LOCAL ROLE service_role;"""
# Fetch the displayed terms once per session, before the competing transactions.
# Save only the synthetic answer in session-local state, outside the two write transactions.
original=f"""BEGIN;{svc}
WITH shown AS MATERIALIZED(SELECT public.gridex_get_customer_contract_signature_receipt_v1({tok}) x),
terms AS (SELECT x#>>'{{switch_start,review}}' rev,x#>>'{{order_terms,payment_obligation,version}}' ver,
  x#>'{{order_terms,production_receipt_terms}}' s FROM shown)
SELECT (jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version',ver),
  'switch_review',jsonb_build_object('review',rev,'early_version',NULL)) ||
  CASE WHEN s IS NULL THEN '{{}}'::jsonb ELSE jsonb_build_object('production_receipt_terms',
    jsonb_build_object('id',s->>'id','sha256',s->>'sha256','accepted',false)) END)::text AS original FROM terms
  WHERE current_role='service_role' AND rev ~ '^[0-9a-f]{{64}}$' AND ver='payment_obligation_v1'
ROLLBACK;"""
@contextmanager
def session():
    with sp.Popen(cmd,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE,cwd=tmp) as p:
        try:
            assert read(p,"SET client_min_messages=error; SET statement_timeout='8s'; SET idle_in_transaction_session_timeout='30s'; "+checks)=='t','Scope or pin mismatch'
            # ROLLBACK releases the locks taken while displaying the terms.
            before,after=original.split('ROLLBACK;')
            assert not after.strip() and ';' not in before.split('WITH shown')[-1]
            p.stdin.write((before.rstrip()+"\n\\gset\nROLLBACK;\nSELECT set_config('race1062.original',:'original',false) IS NOT NULL;\n").encode())
            p.stdin.flush(); assert answer(p)=='t'
            yield p
        finally:
            if p.poll() is None:
                p.stdin.close()
                try: p.wait(timeout=3)
                except sp.TimeoutExpired: p.kill()
call=f"""public.gridex_finalize_customer_contract_signature_v4({tok},
  encode(sha256(convert_to('192.0.2.61','UTF8')),'hex'),'race1062',NULL,false,'{{}}',NULL,'Z03',current_setting('race1062.original')::jsonb)"""
signed=f"""SELECT EXISTS(SELECT FROM public.customer_contracts ct JOIN public.customer_contract_signature_requests rq
    ON rq.customer_contract_id=ct.id AND ct.company_id=rq.company_id
  WHERE ct.id={ct} AND ct.company_id={co} AND rq.id={rq} AND ct.signed_at IS NOT NULL AND rq.used_at IS NOT NULL
    AND ct.signature_snapshot->'switch_review'=current_setting('race1062.original')::jsonb->'switch_review'
    AND rq.metadata->'order_answer'=current_setting('race1062.original')::jsonb)
  AND (SELECT count(*) FROM public.customer_contract_acceptances WHERE customer_contract_id={ct})=1
  AND EXISTS(SELECT FROM gridex_ediel_readiness.waiting_new_business WHERE customer_contract_id={ct} AND status='done' AND finished_at IS NOT NULL);"""
probes={
  'new_address':f"""INSERT INTO public.customer_addresses(company_id,customer_id,type,street_1,postal_code,city,country,is_active)
    VALUES({co},{cu},'registered','Provvägen 3','11111','Provstad','SE',true)""",
  'new_document':f"""INSERT INTO public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,template_version,
    rendered_body,content_sha256,sort_order) VALUES({uid(14)},'race1062','Provtext','villkor-7','Provtext',
    encode(sha256(convert_to('Provtext','UTF8')),'hex'),1062)""",
  'reactivate_address':f'UPDATE public.customer_addresses SET is_active=true WHERE id={inactive} AND NOT is_active',
  'active_address':f'PERFORM id FROM public.customer_addresses WHERE id={uid(9)} AND is_active FOR NO KEY UPDATE',
  'legal_document':f'PERFORM id FROM public.legal_bundle_version_documents WHERE legal_bundle_version_id={uid(14)} FOR NO KEY UPDATE',
  'price_snapshot':f'PERFORM id FROM public.contract_price_snapshots WHERE id={uid(18)} FOR NO KEY UPDATE',
  'customer_parent':f'PERFORM id FROM public.customers WHERE id={cu} FOR KEY SHARE',
  'legal_parent':f'PERFORM id FROM public.legal_bundle_versions WHERE id={uid(14)} FOR KEY SHARE',
  'site':f'PERFORM id FROM public.customer_sites WHERE id={uid(4)} FOR NO KEY UPDATE',
  'point':f'PERFORM id FROM public.metering_points WHERE id={uid(5)} FOR NO KEY UPDATE',
  'duplicate':f'PERFORM {call}',
}
def probe(key):
    return f"""BEGIN; SET LOCAL lock_timeout='650ms'; {svc if key=='duplicate' else ''}
      DO $race$
      BEGIN
        {probes[key]};
        IF NOT FOUND THEN RAISE EXCEPTION 'missing_fixture'; END IF;
        PERFORM set_config('race1062.outcome','ok',true);
      EXCEPTION WHEN lock_not_available THEN
        PERFORM set_config('race1062.outcome','blocked',true);
      END $race$;
      SELECT current_setting('race1062.outcome');ROLLBACK;"""
def rowlock(table,row):
    return f"""DO $check$
        BEGIN
          PERFORM id FROM public.{table} WHERE id={row} FOR UPDATE NOWAIT;
          IF NOT FOUND THEN RAISE EXCEPTION 'fixture_unavailable'; END IF;
          PERFORM set_config('race1062.lock','free',true);
        EXCEPTION WHEN lock_not_available THEN
          PERFORM set_config('race1062.lock','held',true);
        END $check$;
        SELECT current_setting('race1062.lock');"""
with session() as a, session() as b:
    ap=int(read(a,'SELECT pg_backend_pid();'))
    bp=int(read(b,'SELECT pg_backend_pid();'))
    assert ap!=bp
    wi=read(b,f"SELECT id FROM gridex_ediel_readiness.waiting_new_business WHERE customer_contract_id={ct} AND company_id={co} AND status='waiting';")
    assert re.fullmatch('[a-f0-9-]{36}',wi)
    resume=f"public.gridex_release_waiting_new_business_v1({co},'{wi}')"
    conflict=f"""SELECT pg_backend_pid()=ANY(pg_blocking_pids({bp})) AND EXISTS(
      SELECT FROM pg_locks waiter JOIN pg_locks holder USING(locktype,database,classid,objid,objsubid)
      WHERE waiter.pid={bp} AND NOT waiter.granted AND holder.pid=pg_backend_pid() AND holder.granted
        AND waiter.locktype='advisory' AND waiter.mode='ExclusiveLock' AND holder.mode='ExclusiveLock');"""
    for label,op in [('resume',resume), ('retry-v4',call)]:
        print(version,label,'checking lock order',flush=True)
        assert read(a,f"BEGIN; SELECT pg_try_advisory_xact_lock(gridex_production_settings.lock_key_v1({co}));")=='t'
        send(b,f"BEGIN; {svc} SELECT ({op}) IS NOT NULL;RESET ROLE;")
        deadline=time.monotonic()+3
        while read(a,conflict)!='t':
            assert time.monotonic()<deadline and not select.select([b.stdout],[],[],.01)[0], 'advisory wait not observed'
        c=read(a,rowlock('customers',cu))
        d=read(a,rowlock('legal_bundle_versions',uid(14)))
        assert read(a,conflict)=='t'
        print('observed while blocked on company lock: customer',c,'bundle',d,flush=True)
        assert read(a,'ROLLBACK; SELECT true;')=='t'
        assert answer(b)=='t',label
        assert read(b,signed)=='t','Signature evidence missing'
        assert read(b,f"{svc} SELECT ({call})->>'already_signed';RESET ROLE;")=='true'
        assert read(b,signed)=='t','Replayed signing changed evidence'
        if version=='lock1056':
            assert (c,d)==('held','held'), (label,c,d)
            print('REPRODUCED old inversion, not an approval',flush=True)
        else:
            assert (c,d)==('free','free'), (label,c,d)
            print('PASS company lock first',flush=True)
        assert read(a,'BEGIN; '+rowlock('customers',cu))=='held'
        assert read(a,rowlock('legal_bundle_versions',uid(14)))=='held'
        assert read(a,'ROLLBACK; SELECT true;')=='t'
        if label=='resume':
            for key in probes:
                send(a,probe(key))
                end=time.monotonic()+.56
                seen=False
                while time.monotonic()<end:
                    if read(b,f"SELECT pg_backend_pid()=ANY(pg_blocking_pids({ap}));")=='t':
                        seen=True;break
                    if select.select([a.stdout],[],[],.012)[0]: break
                status=answer(a)
                assert seen and status=='blocked',(key,seen,status)
                print('PASS',key,'held by resumed signing session until timeout',flush=True)
        assert read(b,'ROLLBACK;'+checks)=='t'
        assert read(a,'BEGIN; '+rowlock('customers',cu))=='free'
        assert read(a,rowlock('legal_bundle_versions',uid(14)))=='free'
        assert read(a,'ROLLBACK;'+checks)=='t'
    print(version,'order tests complete, both sessions rolled back. Synthetic data only.',flush=True)
