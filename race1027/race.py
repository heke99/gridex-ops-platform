"""A two-session replacement for only the last, negative-case commit in batch1022."""
from concurrent.futures import ThreadPoolExecutor
from collections import Counter
import hashlib, json, os, re, select, socket, subprocess as sp, time
from pathlib import Path


def publish(ctx):
    """Call after rollback of the deliberate fail-before-audit test, never as a standalone runner."""
    assert __debug__ and os.getuid()!=0 and not any(k.startswith("PG") for k in os.environ)
    assert ctx["db"]=="case_negative" and ctx["area"]==Path("/workspace/gridex-kontroll/las337/batch1022")
    tmp=ctx["tmp"]
    assert re.fullmatch(r"/dev/shm/c1007-[a-zA-Z0-9_-]+",tmp)
    assert Path(tmp).resolve()==Path(tmp) and Path(tmp,"data").resolve()==Path(tmp,"data")
    assert Path(tmp,"data","PG_VERSION").read_text().strip()=="17" and Path(tmp,".s.PGSQL.55007").is_socket()
    for family in (socket.AF_INET,socket.AF_INET6):
        try:
            with socket.socket(family):pass
        except PermissionError:continue
        raise AssertionError("network must be blocked by fixture parent")
    assert ctx["pg"]==Path("/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin")
    assert hashlib.sha256(ctx["raw"]).hexdigest()==ctx["source"]["sourceSha256"]=="f197c0e624dd73762aea344279a436e45f26a6757878a569769f7a0d5f61320c"
    assert len(ctx["data"])==len(ctx["rec"]["records"])==374
    assert Counter(o["reason"] for o in ctx["owners"].values())==Counter({None:87,"route":86})
    log,query,lit,doc=map(ctx.__getitem__,("log","query","literal","doc"))
    decision,preview=ctx["decision"],ctx["preview"]
    assert decision["published"] is False and preview["published"] is False
    assert preview["bindingSha256"]==decision["bindingSha256"]==ctx["binding"]
    assert preview["previewId"]==decision["previewId"]==ctx["source"]["previewId"]
    assert re.fullmatch("[0-9a-f]{64}",ctx["binding"])
    actor=lit(ctx["uid"])
    assert ctx["actor"]==actor and lit(decision["previewId"])==ctx["ref"]
    args=','.join([actor,ctx["ref"],doc(ctx["rec"]["plan"]),doc(ctx["rec"]["records"]),lit(ctx["binding"])])
    assert ctx["follow"]==args and "\n" not in args and "\r" not in args
    assert ctx["proofs"][:4]==["gridex_registry_import."+k for k in ("xml_previews","write_previews","xml_file_decisions","write_decisions")]
    guard="""SET statement_timeout='8000ms'; SET client_min_messages=error;
DO $local$ BEGIN
 IF (current_database()='case_negative' AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
    AND current_setting('server_version_num')::integer/10000=17 AND current_setting('data_directory')="""+lit(tmp+"/data")+"""
    AND current_setting('statement_timeout')='8s' AND current_setting('transaction_isolation')='read committed')
    IS NOT TRUE THEN RAISE EXCEPTION 'isolated_race_fixture_required'; END IF;
END $local$;
"""
    audit="select count(*) from public.audit_logs where action='registry_electricity_source_committed';"
    proofs=ctx["image"](ctx["proofs"][:4])
    initial=query("race decision before",guard+proofs)
    assert query("race journal before",guard+audit)=="0"
    cmd=[ctx["pg"]/"psql","-X","-qAt","-w","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose",
         "-h",tmp,"-p","55007","-U","postgres","-d","case_negative"]
    prefix="SELECT public.ediel_commit_registry_changes_v1("
    statement=(prefix+args+");\n").encode()
    log("race identical statement SHA256",hashlib.sha256(statement).hexdigest())
    # Proof of overlap is collected by an independent controller, using only
    # PG catalog views. This SHARE lock is compatible with ordinary reads.
    # Both real RPCs wait inside lock_import_graph_v1 for SHARE ROW EXCLUSIVE.
    arrivals="""DO $wait$
DECLARE n integer;
BEGIN
 LOOP
   PERFORM pg_stat_clear_snapshot();
   SELECT count(DISTINCT a.application_name) INTO n
     FROM pg_stat_activity a JOIN pg_locks l ON a.pid=l.pid
    WHERE a.datname=current_database() AND a.state='active'
      AND a.application_name IN ('race1027_a','race1027_b')
      AND position('SELECT public.ediel_commit_registry_changes_v1(' IN a.query)>0
      AND l.locktype='relation' AND l.relation='auth.users'::regclass
      AND l.mode='ShareRowExclusiveLock' AND NOT l.granted;
   EXIT WHEN n=2;
   IF clock_timestamp()-statement_timestamp()>interval '3 seconds' THEN
      RAISE EXCEPTION 'both_calls_did_not_reach_publication_lock'; END IF;
   PERFORM pg_sleep(0.005);
 END LOOP;
END $wait$;
COMMIT;
SELECT 'released-two';
"""
    # Never permit psql to print raw statements or private context into the log.
    def worker(tag):
        pre=guard+"SET application_name='race1027_"+tag+"'; SET ROLE service_role;\n"+"""
DO $worker$ BEGIN
 IF current_user<>'service_role' OR current_setting('role')<>'service_role'
    OR current_setting('statement_timeout')<>'8s'
 THEN RAISE EXCEPTION 'worker_scope_or_limit_changed'; END IF;
END $worker$;
SELECT pg_backend_pid();
"""
        started=time.monotonic()
        result=sp.run(cmd,cwd=tmp,capture_output=True,input=pre.encode()+statement,timeout=15)
        lines=result.stdout.decode().strip().splitlines()
        assert lines and lines[0].isdigit(),("worker setup failed",tag,result.returncode)
        pid=int(lines[0])
        if result.returncode==0:
            assert len(lines)==2
            value=json.loads(lines[1])
            status="receipt"
        else:
            assert result.returncode==3 and len(lines)==1,("worker failure",tag,result.returncode)
            err=result.stderr.decode(errors="replace").splitlines()
            # Match both SQLSTATE and the complete server message.
            messages=[m.groups() for line in err if (m:=re.search(r"ERROR:\s+([0-9A-Z]{5}):\s+(.+)$",line))]
            if messages==[("P0001","ediel_registry_simulation_stale")]:status="stale"
            elif messages==[("57014","canceling statement due to statement timeout")]:status="timeout"
            else:raise AssertionError(("unexpected SQL error",tag,[m[0] for m in messages]))
            value=None
        return pid,status,value,round(time.monotonic()-started,3)

    with sp.Popen(cmd,cwd=tmp,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE) as gate:
        try:
            gate.stdin.write((guard+"BEGIN; LOCK TABLE auth.users IN SHARE MODE; SELECT 'gate-ready';\n").encode())
            gate.stdin.flush()
            assert select.select([gate.stdout],[],[],10)[0] and gate.stdout.readline().strip()==b"gate-ready"
            with ThreadPoolExecutor(max_workers=2) as pool:
                tasks=[pool.submit(worker,t) for t in ("a","b")]
                out,err=gate.communicate(arrivals.encode(),timeout=10)
                assert gate.returncode==0 and out.strip()==b"released-two","missing proof of concurrent RPC entry"
                log("race verified simultaneous wait at auth.users inside both commit RPCs")
                results=[task.result() for task in tasks]
        finally:
            if gate.poll() is None:
                gate.kill()
                gate.communicate()
    assert results[0][0]!=results[1][0]
    log("race outcomes and wall seconds",[(s,t) for pid,s,v,t in results])
    receipts=[v for pid,s,v,t in results if s=="receipt"]
    assert len(receipts) in (1,2) and all(v==receipts[0] for v in receipts),"expected a single distinct commit receipt"
    saved=receipts[0]
    assert set(saved)=={"decisionId","planId","bindingSha256","uiRunId","receiptId","published"}
    assert saved["published"] is True and saved["decisionId"]==decision["decisionId"] and saved["bindingSha256"]==ctx["binding"]
    assert all(re.fullmatch("[0-9a-f-]{36}",saved[k]) for k in ("receiptId","planId","uiRunId","decisionId"))
    assert query("race decision unchanged",guard+proofs)==initial
    assert query("race single publication journal",guard+audit)=="1"
    assert query("race single published plan",guard+"SELECT count(*) FROM gridex_registry_import.publication_plans;")=="1"
    assert query("race matching journal",guard+"""
SELECT count(*) FROM public.audit_logs l WHERE l.action='registry_electricity_source_committed'
AND l.id="""+lit(saved["receiptId"])+" AND l.actor_user_id="+actor+" AND l.entity_id="+lit(saved["uiRunId"])+"""
AND l.metadata @> """+doc({"decisionId":saved["decisionId"],"planId":saved["planId"],
    "bindingSha256":saved["bindingSha256"],"previewId":decision["previewId"],"sourceSha256":ctx["source"]["sourceSha256"]})+"::jsonb;")=="1"
    ctx["invariant"]("race","1|1|1|1|1|1")
    log("PASS two overlapping real local RPCs, one distinct published receipt and unchanged decision")
    return saved
