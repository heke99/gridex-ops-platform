const {PGlite}=require('/tmp/gridex-legacy722/node_modules/@electric-sql/pglite')
const assert=require('node:assert/strict')
const text=name=>require('node:fs').readFileSync(name,'utf8')
const db=new PGlite()
const pem=text('expired-synthetic.pem')
const cert=new (require('node:crypto').X509Certificate)(pem)
const hash=cert.fingerprint256
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [co,actor,route,profile,at,msg,arr,prior,third]=[1,2,3,4,5,6,7,8,9].map(uuid)
const val=async(sql,params=[])=>(await db.query(sql,params)).rows[0]?.v
async function sql(s){try{await db.exec(s)}catch(e){if(e.position) console.error('at',e.position,s.slice(+e.position-35,+e.position+70));throw e}}
let n=0
function eq(a,b){assert.deepEqual(a,b);n++}
const plain=()=>val('select gridex_transport_exception.prodat_plaintext_without_certificate_v1($1,m) v from public.ediel_messages m',[co])
const rowState=()=>val(`select jsonb_build_array(
  (select jsonb_agg(x) from public.platform_actor_certificates x),
  (select jsonb_agg(x) from public.platform_actor_identifiers x),
  (select jsonb_agg(x) from public.ediel_certificates x),
  (select jsonb_agg(x) from public.ediel_messages x),
  (select jsonb_agg(x) from public.ediel_route_profiles x),
  (select jsonb_agg(x) from gridex_certificate_trust.plaintext_no_certificate_alarms x),
  (select jsonb_agg(x) from gridex_ediel_transport.attempts x),
  (select jsonb_agg(x) from gridex_outbound_dispatch.attempts x)) v`)
const acl=()=>val(`select jsonb_agg(jsonb_build_array(oid,proowner,proacl,prosecdef,provolatile,proconfig) order by oid) v
 from pg_proc where pronamespace='gridex_transport_exception'::regnamespace and proname<>'directory_inventory_ended_v1'`)
const attempts=['gridex_ediel_transport','gridex_outbound_dispatch']
const mime='ediel-singlepart-base64'
const binding={mimeMode:mime,transportException:null}
async function stage(action,scoped=false,encrypted=false){
 const i={action,companyId:co,messageId:msg,environment:'production',actorUserId:actor,attemptId:at}
 if(action==='prepare') i.binding=encrypted?{mimeMode:'ediel-smime-enveloped'}:binding
 if(action==='enter') i.binding={mimeMode:'ediel-smime-enveloped'} // only the stored envelope counts
 const r=scoped?{scoped:true,proceed:true}:{proceed:true}
 await val('select gridex_transport_exception.stage_v1($1,$2)',[i,r]);n++
}
async function deny(f,reason='transport_exception_actual_approved_plaintext_source_required'){
 await sql('savepoint denied')
 await assert.rejects(f,e=>e.message===reason);n++
 await sql('rollback to denied;release denied')
}
async function fixture(id='70101',expired=false){
 await sql(`
 insert into public.ediel_messages values('${msg}','${co}','outbound','production','PRODAT','Z03','${route}','${profile}',null,
   '${id}','${id}','${id}','${id}','new@example.invalid');
 insert into public.communication_routes(id,company_id,counterparty_ediel_id) values('${route}','${co}','${id}');
 insert into public.ediel_route_profiles(id,company_id,communication_route_id,tls_required,transport_security_mode,receiver_ediel_id,encryption_mode)
 values('${profile}','${co}','${route}',true,'unencrypted','${id}','none');
 insert into gridex_certificate_trust.directory_searches values('new@example.invalid','not_found',now(),null);
 insert into public.ediel_outbox values('${uuid(10)}','${co}','${msg}','sending','${at}',now());
 `)
 if(expired)await sql(`insert into public.ediel_certificates(id,status,owner_ediel_id,company_id,environment,purpose,usage,valid_to,fingerprint_sha256)
 values('${uuid(11)}','expired','${id}','${co}','production','encryption','outbound_recipient',now()-interval '1 day',repeat('1',64));`)
 await val("select gridex_certificate_trust.plaintext_alarm_record_v1($1,'production',$2,$3)",[co,msg,id])
 for(const lane of attempts)await db.query(`insert into ${lane}.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding)
 values($1,$2,$3,'production',$4,'{"kind":"direct"}'::jsonb,$5)`,[at,msg,co,actor,binding])
}
async function record(phase='expired',opts={}){
 const x={actor:arr,actorId:'70101',registered:'70101',stored:'70101',metaActor:arr,meta:'70101',diag:'70101',
  state:phase,source:'directory_cache_sync',env:'production',purpose:'encryption',verified:true,extra:{},...opts}
 if(x.registered!==null)await db.query(`insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
 values($1,'EdielId',$2,$3)`,[x.actor,x.registered,x.verified])
 await db.query(`insert into public.platform_actor_certificates(actor_id,ediel_id,environment,purpose,status,valid_from,valid_to,metadata,source,raw_certificate_pem,fingerprint_sha256)
 values($1,$2,$3,$4,$5,'2021-01-01T00:00:00Z',case when $6 then '2022-01-01T00:00:00Z'::timestamptz else now()+interval '1 day' end,$7,'expisoft_ldap',$8,$9)`,
 [x.actor,x.stored,x.env,x.purpose,x.state,phase==='expired',{source:x.source,route:{actor_id:x.metaActor,ediel_id:x.meta},
   cacheDiagnostics:{edifactPartyId:x.diag},lookupEmail:'old@example.invalid',...x.extra},pem,hash])
}
async function trial(test){await sql('begin');try{await test()}finally{await sql('rollback')}}
const red='70202'
async function compare(changed){
 for(const ended of [false,true]) await trial(async()=>{
   await fixture('70101',ended)
   eq(await plain(),true)
   for(const scoped of [false,true]){await stage('prepare',scoped);await stage('enter',scoped)}
   await record()
   eq(await plain(),true)
   for(const scoped of [false,true]){await stage('prepare',scoped);await stage('enter',scoped)}
   await sql('update public.ediel_route_profiles set tls_required=false')
   eq(await plain(),false)
   await deny(()=>stage('prepare'))
 })
 for(const id of ['70101',red]) for(const phase of ['expired','valid']) await trial(async()=>{
   await fixture(id)
   await stage('prepare')
   await record(phase,{stored:red,diag:red})
   const before=await rowState()
   eq(await plain(),!changed)
   for(const scoped of [false,true]){
     if(changed){await deny(()=>stage('enter',scoped));await deny(()=>stage('prepare',scoped))}
     else{await stage('enter',scoped);await stage('prepare',scoped)}
   }
   eq(await rowState(),before)
 })
 console.log('PASS',changed?'after':'before','missing and expired, mandatory TLS, two identities and both lanes')
}
async function currentParties() {
 // Distinct registered identities, first observed in the old receipt
 // format and then with a current exact route. Each owner is tested
 // as the target as well as being unrelated to the other target.
 const parties=[['70101',arr], [red,third]]
 const date="(statement_timestamp() at time zone 'Europe/Stockholm')::date"
 for (const [id,owner] of parties) for (const modern of [false,true]) await trial(async()=>{
   await fixture(id)
   for(const [party,who] of parties){
     await record('expired',{actor:who,metaActor:who,registered:party,stored:party,meta:party,diag:party})
     if(modern){
       const rid=who===arr?route:uuid(34)
       await db.query("insert into public.platform_actor_routes values($1,$2,'production',$3,$3)",[rid,who,party])
       await db.query('update public.platform_actor_certificates set metadata=$1 where actor_id=$2',
         [{source:'directory_cache_sync',routeId:rid,ownerEdielId:party},who])
     }
   }
   eq(await plain(),true)
   const scopedId=" where actor_id='"+owner+"'"
   for(const zone of ['Pacific/Kiritimati','Etc/GMT+12']){
     await sql("set local time zone '"+zone+"'")
     await sql("update public.platform_actor_identifiers set valid_from="+date+",valid_to="+date)
     eq(await plain(),true)
     for(const update of ['is_verified=false','valid_from='+date+'+1,valid_to=null','valid_from=null,valid_to='+date+'-1',
        "valid_from='-infinity'", "valid_to='infinity'",'valid_from='+date+'+1,valid_to='+date+'-1']){
       await sql('savepoint identity_check;update public.platform_actor_identifiers set '+update+scopedId)
       eq(await plain(),false)
       for(const scoped of [false,true])for(const action of ['prepare','enter'])await deny(()=>stage(action,scoped))
       await sql('rollback to identity_check;release identity_check')
       eq(await plain(),true)
     }
   }
   for(const edit of ["metadata||'{\"routeId\":null}'::jsonb","metadata||'{\"route_id\":null}'::jsonb",
      ...(modern?["metadata-'routeId'"]:["jsonb_set(metadata,'{route,route_id}','null'::jsonb)"])]){
     await sql('savepoint route_check;update public.platform_actor_certificates set metadata='+edit+scopedId)
     eq(await plain(),false)
     for(const scoped of [false,true])for(const action of ['prepare','enter'])await deny(()=>stage(action,scoped))
     await sql('rollback to route_check;release route_check')
     eq(await plain(),true)
   }
   // A bad identifier on the other actor alone cannot change this result.
   await sql("update public.platform_actor_identifiers set is_verified=false where actor_id<>'"+owner+"'")
   eq(await plain(),true)
 })
 // An ambiguous pair is never released by ageing or invalidating one side.
 for (const [id] of parties) for(const [,who] of parties) await trial(async()=>{
   await fixture(id)
   await record('expired',{stored:red,diag:red})
   await db.query("insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'EdielId',$2,true)",[third,red])
   eq(await plain(),false)
   for(const change of ['is_verified=false','valid_from='+date+'+1','valid_to='+date+'-1']){
     await sql("savepoint disputed;update public.platform_actor_identifiers set "+change+" where actor_id='"+who+"'")
     eq(await plain(),false)
     for(const scoped of [false,true])for(const action of ['prepare','enter'])await deny(()=>stage(action,scoped))
     await sql('rollback to disputed;release disputed')
   }
 })
 console.log('PASS verified Stockholm dates for each actor in opposite session zones, disputed pair held, explicit null routes held')
}
async function run(){
 await sql(text('selected.sql'))
 await compare(false)
 const permissions=await acl()
 await fixture('70101')
 await record('valid',{stored:red,diag:red})
 const before=await rowState()
 await sql(text('forward.sql'))
 eq(await rowState(),before);eq(await acl(),permissions)
 eq(await plain(),false)
 console.log('PASS unchanged function OIDs, ACLs, owners, volatility and fixture rows')
 await sql('truncate public.ediel_messages,public.communication_routes,public.ediel_route_profiles,public.ediel_outbox,gridex_certificate_trust.directory_searches,gridex_certificate_trust.plaintext_no_certificate_alarms,public.platform_actor_certificates,public.platform_actor_identifiers,gridex_ediel_transport.attempts,gridex_outbound_dispatch.attempts')
 await compare(true)
 await currentParties()
 for(const [phase,options,expected] of [
  ['valid',{},false],
  ['expired',{state:'mismatch'},false],
  ['expired',{extra:{crlStatus:'revoked'}},false],
  ['expired',{extra:{crl_status:'invalid'}},false],
  ['expired',{extra:{owner_ediel_id:red}},false],
  ['expired',{stored:null},false],
  ['expired',{registered:null},false],
  ['expired',{verified:false},false],
  ['expired',{metaActor:prior},false],
  ['expired',{registered:red,stored:null,meta:red,diag:'70101'},false],
  ['expired',{registered:red,stored:null,meta:'70101',diag:red},false],
  ['expired',{registered:red,stored:'70101',meta:red,diag:red},false],
  ['expired',{stored:null,meta:red,diag:red},false],
  ['expired',{source:'later',stored:red,meta:red,diag:red},false],
  ['valid',{registered:red,stored:red,meta:red,diag:red},true],
  ['valid',{env:'test'},true],['valid',{purpose:'signing'},true],
 ])await trial(async()=>{await fixture();await record(phase,options);eq(await plain(),expected)})
 await trial(async()=>{
   await fixture('70101',true);await record('valid')
   eq(await plain(),false)
   await sql("update public.platform_actor_certificates set valid_to=null")
   eq(await plain(),false)
   for(const name of attempts)await sql(`update ${name}.attempts set binding='{"mimeMode":"ediel-smime-enveloped"}'`)
   for(const scoped of [false,true]){await stage('prepare',scoped,true);await stage('enter',scoped)}
 })
 for(const family of ['CONTRL','APERAK','UTILTS_ERR'])await trial(async()=>{
   await fixture();await record('valid')
   await sql("update public.ediel_messages set message_family='"+family+"'")
   for(const scoped of [false,true]){await stage('prepare',scoped);await stage('enter',scoped)}
 })
 await trial(async()=>{
  await fixture();await sql('update gridex_certificate_trust.directory_searches set result=\'found\'')
  eq(await plain(),false)
  await sql('update gridex_certificate_trust.directory_searches set result=\'not_found\';update public.ediel_outbox set current_send_attempt_id=null')
  eq(await plain(),false)
 })
 await trial(async()=>{
   await fixture();await record('expired',{actor:third,metaActor:prior,stored:red,registered:red,meta:red,diag:red})
   await db.query("insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'ediel_id','70101',true)",[prior])
   eq(await plain(),false)
 })
 for(const field of ['unb_receiver_id','parsed_unb_receiver_ediel_id','resolved_receiver_ediel_id'])await trial(async()=>{
   await fixture(red)
   await record('valid')
   await sql("update public.ediel_messages set "+field+"='70101'")
   eq(await plain(),false)
 })
 await trial(async()=>{
   await fixture()
   await record()
   await db.query("insert into public.platform_actor_routes values($1,$2,'production','70101','70101')",[route,arr])
   await db.query('update public.platform_actor_certificates set metadata=$1',[{source:'directory_cache_sync',routeId:route,ownerEdielId:'70101'}])
   eq(await plain(),true)
   for(const set of ["fingerprint_sha256=repeat('a',64)","valid_to='2022-02-01'","raw_certificate_pem=null",
     "raw_certificate_pem='-----BEGIN CERTIFICATE-----bad-----END CERTIFICATE-----'",
     "metadata=metadata||'{\"ownerEdielId\":\"70202\"}'::jsonb","metadata=metadata||'{\"cacheDiagnostics\":{}}'::jsonb",
     "ediel_id=null"]){
     await sql('savepoint adjusted;update public.platform_actor_certificates set '+set)
     eq(await plain(),false);await sql('rollback to adjusted;release adjusted')
   }
   await db.query("insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'EdielId','70101',true)",[third])
   eq(await plain(),false)
 })
 await trial(async()=>{
   await sql('set transaction isolation level repeatable read')
   await fixture()
   for (const scoped of [false,true])for(const action of ['prepare','enter'])
     await deny(()=>stage(action,scoped),'transport_exception_current_snapshot_required')
 })
 await trial(async()=>{
   await fixture()
   await record('valid',{registered:red,stored:red,meta:red,diag:red})
   eq(await plain(),true)
   await sql("update public.communication_routes set counterparty_ediel_id='"+red+"'")
   eq(await plain(),false)
 })
 await trial(async()=>{
   await fixture();await record('expired')
   eq(await plain(),true)
   await sql("update public.platform_actor_certificates set metadata=metadata||jsonb_build_object('ownerEdielId','70202')")
   eq(await plain(),false)
 })
 await trial(async()=>{
   await fixture();await record('valid')
   await sql("update public.ediel_messages set message_family='UTILTS',message_code='E73'")
   eq(await plain(),false)
   await deny(()=>stage('prepare'))
 })
 for (const role of ['anon','authenticated','service_role']) {
   eq(await val("select has_function_privilege($1,'gridex_transport_exception.directory_inventory_ended_v1(public.platform_actor_certificates)','execute') as v",[role]),false)
 }
 await assert.rejects(()=>db.exec(text('forward.sql')),e=>e.message==='transport_exception_unreviewed_definition_or_acl'); n++
 await sql('rollback')
 console.log('PASS '+n+' checks, repeats rejected, no dispatch')
}
run().catch(e=>{console.error(e.message,e.where,e.stack?.slice(0,400));process.exitCode=1}).finally(()=>db.close())
