const {PGlite}=require('../../action879/node_modules/@electric-sql/pglite');
const eq=require('node:assert/strict').deepStrictEqual;
const read=p=>require('node:fs').readFileSync(p,'utf8');
const db=new PGlite(),exec=q=>db.exec(q),rows=async q=>(await db.query(q)).rows;
let count=0;
function pass(name){console.log('PASS',++count,name)}
async function refused(name,q,why='first_e73_owner_consent_required',code='42501'){
 await exec('SAVEPOINT one');let error;
 try{await exec(q)}catch(e){error=e}
 await exec('ROLLBACK TO one;RELEASE one');
 eq([error?.code,error?.message],[code,why]);pass(name)
}
const queue=ids=>`INSERT INTO ediel_outbox(id,company_id,ediel_message_id,source_message_id,status,lock_key,message_family,message_code,environment,route_profile_id)
 SELECT uid(i+200),company_id,id,related_message_id,'queued','offline-'||i,message_family,message_code,environment,route_profile_id FROM ediel_messages WHERE i in (${ids})`;
const attempt=(ids,kind='worker')=>`INSERT INTO gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding)
 SELECT uid(i+300),id,company_id,environment,uid(44),jsonb_build_object('kind','${kind}'),'{}'::jsonb FROM ediel_messages WHERE i in (${ids})`;
const entry=ids=>`UPDATE gridex_ediel_transport.attempts SET entered_at=now() WHERE message_id IN (SELECT id FROM ediel_messages WHERE i IN (${ids}))`;
const acks='11,12,13,14';
async function projection(){
 return await rows(`SELECT m.i,to_jsonb(m) m,to_jsonb(o) o,to_jsonb(a) a FROM ediel_messages m JOIN ediel_outbox o ON o.ediel_message_id=m.id
 JOIN gridex_ediel_transport.attempts a ON a.message_id=m.id WHERE m.i IN (${acks}) ORDER BY m.i`)
}
async function progress(){
 await exec(queue(acks));await exec("UPDATE ediel_outbox SET status='sending' WHERE status='queued'");
 await exec(attempt(acks));await exec(entry(acks));return projection()
}
(async()=>{
 eq(require('node:crypto').createHash('sha256').update(read('../guard.sql.txt')).digest('hex'),'d33a01604753e9f1804ef95550b7e126b57df0d7e3249c0baad51023060b51c8')
 await exec(`BEGIN;CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
 CREATE SCHEMA gridex_ediel_readiness; CREATE SCHEMA gridex_ediel_transport;
 CREATE FUNCTION uid(i int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('e1900000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid $$;
 CREATE TABLE ediel_messages(i int,id uuid PRIMARY KEY,company_id uuid,environment text,direction text,message_family text,message_code text,
 original_message_code text,related_message_id uuid,route_profile_id uuid,communication_route_id uuid,immutable_payload_hash text, application_reference text);
 CREATE TABLE ediel_route_profiles(id uuid,company_id uuid,environment text,communication_route_id uuid);
 CREATE TABLE communication_routes(id uuid,company_id uuid,environment_type text);
 INSERT INTO communication_routes VALUES(uid(50),uid(1),'production'),(uid(51),uid(1),'agt_test');
 INSERT INTO ediel_route_profiles VALUES(uid(60),uid(1),'production',uid(50)),(uid(61),uid(1),'test',uid(51));
 INSERT INTO ediel_messages SELECT i,uid(i),uid(1),CASE WHEN i IN (16,17) THEN 'test' ELSE 'production' END,CASE WHEN i=18 THEN 'inbound' ELSE 'outbound' END,
 CASE i WHEN 11 THEN 'CONTRL' WHEN 12 THEN 'APERAK' WHEN 13 THEN 'UTILTS_ERR' WHEN 19 THEN 'PRODAT' ELSE 'UTILTS' END,
 CASE i WHEN 11 THEN 'CONTRL' WHEN 12 THEN 'APERAK' WHEN 13 THEN 'ERR' WHEN 14 THEN 'ERR' WHEN 19 THEN 'Z13' WHEN 21 THEN 'E66' ELSE 'E73' END,
 CASE WHEN i BETWEEN 11 AND 14 THEN 'E73' END,CASE WHEN i BETWEEN 11 AND 14 THEN uid(18) END,
 uid(CASE WHEN i=16 THEN 61 ELSE 60 END),uid(CASE WHEN i=16 THEN 51 ELSE 50 END),repeat('a',64),
 CASE WHEN i=15 THEN '23-DGI-E66-T' WHEN i=19 THEN '23-DGI-PRODAT' ELSE '23-DDQ-E66-T' END FROM generate_series(10,21)i;`);
 await exec(read('../actual.sql'))
 await exec(queue('10'));await exec(attempt('10'));await exec("INSERT INTO gridex_ediel_transport.reservations VALUES(uid(10),uid(310),'prepared')");
 await exec(read('local.sql'));await exec(read('dispatch.sql'));
 await exec(queue('22'));await exec(attempt('22'));await exec("INSERT INTO gridex_ediel_transport.reservations VALUES(uid(22),uid(322),'prepared')");
 const z03=read('../../renumber1033/20270120679288_first_z03_owner_consent.sql')
 eq(require('node:crypto').createHash('sha256').update(z03).digest('hex'),'129968c6fb2006bddaf1086614c3d6c7a94277082ed8b6dd8e7f70ddf688da34');
 await exec(z03)
 const clean=async()=>{for(const t of ['owner_bindings','decisions','origins','automation_choices','first_messages','receipts']){
  eq(await rows('select count(*)::int n from gridex_first_z03.'+t),[{n:0}],t)
 }}
 await clean();pass('full original 79209/79288 loaded without decision')
 const zhold='first_z03_owner_consent_required'
 eq(await rows("select (gridex_first_z03.message_contract_v1(uid(1),uid(23))).id=uid(100) as matched"),[{matched:true}]);pass('signed contract found on Z03')
 await refused('Z03 without E73 guard',queue('23'),zhold,'P0001')
 await exec('SAVEPOINT initial');const old=await progress();eq(old.length,4);await exec('ROLLBACK TO initial;RELEASE initial')
 await exec(read('../guard.sql.txt'));
 eq((await rows("SELECT has_function_privilege(r,'gridex_ediel_readiness.hold_first_e73_v1()','execute') x FROM unnest(array['anon','authenticated','service_role']) r")).map(x=>x.x),[false,false,false]);pass('no direct application role execute');
 await refused('Z03 with E73 guard',queue('23'),zhold,'P0001')
 await refused('Z03 direct with E73 guard',attempt('23','direct'),zhold,'P0001')
 await refused('Z03 dispatch with E73 guard',attempt('23','direct').replace('gridex_ediel_transport.attempts','gridex_outbound_dispatch.attempts'),zhold,'P0001')
 await refused('Z03 worker with E73 guard',attempt('23'),zhold,'P0001')
 await refused('Z03 old reservation with E73 guard',entry('22'),zhold,'P0001')
 await clean();pass('zero owner, decision, origin, preference and receipt rows after Z03 checks')
 for(const [code,id] of [['DDQ','20'],['DGI','15']]){
   await refused(code+' queue',queue(id));await refused(code+' direct journal',attempt(id,'direct'));await refused(code+' worker journal',attempt(id))
 }
 await refused('wrong company',attempt('15').replace('id,company_id,environment,uid(44)','id,uid(2),environment,uid(44)'),'first_e73_scope_mismatch')
 await refused('wrong environment',attempt('15').replace('id,company_id,environment,uid(44)',"id,company_id,'test',uid(44)"),'first_e73_scope_mismatch')
 await refused('test flag with production channel',attempt('17'),'first_e73_scope_mismatch')
 const after=await progress();eq(after,old);eq(after.map(x=>[x.o.status,x.a.entered_at!=null,x.o.source_message_id===x.m.related_message_id]),Array(4).fill(['sending',true,true]));pass('mixed queue, four identical full projections incl E73-related CONTRL APERAK UTILTS_ERR and UTILTS/ERR')
 await refused('old prepared attempt',entry('10'));
 eq(await rows("select r.state,a.entered_at from gridex_ediel_transport.reservations r join gridex_ediel_transport.attempts a on a.id=r.attempt_id"),Array(2).fill({state:'prepared',entered_at:null}));pass('reservation unchanged')
 await exec("update ediel_outbox set status='queued' where id=uid(210);update ediel_outbox set status='sending' where id=uid(210)")
 await refused('same-file requeue new attempt',attempt('10'));await refused('old retry re-entry',entry('10'))
 await exec(queue('16,19,21'));await exec(attempt('16,19,21'));await exec(entry('16,19,21'));
 eq(await rows("select i from ediel_messages m join gridex_ediel_transport.attempts a on a.message_id=m.id where a.entered_at is not null order by i"),[11,12,13,14,16,19,21].map(i=>({i})));pass('test E73, other production families, no production E73 entry')
 eq((await rows('select count(*)::int n from gridex_ediel_transport.attempts where observed_at is not null'))[0].n,0);pass('no provider results')
 await clean();pass('still zero owner, decision, origin, preference and receipt rows after E73 and mixed queue');
 await exec('ROLLBACK');eq((await rows("select to_regclass('public.ediel_outbox') o"))[0].o,null);console.log('ROLLBACK',count)
})().catch(e=>{console.error(e.message,e.code,e.where,e.position,e.stack?.split('\n').slice(-2));process.exitCode=1}).finally(()=>db.close());
