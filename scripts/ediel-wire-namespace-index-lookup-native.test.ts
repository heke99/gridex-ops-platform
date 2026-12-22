// ediel-defect: A-NAMNRYMD-TRIGGER, A-KVITTENSUPPSLAG-INDEX
// Rättningsplan steg 1 (S1-C), underlag A §4 "Efficiency hotspots".
//
// A-NAMNRYMD-TRIGGER: gridex_ediel_wire_namespace.reserve() ran on every
// outbound ediel_messages write (ACKs included). For a row without coverage it
// scanned every outbound row of the environment, hashed each payload and
// SQL-tokenized every row without coverage. 20261208530000 inspects those
// legacy rows into a ledger and turns the check into one index lookup per key.
// The result must stay the same, so every case runs once with the predecessor
// body from 20260930171116 ("before") and once with the fix ("after") and the
// outcomes and namespace rows must be identical. Where they deliberately
// differ, the fix fails closed: a ledger built with other key-deciding bodies
// stops reservations until inspect_legacy_v1() rebuilds it.
//
// A-KVITTENSUPPSLAG-INDEX: the ACK lookups by reference had no index that
// starts with the reference. 20261208530100-20261208531100 add them, one index
// and one table per file and transaction. EXPLAIN must show them, also for the
// generic plan that PostgREST's bound parameters can get.
//
// Disposable local Supabase only. Each case runs in ONE psql transaction that
// ends in ROLLBACK. Legacy rows are stored with session_replication_role=replica,
// which is exactly the shape of a row written before 20260930171116 (no
// coverage). The role is switched with SET LOCAL, not set_config(): the local
// postgres role is not a superuser and may only set this parameter through the
// SET statement that supautils intercepts. The namespace owner (reserve and the public RPC) runs unmocked. A
// new outbound row is admitted in its BEFORE INSERT trigger order: reserve(NEW),
// then the row is stored. "after" re-applies 20261208530000 (the only
// transactional file) inside the transaction, which also shows that the
// backfill is idempotent on a stack that already ran it. Synthetic references
// only; no personal data.
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {describe,expect,it} from 'vitest'

const DB='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const MIGRATIONS=join(__dirname,'..','supabase','migrations')
const FIX='20261208530000_ediel_wire_namespace_legacy_ledger.sql'
const PREDECESSOR='20260930171116_ediel_wire_reference_namespace.sql'
const PREDECESSOR_RESERVE_SHA256='7ac69889ebbdcece738eaa5f344d38bef185dd135bcf0363206f160cf188d015'
const lit=(value:unknown)=>"'"+String(value).replaceAll("'","''")+"'"
type Mode='before'|'after'
type Env='test'|'production'
type Row={id:string;company:string;env:Env;family:string;raw:string}

function install(mode:Mode):string{
 if(mode==='after')return readFileSync(join(MIGRATIONS,FIX),'utf8').replace(/^BEGIN;$/m,'').replace(/^COMMIT;$/m,'')
 const source=readFileSync(join(MIGRATIONS,PREDECESSOR),'utf8')
 const start=source.indexOf('CREATE FUNCTION gridex_ediel_wire_namespace.reserve(m public.ediel_messages)')
 const end=source.indexOf('END $$;',start)
 if(start<0||end<0)throw Error('predecessor_reserve_missing')
 return `CREATE OR REPLACE${source.slice(start+'CREATE'.length,end+'END $$;'.length)}
DO $check$BEGIN IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_ediel_wire_namespace.reserve(public.ediel_messages)'::regprocedure)<>${lit(PREDECESSOR_RESERVE_SHA256)} THEN RAISE EXCEPTION 'predecessor_body_mismatch';END IF;END$check$;`
}

// Rows written by other suites on a shared shard stack are given coverage
// inside this rolled-back transaction, in both modes, so only this file's
// synthetic rows can be legacy rows here.
const PRELUDE=`SET LOCAL client_min_messages=warning;
SET LOCAL statement_timeout='120s';
SET LOCAL track_functions='all';
CREATE FUNCTION pg_temp.attempt(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN EXECUTE p_sql; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $f$;
CREATE FUNCTION pg_temp.candidate(p_id uuid,p_company uuid,p_env text,p_family text,p_raw text) RETURNS public.ediel_messages LANGUAGE sql AS $f$
 SELECT jsonb_populate_record(NULL::public.ediel_messages,jsonb_build_object('id',p_id,'company_id',p_company,'environment',p_env,'direction','outbound',
  'message_standard','edifact','message_family',p_family,'message_code',p_family,'status','sent','raw_payload',p_raw)) $f$;
CREATE FUNCTION pg_temp.store(p_id uuid,p_company uuid,p_env text,p_family text,p_raw text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 SET LOCAL session_replication_role=replica;
 INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload)
  VALUES(p_id,p_company,p_env,'outbound','edifact',p_family,p_family,'sent',p_raw);
 SET LOCAL session_replication_role=origin;
END $f$;
CREATE FUNCTION pg_temp.admit(p_id uuid,p_company uuid,p_env text,p_family text,p_raw text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 PERFORM gridex_ediel_wire_namespace.reserve(pg_temp.candidate(p_id,p_company,p_env,p_family,p_raw));
 PERFORM pg_temp.store(p_id,p_company,p_env,p_family,p_raw);
END $f$;
CREATE FUNCTION pg_temp.rewrite(p_id uuid,p_raw text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r public.ediel_messages;
BEGIN
 SELECT * INTO STRICT r FROM public.ediel_messages WHERE id=p_id;
 r.raw_payload:=p_raw;
 PERFORM gridex_ediel_wire_namespace.reserve(r);
 SET LOCAL session_replication_role=replica;
 UPDATE public.ediel_messages SET raw_payload=p_raw WHERE id=p_id;
 SET LOCAL session_replication_role=origin;
END $f$;
CREATE FUNCTION pg_temp.turn_inbound(p_id uuid) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r public.ediel_messages;
BEGIN
 SELECT * INTO STRICT r FROM public.ediel_messages WHERE id=p_id;
 r.direction:='inbound';
 PERFORM gridex_ediel_wire_namespace.reserve(r);
 SET LOCAL session_replication_role=replica;
 UPDATE public.ediel_messages SET direction='inbound' WHERE id=p_id;
 SET LOCAL session_replication_role=origin;
END $f$;
-- A write with the trigger switched off (no reserve()).
CREATE FUNCTION pg_temp.bypass_rewrite(p_id uuid,p_raw text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 SET LOCAL session_replication_role=replica;
 UPDATE public.ediel_messages SET raw_payload=p_raw WHERE id=p_id;
 SET LOCAL session_replication_role=origin;
END $f$;
CREATE FUNCTION pg_temp.bypass_environment(p_id uuid,p_env text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 SET LOCAL session_replication_role=replica;
 UPDATE public.ediel_messages SET environment=p_env WHERE id=p_id;
 SET LOCAL session_replication_role=origin;
END $f$;
-- The documented follow-up after such writes; a no-op on a stack without the fix.
CREATE FUNCTION pg_temp.rebuild() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 IF to_regprocedure('gridex_ediel_wire_namespace.inspect_legacy_v1()') IS NOT NULL THEN
  EXECUTE 'SELECT gridex_ediel_wire_namespace.inspect_legacy_v1()';
 END IF;
END $f$;
CREATE FUNCTION pg_temp.remove(p_id uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
 SET LOCAL session_replication_role=replica;
 DELETE FROM public.ediel_messages WHERE id=p_id;
 SET LOCAL session_replication_role=origin;
END $f$;
CREATE FUNCTION pg_temp.state(p_ids uuid[]) RETURNS jsonb LANGUAGE sql AS $f$
 SELECT jsonb_build_object(
  'reservations',(SELECT coalesce(jsonb_agg(jsonb_build_object('environment',r.environment,'sender',r.sender_namespace,'application',r.application_namespace,
    'kind',r.reference_kind,'value',r.wire_reference,'message',r.source_message_id,'company',r.company_id,'sha256',r.first_payload_sha256)
    ORDER BY r.environment,r.sender_namespace,r.application_namespace,r.reference_kind,r.wire_reference),'[]')
   FROM gridex_ediel_wire_namespace.reservations r WHERE r.source_message_id=ANY(p_ids)),
  'coverage',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.source_message_id),'[]') FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=ANY(p_ids)),
  'messages',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'company',e.company_id,'environment',e.environment,'direction',e.direction,'raw',e.raw_payload) ORDER BY e.id),'[]')
   FROM public.ediel_messages e WHERE e.id=ANY(p_ids))) $f$;
CREATE FUNCTION pg_temp.counters() RETURNS jsonb LANGUAGE sql AS $f$
 SELECT jsonb_build_object(
  'keys',(SELECT coalesce(sum(calls),0) FROM pg_stat_xact_user_functions WHERE schemaname='gridex_ediel_wire_namespace' AND funcname='keys'),
  'tokens',(SELECT coalesce(sum(calls),0) FROM pg_stat_xact_user_functions WHERE schemaname='gridex_utilts_binding' AND funcname='wire_tokens_v1'),
  'tables',(SELECT coalesce(jsonb_object_agg(schemaname||'.'||relname,jsonb_build_object('seq',seq_scan,'idx',coalesce(idx_scan,0))),'{}')
   FROM pg_stat_xact_user_tables WHERE (schemaname,relname) IN(('public','ediel_messages'),('gridex_ediel_wire_namespace','legacy_keys'),('gridex_ediel_wire_namespace','legacy_sources')))) $f$;
CREATE FUNCTION pg_temp.ledger(p_ids uuid[]) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE n bigint;
BEGIN
 IF to_regclass('gridex_ediel_wire_namespace.legacy_sources') IS NULL THEN RETURN NULL; END IF;
 EXECUTE 'SELECT count(DISTINCT source_message_id) FROM gridex_ediel_wire_namespace.legacy_sources WHERE source_message_id=ANY($1)' INTO n USING p_ids;
 RETURN n;
END $f$;
CREATE FUNCTION pg_temp.plan(p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE result jsonb; BEGIN EXECUTE 'EXPLAIN (FORMAT JSON) '||p_sql INTO result; RETURN result->0; END $f$;
CREATE TEMP TABLE steps(n integer PRIMARY KEY,outcome text NOT NULL);
INSERT INTO gridex_ediel_wire_namespace.coverage(source_message_id,payload_sha256,company_id,environment)
 SELECT e.id,encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex'),coalesce(e.company_id,'00000000-0000-0000-0000-000000000000'::uuid),e.environment
 FROM public.ediel_messages e WHERE e.direction='outbound' AND left(e.raw_payload,3) IN('UNA','UNB')
  AND NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=e.id AND c.payload_sha256=encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex'))
 ON CONFLICT(source_message_id) DO UPDATE SET payload_sha256=EXCLUDED.payload_sha256;
`

function psql<T>(input:string):T{
 if(process.env.NEXT_PUBLIC_SUPABASE_URL!=='http://127.0.0.1:54321')throw Error('owned_native_local_only')
 const out=execFileSync('psql',[DB,'-XAtq','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:180000,maxBuffer:8_000_000}).trim().split('\n').filter(Boolean)
 return JSON.parse(out[out.length-1]) as T
}

const tag=()=>randomUUID().replaceAll('-','').slice(0,10).toUpperCase()
const utilts=(o:{sender:string;env:Env;interchange:string;document:string;ide:string})=>
 `UNB+UNOC:3+${o.sender}:14+DSO:14+261207:1200+${o.interchange}++23-DDQ-E66-T${o.env==='test'?'++++1':''}'UNH+1+UTILTS:D:04A:UN:E5SE5A'BGM+E66+${o.document}+9'NAD+MS+${o.sender}::9'IDE+24+${o.ide}'UNT+5+1'UNZ+1+${o.interchange}'`
// Outbound EDIFACT that keys() cannot qualify (family outside the namespace).
const mscons=(o:{sender:string;env:Env;interchange:string})=>
 `UNB+UNOC:3+${o.sender}:14+DSO:14+261207:1200+${o.interchange}++23-DDQ-E66-T${o.env==='test'?'++++1':''}'UNH+1+MSCONS:D:04B:UN:E5SE2B'BGM+7+M${o.interchange}+9'UNT+3+1'UNZ+1+${o.interchange}'`
const row=(company:string,env:Env,raw:string,family='UTILTS'):Row=>({id:randomUUID(),company,env,family,raw})
const args=(r:Row)=>`${lit(r.id)},${lit(r.company)},${lit(r.env)},${lit(r.family)},${lit(r.raw)}`
const legacy=(r:Row)=>`SELECT pg_temp.store(${args(r)});`
const admit=(r:Row)=>`SELECT pg_temp.admit(${args(r)})`
const rpc=(company:string,id:string)=>`SELECT public.ediel_reserve_wire_reference_namespace_v1(${lit(company)},${lit(id)})`
const rewrite=(id:string,raw:string)=>`SELECT pg_temp.rewrite(${lit(id)},${lit(raw)})`
const inbound=(id:string)=>`SELECT pg_temp.turn_inbound(${lit(id)})`
const remove=(id:string)=>`SELECT pg_temp.remove(${lit(id)})`
const bypassRewrite=(id:string,raw:string)=>`SELECT pg_temp.bypass_rewrite(${lit(id)},${lit(raw)})`
const bypassInsert=(r:Row)=>`SELECT pg_temp.store(${args(r)})`
const bypassEnvironment=(id:string,env:Env)=>`SELECT pg_temp.bypass_environment(${lit(id)},${lit(env)})`
const REBUILD='SELECT pg_temp.rebuild()'

type Case={name:string;legacy:Row[];steps:string[];ids:string[];expected:string[];ledger?:number}
type Outcome={steps:string[];state:unknown;ledger:number|null}
function runCase(mode:Mode,c:Case):Outcome{
 const steps=c.steps.map((step,n)=>`INSERT INTO pg_temp.steps VALUES(${n},pg_temp.attempt($step$${step}$step$));`).join('\n')
 return psql<Outcome>(`BEGIN;
${PRELUDE}
${c.legacy.map(legacy).join('\n')}
${install(mode)}
${steps}
SELECT jsonb_build_object('steps',(SELECT coalesce(jsonb_agg(outcome ORDER BY n),'[]') FROM pg_temp.steps),
 'state',pg_temp.state(ARRAY[${c.ids.map(id=>lit(id)+'::uuid').join(',')}]::uuid[]),
 'ledger',pg_temp.ledger(ARRAY[${c.ids.map(id=>lit(id)+'::uuid').join(',')}]::uuid[]));
ROLLBACK;`)
}

const COLLISION='ediel_wire_reference_namespace_collision'
const UNQUALIFIED='ediel_wire_reference_legacy_source_unqualified'
const INVALID='ediel_wire_reference_source_invalid'

function cases():Case[]{
 const a=randomUUID(),b=randomUUID(),s=()=>'S'+tag(),i=()=>'I'+tag(),d=()=>'D'+tag(),t=()=>'T'+tag()
 const list:Case[]=[]
 {
  const sender=s(),I1=i(),D1=d(),T1=t()
  const old=row(a,'test',utilts({sender,env:'test',interchange:I1,document:D1,ide:T1}))
  const unb=row(b,'test',utilts({sender,env:'test',interchange:I1,document:d(),ide:t()}))
  const bgm=row(b,'test',utilts({sender,env:'test',interchange:i(),document:D1,ide:t()}))
  const ide=row(b,'test',utilts({sender,env:'test',interchange:i(),document:d(),ide:T1}))
  const free=row(b,'test',utilts({sender,env:'test',interchange:i(),document:d(),ide:t()}))
  list.push({name:'a legacy row keeps its UNB, BGM and IDE across tenants',legacy:[old],steps:[admit(unb),admit(bgm),admit(ide),admit(free)],
   ids:[old.id,unb.id,bgm.id,ide.id,free.id],expected:[COLLISION,COLLISION,COLLISION,'ok']})
 }
 {
  const sender=s(),I1=i(),D1=d(),T1=t()
  const old=row(a,'production',utilts({sender,env:'production',interchange:I1,document:D1,ide:T1}))
  const testTwin=row(b,'test',utilts({sender,env:'test',interchange:I1,document:D1,ide:T1}))
  const prodUnb=row(b,'production',utilts({sender,env:'production',interchange:I1,document:d(),ide:t()}))
  list.push({name:'a legacy row only counts in its own environment',legacy:[old],steps:[admit(testTwin),admit(prodUnb)],
   ids:[old.id,testTwin.id,prodUnb.id],expected:['ok',COLLISION]})
 }
 {
  const sender=s()
  const old=row(a,'test',utilts({sender,env:'test',interchange:i(),document:d(),ide:t()}))
  const copy={...old,id:randomUUID(),company:b}
  const free=row(b,'test',utilts({sender,env:'test',interchange:i(),document:d(),ide:t()}))
  list.push({name:'a legacy row reserved at send stays owned by its tenant',legacy:[old],
   steps:[rpc(b,old.id),rpc(a,old.id),rpc(a,old.id),admit(copy),admit(free)],
   ids:[old.id,copy.id,free.id],expected:[INVALID,'ok','ok',COLLISION,'ok']})
 }
 {
  const sender=s()
  const bad=row(a,'test',mscons({sender,env:'test',interchange:i()}),'OTHER')
  const testRow=row(b,'test',utilts({sender,env:'test',interchange:i(),document:d(),ide:t()}))
  const prodRow=row(b,'production',utilts({sender,env:'production',interchange:i(),document:d(),ide:t()}))
  list.push({name:'an unqualified legacy row blocks its environment until it is gone',legacy:[bad],
   steps:[admit(testRow),admit(prodRow),rpc(a,bad.id),remove(bad.id),admit(testRow)],
   ids:[bad.id,testRow.id,prodRow.id],expected:[UNQUALIFIED,'ok',INVALID,'ok','ok']})
 }
 {
  const sender=s(),first={interchange:i(),document:d(),ide:t()},second={interchange:i(),document:d(),ide:t()}
  const one=row(a,'test',utilts({sender,env:'test',...first})),two=row(a,'test',utilts({sender,env:'test',...second}))
  const n1=row(b,'test',utilts({sender,env:'test',...first})),n2=row(b,'test',utilts({sender,env:'test',...second}))
  list.push({name:'a deleted or inbound legacy row no longer counts',legacy:[one,two],
   steps:[admit(n1),remove(one.id),admit(n1),admit(n2),inbound(two.id),admit(n2)],
   ids:[one.id,two.id,n1.id,n2.id],expected:[COLLISION,'ok','ok',COLLISION,'ok','ok']})
 }
 {
  const sender=s(),D1=d()
  const one=row(a,'test',utilts({sender,env:'test',interchange:i(),document:D1,ide:t()}))
  const two=row(b,'test',utilts({sender,env:'test',interchange:i(),document:D1,ide:t()}))
  const free=row(a,'test',utilts({sender,env:'test',interchange:i(),document:d(),ide:t()}))
  list.push({name:'two legacy rows sharing a reference block each other',legacy:[one,two],
   steps:[rpc(a,one.id),rpc(b,two.id),admit(free)],ids:[one.id,two.id,free.id],expected:[COLLISION,COLLISION,'ok']})
 }
 {
  const sender=s(),before={interchange:i(),document:d(),ide:t()},I4=i()
  const old=row(a,'test',utilts({sender,env:'test',...before}))
  const replaced=utilts({sender,env:'test',interchange:I4,document:d(),ide:t()})
  const formerKeys=row(b,'test',utilts({sender,env:'test',...before}))
  const newUnb=row(b,'test',utilts({sender,env:'test',interchange:I4,document:d(),ide:t()}))
  list.push({name:'a legacy row rewritten through the trigger counts with its new bytes',legacy:[old],
   steps:[rewrite(old.id,replaced),admit(formerKeys),admit(newUnb)],ids:[old.id,formerKeys.id,newUnb.id],expected:['ok','ok',COLLISION]})
 }
 {
  const sender=s(),before={interchange:i(),document:d(),ide:t()},changed={interchange:i(),document:d(),ide:t()},added={interchange:i(),document:d(),ide:t()}
  const old=row(a,'test',utilts({sender,env:'test',...before}))
  const late=row(a,'test',utilts({sender,env:'test',...added}))
  const formerKeys=row(b,'test',utilts({sender,env:'test',...before}))
  const changedKeys=row(b,'test',utilts({sender,env:'test',...changed}))
  const addedKeys=row(b,'test',utilts({sender,env:'test',...added}))
  list.push({name:'rows changed or added with the trigger off count once the ledger is rebuilt',legacy:[old],
   steps:[bypassRewrite(old.id,utilts({sender,env:'test',...changed})),bypassInsert(late),REBUILD,admit(formerKeys),admit(changedKeys),admit(addedKeys)],
   ids:[old.id,late.id,formerKeys.id,changedKeys.id,addedKeys.id],expected:['ok','ok','ok','ok',COLLISION,COLLISION],ledger:2})
 }
 {
  const sender=s(),I1=i()
  const old=row(a,'test',utilts({sender,env:'test',interchange:I1,document:d(),ide:t()}))
  const prodUnb=row(b,'production',utilts({sender,env:'production',interchange:I1,document:d(),ide:t()}))
  const testUnb=row(b,'test',utilts({sender,env:'test',interchange:I1,document:d(),ide:t()}))
  list.push({name:'a row moved to another environment with the trigger off counts there once the ledger is rebuilt',legacy:[old],
   steps:[REBUILD,bypassEnvironment(old.id,'production'),REBUILD,admit(prodUnb),admit(testUnb)],
   ids:[old.id,prodUnb.id,testUnb.id],expected:['ok','ok','ok',COLLISION,'ok']})
 }
 {
  const sender=s()
  const fresh=row(a,'test',utilts({sender,env:'test',interchange:i(),document:d(),ide:t()}))
  const copy={...fresh,id:randomUUID(),company:b}
  list.push({name:'a covered row is retry-stable and keeps its references',legacy:[],
   steps:[admit(fresh),rpc(a,fresh.id),admit(copy)],ids:[fresh.id,copy.id],expected:['ok','ok',COLLISION]})
 }
 return list
}

describe('wire-namespace reservation without the full legacy scan (A-NAMNRYMD-TRIGGER)',()=>{
 for(const c of cases())it(`same result before and after: ${c.name}`,()=>{
  const before=runCase('before',c),after=runCase('after',c)
  expect(before.steps).toEqual(c.expected)
  expect(after.steps).toEqual(before.steps)
  expect(after.state).toEqual(before.state)
  // Every legacy row was inspected into the ledger.
  expect(after.ledger).toBe(c.ledger??c.legacy.length)
 },180000)

 it('fails closed when a key-deciding body changes, until the ledger is rebuilt',()=>{
  const a=randomUUID(),b=randomUUID(),sender='S'+tag()
  const refs=()=>({interchange:'I'+tag(),document:'D'+tag(),ide:'T'+tag()})
  const old=row(a,'test',utilts({sender,env:'test',...refs()}))
  const covered=row(a,'test',utilts({sender,env:'test',...refs()}))
  const fresh=row(b,'test',utilts({sender,env:'test',...refs()}))
  const fresh2=row(b,'test',utilts({sender,env:'test',...refs()}))
  const fresh3=row(b,'test',utilts({sender,env:'test',...refs()}))
  const copy={...old,id:randomUUID(),company:b}
  // What a later migration does: replace the body (here: append a comment),
  // or change a function option with ALTER FUNCTION ... SET.
  const redefine=(fn:string)=>`DO $r$DECLARE f record;BEGIN
 SELECT p.prosrc,pg_get_functiondef(p.oid) d INTO STRICT f FROM pg_proc p WHERE p.oid=${lit(fn)}::regprocedure;
 EXECUTE replace(f.d,f.prosrc,f.prosrc||E'\\n-- redefined by a later migration\\n');END$r$;`
  const step=(n:number,sql:string)=>`INSERT INTO pg_temp.steps VALUES(${n},pg_temp.attempt($step$${sql}$step$));`
  const out=psql<{steps:string[];fingerprints:number}>(`BEGIN;
${PRELUDE}
${legacy(old)}
${install('after')}
${step(0,admit(covered))}
${redefine('gridex_ediel_wire_namespace.keys(text)')}
${step(1,admit(fresh))}
${step(2,rpc(a,covered.id))}
${step(3,admit(copy))}
${step(4,REBUILD)}
${step(5,admit(fresh))}
${step(6,admit(copy))}
${redefine('gridex_utilts_binding.wire_tokens_v1(text)')}
${step(7,admit(fresh2))}
${step(8,REBUILD)}
${step(9,admit(fresh2))}
ALTER FUNCTION gridex_ediel_wire_namespace.keys(text) SET search_path=pg_catalog,public;
${step(10,admit(fresh3))}
${step(11,REBUILD)}
${step(12,admit(fresh3))}
SELECT jsonb_build_object('steps',(SELECT jsonb_agg(outcome ORDER BY n) FROM pg_temp.steps),
 'fingerprints',(SELECT count(DISTINCT keys_fingerprint) FROM gridex_ediel_wire_namespace.legacy_sources WHERE source_message_id=${lit(old.id)}::uuid));
ROLLBACK;`)
  const STALE='ediel_wire_reference_legacy_ledger_stale'
  expect(out.steps).toEqual(['ok',STALE,'ok',STALE,'ok','ok',COLLISION,STALE,'ok','ok',STALE,'ok','ok'])
  // The legacy row was re-inspected under each of the four fingerprints
  // (body of keys, body of wire_tokens_v1, SET option of keys).
  expect(out.fingerprints).toBe(4)
 },180000)

 it('a reservation does one index lookup per key instead of tokenizing every legacy row',()=>{
  const company=randomUUID(),other=randomUUID(),sender='S'+tag(),n=300,probe=150
  const legacyRaw=(k:string)=>`format('UNB+UNOC:3+%1$s:14+DSO:14+261207:1200+%2$s++23-DDQ-E66-T++++1''UNH+1+UTILTS:D:04A:UN:E5SE5A''BGM+E66+%3$s+9''NAD+MS+%1$s::9''IDE+24+%4$s''UNT+5+1''UNZ+1+%2$s''',${lit(sender)},'L'||${k},'LD'||${k},'LT'||${k})`
  const fresh=row(other,'test',utilts({sender,env:'test',interchange:'F'+tag(),document:'FD'+tag(),ide:'FT'+tag()}))
  const colliding=row(other,'test',utilts({sender,env:'test',interchange:'C'+tag(),document:'CD'+tag(),ide:`LT${probe}`}))
  // The per-key statement of the new reserve() body, with its PL/pgSQL values as parameters.
  const lookup=`SELECT EXISTS(WITH hit AS MATERIALIZED(SELECT l.source_message_id,l.payload_sha256 FROM gridex_ediel_wire_namespace.legacy_keys l
  WHERE l.environment=$1 AND l.sender_namespace=$2 AND l.application_namespace=$3 AND l.reference_kind=$4 AND l.wire_reference=$5
   AND l.keys_fingerprint=$6 AND l.source_message_id<>$7)
 SELECT FROM hit JOIN public.ediel_messages e ON e.id=hit.source_message_id
 WHERE e.direction='outbound' AND e.environment=$1 AND left(e.raw_payload,3) IN('UNA','UNB')
  AND encode(sha256(convert_to(e.raw_payload,'UTF8')),'hex')=hit.payload_sha256
  AND NOT EXISTS(SELECT FROM gridex_ediel_wire_namespace.coverage c WHERE c.source_message_id=e.id AND c.payload_sha256=hit.payload_sha256))`
  const execute=`EXECUTE legacy_lookup('test',${lit(sender)},'23-DDQ-E66-T','IDE','LT${probe}',gridex_ediel_wire_namespace.keys_fingerprint_v1(),'${randomUUID()}')`
  type Measure={steps:string[];before:Counters;after:Counters;ms:number;custom?:Plan;generic?:Plan}
  type Counters={keys:number;tokens:number;tables:Record<string,{seq:number;idx:number}>}
  type Plan={Plan:PlanNode}
  type PlanNode={['Node Type']:string;['Index Name']?:string;['Relation Name']?:string;Plans?:PlanNode[]}
  const measure=(mode:Mode)=>psql<Measure>(`BEGIN;
${PRELUDE}
SELECT pg_temp.store(gen_random_uuid(),${lit(company)},'test','UTILTS',${legacyRaw('n')}) FROM generate_series(1,${n}) n;
${install(mode)}
${mode==='after'?'ANALYZE gridex_ediel_wire_namespace.legacy_keys;ANALYZE gridex_ediel_wire_namespace.legacy_sources;':''}
CREATE TEMP TABLE probe AS SELECT pg_temp.counters() c,clock_timestamp() t;
INSERT INTO pg_temp.steps VALUES(0,pg_temp.attempt($step$${admit(fresh)}$step$));
CREATE TEMP TABLE probe_after AS SELECT pg_temp.counters() c,clock_timestamp() t;
INSERT INTO pg_temp.steps VALUES(1,pg_temp.attempt($step$${admit(colliding)}$step$));
${mode==='after'?`PREPARE legacy_lookup(text,text,text,text,text,text,uuid) AS ${lookup};
CREATE TEMP TABLE plan_custom AS SELECT pg_temp.plan(${lit(execute)}) p;
SET LOCAL plan_cache_mode=force_generic_plan;
CREATE TEMP TABLE plan_generic AS SELECT pg_temp.plan(${lit(execute)}) p;`:''}
SELECT jsonb_build_object('steps',(SELECT jsonb_agg(outcome ORDER BY n) FROM pg_temp.steps),
 'before',(SELECT c FROM pg_temp.probe),'after',(SELECT c FROM pg_temp.probe_after),
 'ms',extract(epoch FROM (SELECT t FROM pg_temp.probe_after)-(SELECT t FROM pg_temp.probe))*1000
 ${mode==='after'?`,'custom',(SELECT p FROM pg_temp.plan_custom),'generic',(SELECT p FROM pg_temp.plan_generic)`:''});
ROLLBACK;`)
  const delta=(m:Measure,table:string,kind:'seq'|'idx')=>(m.after.tables[table]?.[kind]??0)-(m.before.tables[table]?.[kind]??0)
  const nodes=(node:PlanNode):PlanNode[]=>[node,...(node.Plans??[]).flatMap(nodes)]

  const before=measure('before'),after=measure('after')
  console.log(JSON.stringify({kind:'ediel_wire_namespace_reservation_cost',legacyRows:n,
   before:{keysCalls:before.after.keys-before.before.keys,tokenizations:before.after.tokens-before.before.tokens,ms:before.ms},
   after:{keysCalls:after.after.keys-after.before.keys,tokenizations:after.after.tokens-after.before.tokens,ms:after.ms,
    legacyKeyIndexScans:delta(after,'gridex_ediel_wire_namespace.legacy_keys','idx')}}))
  expect(before.steps).toEqual(['ok',COLLISION])
  expect(after.steps).toEqual(before.steps)
  // Defect: the predecessor tokenizes every legacy row for one reservation.
  expect(before.after.keys-before.before.keys).toBeGreaterThanOrEqual(n+1)
  // Fix: only the new row is tokenized (keys + test indicator), no full scan.
  expect(after.after.keys-after.before.keys).toBe(1)
  expect(after.after.tokens-after.before.tokens).toBe(2)
  expect(delta(after,'public.ediel_messages','seq')).toBe(0)
  expect(delta(after,'gridex_ediel_wire_namespace.legacy_keys','seq')).toBe(0)
  expect(delta(after,'gridex_ediel_wire_namespace.legacy_keys','idx')).toBeGreaterThanOrEqual(1)
  for(const plan of [after.custom!,after.generic!]){
   const all=nodes(plan.Plan)
   expect(all.some(node=>node['Index Name']==='legacy_keys_pkey'),JSON.stringify(plan)).toBe(true)
   // coverage may be tiny on a disposable stack; the ledger and messages must not be scanned.
   expect(all.some(node=>node['Node Type']==='Seq Scan'&&['legacy_keys','legacy_sources','ediel_messages'].includes(node['Relation Name']??'')),JSON.stringify(plan)).toBe(false)
  }
 },180000)
})

describe('ACK reference lookups use reference-leading indexes (A-KVITTENSUPPSLAG-INDEX)',()=>{
 it('EXPLAIN uses the new indexes for the business-reference, cross-tenant message and outbound-request lookups',()=>{
  const first=randomUUID(),second=randomUUID(),n=4000,run=tag()
  // Every outbound request belongs to a customer of its company (customer_id is NOT NULL in production).
  const firstCustomer=randomUUID(),secondCustomer=randomUUID()
  const columns=['interchange_reference','transaction_reference','external_reference','correlation_reference',
   'original_message_id','original_transaction_id','message_reference','bgm_reference'] as const
  const sparse=(column:string)=>column.startsWith('original')||column==='correlation_reference'
  // Same shape as lib/inbound-mail/inboundTenantResolver.ts:94-108 (PostgREST .in() -> = ANY).
  const messageLookup=(column:string,refs:string,direction="'outbound'")=>`SELECT id,company_id FROM public.ediel_messages WHERE direction=${direction}
 AND NOT (message_family = ANY('{CONTRL,APERAK,UTILTS_ERR}'::text[])) AND ${column} = ANY(${refs}) AND environment='test'
 ORDER BY message_sent_at DESC NULLS LAST,created_at DESC LIMIT 10`
  // Row 2050 is outbound UTILTS in test (n%4=2, n%3=1, n%7=6); row 2051 is CONTRL (n%7=0).
  const probe=(column:string)=>`ARRAY[${lit(`${run}-${column}-2050`)},${lit(`${run}-${column}-2051`)}]`
  const queries:Record<string,{sql:string;index:string[]}>={
   // lib/ediel/core/tenantResolver.ts:118-125
   businessReference:{sql:`SELECT source_message_id FROM public.ediel_business_references WHERE reference_type='BGM' AND reference_value=${lit(`${run}-BR2001`)}`,
    index:['ediel_business_references_reference_idx']},
   // lib/inbound-mail/inboundMatcher.ts:108-124
   outboundRequest:{sql:`SELECT id FROM public.outbound_requests WHERE company_id=${lit(first)}::uuid AND (external_reference=${lit(`${run}-OX2000`)} OR dispatch_batch_key=${lit(`${run}-OX2000`)}) LIMIT 5`,
    index:['outbound_requests_company_external_reference_idx','outbound_requests_company_dispatch_batch_key_idx']},
  }
  for(const column of columns)queries[column]={sql:messageLookup(column,probe(column)),index:[`ediel_messages_${column}_lookup_idx`]}
  type PlanNode={['Node Type']:string;['Index Name']?:string;Plans?:PlanNode[]}
  type Result={custom:Record<string,{Plan:PlanNode}>;generic:Record<string,{Plan:PlanNode}>;rows:Record<string,number>;leak:number}
  const value=(column:string)=>`CASE WHEN n%${sparse(column)?10:1}=0 THEN ${lit(`${run}-${column}-`)}||n END`
  const result=psql<Result>(`BEGIN;
${PRELUDE}
SET LOCAL session_replication_role=replica;
INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,message_sent_at,created_at,${columns.join(',')})
 SELECT gen_random_uuid(),CASE WHEN n%2=0 THEN ${lit(first)}::uuid ELSE ${lit(second)}::uuid END,CASE WHEN n%3=0 THEN 'production' ELSE 'test' END,
  CASE WHEN n%4=0 THEN 'inbound' ELSE 'outbound' END,'edifact',CASE WHEN n%7=0 THEN 'CONTRL' ELSE 'UTILTS' END,'E66','sent','synthetic query-plan row',
  clock_timestamp()-make_interval(secs=>n),clock_timestamp()-make_interval(secs=>n),${columns.map(value).join(',')}
 FROM generate_series(1,${n}) n;
INSERT INTO public.ediel_business_references(company_id,reference_type,reference_value,message_family,business_object_type,business_object_id)
 SELECT CASE WHEN n%2=0 THEN ${lit(first)}::uuid ELSE ${lit(second)}::uuid END,CASE WHEN n%2=0 THEN 'UNB' ELSE 'BGM' END,${lit(`${run}-BR`)}||n,'UTILTS','synthetic',gen_random_uuid()
 FROM generate_series(1,${n}) n;
INSERT INTO public.outbound_requests(company_id,customer_id,request_type,external_reference,dispatch_batch_key)
 SELECT CASE WHEN n%2=0 THEN ${lit(first)}::uuid ELSE ${lit(second)}::uuid END,CASE WHEN n%2=0 THEN ${lit(firstCustomer)}::uuid ELSE ${lit(secondCustomer)}::uuid END,'switch_information_request',${lit(`${run}-OX`)}||n,${lit(`${run}-DB`)}||(n/10)
 FROM generate_series(1,${n}) n;
SET LOCAL session_replication_role=origin;
ANALYZE public.ediel_messages;ANALYZE public.ediel_business_references;ANALYZE public.outbound_requests;
${columns.map(column=>`PREPARE g_${column}(text[],text) AS ${messageLookup(column,'$1','$2')};`).join('\n')}
${columns.map(column=>Array.from({length:6},()=>`EXECUTE g_${column}(${probe(column)},'outbound');`).join('\n')).join('\n')}
CREATE TEMP TABLE plan_custom AS SELECT jsonb_build_object(${Object.entries(queries).map(([key,q])=>`${lit(key)},pg_temp.plan(${lit(q.sql)})`).join(',')}) p;
SET LOCAL plan_cache_mode=auto;
CREATE TEMP TABLE plan_generic AS SELECT jsonb_build_object(${columns.map(column=>`${lit(column)},pg_temp.plan(${lit(`EXECUTE g_${column}(${probe(column)},'outbound')`)})`).join(',')}) p;
SELECT jsonb_build_object('custom',(SELECT p FROM pg_temp.plan_custom),'generic',(SELECT p FROM pg_temp.plan_generic),
 'rows',jsonb_build_object('businessReference',(SELECT count(*) FROM public.ediel_business_references WHERE reference_type='BGM' AND reference_value=${lit(`${run}-BR2001`)}),
  'outboundRequest',(SELECT count(*) FROM public.outbound_requests WHERE company_id=${lit(first)}::uuid AND (external_reference=${lit(`${run}-OX2000`)} OR dispatch_batch_key=${lit(`${run}-OX2000`)}))
  ${columns.map(column=>`,${lit(column)},(SELECT count(*) FROM (${messageLookup(column,probe(column))}) x)`).join('')}),
 'leak',(SELECT count(*) FROM public.outbound_requests WHERE company_id=${lit(second)}::uuid AND (external_reference=${lit(`${run}-OX2000`)} OR dispatch_batch_key=${lit(`${run}-OX2000`)})));
ROLLBACK;`)
  const indexes=(node:PlanNode):string[]=>[...(node['Index Name']?[node['Index Name']]:[]),...(node.Plans??[]).flatMap(indexes)]
  console.log(JSON.stringify({kind:'ediel_ack_reference_lookup_plans',rows:result.rows,
   custom:Object.fromEntries(Object.entries(result.custom).map(([k,p])=>[k,indexes(p.Plan)])),
   generic:Object.fromEntries(Object.entries(result.generic).map(([k,p])=>[k,indexes(p.Plan)]))}))
  for(const [key,q] of Object.entries(queries)){
   const used=indexes(result.custom[key].Plan)
   for(const index of q.index)expect(used,`${key}: ${JSON.stringify(result.custom[key])}`).toContain(index)
  }
  // PostgREST binds every filter value, direction included. After more than five
  // executions the default plan cache keeps the custom plan, which can prove the
  // partial predicate (direction='outbound'), because the generic plan cannot use it.
  for(const column of columns)expect(indexes(result.generic[column].Plan),column).toContain(`ediel_messages_${column}_lookup_idx`)
  expect(result.rows).toEqual({businessReference:1,outboundRequest:1,...Object.fromEntries(columns.map(column=>[column,1]))})
  expect(result.leak).toBe(0)
 },180000)
})
