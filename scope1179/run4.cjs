'use strict'
const assert = require('node:assert/strict')
const cp = require('node:child_process'), path = require('node:path')
const { createHash } = require('node:crypto')
const runtime = require('node:module').createRequire('/tmp/gridex-bild536/package.json')
const ts = runtime('typescript')
const t = '8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
const git = (...args) => cp.execFileSync('git',['--no-lazy-fetch','-C','../save1048',...args],{maxBuffer: 8*1024*1024})
const tree = new Map(git('ls-tree','-r',t,'lib','docs/ediel').toString().trim().split('\n').map(line=>[line.split('\t')[1],line.split('\t')[0].split(' ')[2]]))
const cache = new Map()
const hex=(alg,x)=>createHash(alg).update(x).digest('hex')
const addr='network@example.invalid'
const company='00000000-0000-4000-8000-000000000001'
const scope={company_id:company,environment:'production'}
const uid=n=>company.slice(0,-4)+String(n).padStart(4,'0')
const owner={id:uid(2),name:'Syntetisk nätägare',ediel_id:'54321'}
let rows, dispatch, routes, calls
const store={
 from(table){
   if(['route_decision_logs','ediel_routing_decisions','customer_operation_tasks'].includes(table))return {insert(){return this},select(){return this},maybeSingle(){return {data:{id:uid(98)}}},then(ok){ok({error:null})},upsert(){return this}}
   assert(table in rows,table)
   let data=rows[table]
   const sel={
     select(){return this},or(s){if(!s.includes('company_id.eq.'+company))throw Error(s);data=data.filter(r=>!r.company_id||r.company_id===company);return this},eq(k,v){data=data.filter(r=>r[k]===v);return this},
     is(k,v){data=data.filter(r=>r[k]===v);return this},
     in(k,v){data=data.filter(r=>v.includes(r[k]));return this},
     order(){return this},limit(n){assert(data.length<=n);return this},
     then(ok){ok({data,error:null,count:data.length})},
     async maybeSingle(){assert(data.length<=1);return {data:data[0]??null,error:null}}
   }; return sel
 },
 async rpc(name,input){
   calls.push(name)
   if(name==='ediel_registry_dispatch_source_v1'){
     const d=dispatch[input.p_communication_route_id]
     assert(d)
     assert.deepEqual(input,{p_company_id:company,p_communication_route_id:d.communicationRouteId,p_route_profile_id:d.routeProfileId,
       p_environment:'production',p_message_family:'PRODAT',p_application_reference:cases.find((_,i)=>uid(20+i)===input.p_communication_route_id).reference})
     if(d.held) return {data:null,error:new Error('fixture_closed_registry')}
     return {data:d,error:null}
   }
   assert.equal(name,'ediel_registry_route_source_v1')
   assert(routes[input.p_route_id])
   return {data:routes[input.p_route_id],error:null}
 }
}
const overlay=new Map()
overlay.set('lib/routes/routeDecisionEngine.ts',require('node:fs').readFileSync('v4/routeDecisionEngine.ts','utf8'))
overlay.set('lib/ediel/flows/routeDecisionContext.ts',require('node:fs').readFileSync('v4/routeDecisionContext.ts','utf8'))
overlay.set('lib/ediel/outbox/routeContract.ts',require('node:fs').readFileSync('v4/routeContract.ts','utf8'))
function load(q,from=''){
 if(q==='@/lib/supabase/service')return {supabaseService:store}
 if(q==='@/lib/routes/dynamicReceiverResolver')return {resolveDynamicReceiver:async()=>({receiverEdielId:owner.ediel_id,gridOwnerId:owner.id,status:'resolved',receiverSource:'selected_grid_owner',trace:[],warnings:[],issues:[]})}
 if(q==='@/lib/routes/gridOwnerAgreements')return {findActiveGridOwnerAccessAgreement:async()=>{throw Error('unexpected agreement lookup')}}
 if(q==='@/lib/ediel/routeProfileProductionReadiness')return {evaluateRouteProfileProductionReadiness:async input=>{assert.equal(input.applyFixes,false);return {ready:true,blockers:[]}}}
 if(q==='@/lib/ediel/core/versionRegistry')return {resolveCanonicalOutboundVersion:async()=> '26A'}
 if(q==='@/lib/ediel/core/kernel')return load('@/lib/ediel/core/kernelLegacy')
 if(q==='@/lib/supabase/tenantDb')return {tenantDb:id=>{assert.equal(id,company);return {unscoped:()=>store}}}
 if(q==='@/lib/ediel/security/recipientCertificatePlaintext')return new Proxy({}, {get(){throw Error('unexpected plaintext path')}})
 if(q==='zod')return runtime(q)
 if(q==='server-only')return {}
 if(['dns','node:dns','nodemailer','node:net','node:tls','node:https','node:http','net','tls'].includes(q))return new Proxy({}, {get(_,k){if(k==='__esModule')return false;throw Error('network forbidden '+q)}})
 if(q.startsWith('node:')||['nodemailer/lib/addressparser'].includes(q))return runtime(q)
 const p=q.startsWith('@/')?q.slice(2):path.join(path.dirname(from),q)
 const name=[p+'.ts',p+'/index.ts',p].find(v=>tree.has(v))
 if(!name)throw Error('dependency '+q+' from '+from)
 if(cache.has(name))return cache.get(name).exports
 const b=git('cat-file','blob',tree.get(name))
 assert.equal(hex('sha1',Buffer.concat([Buffer.from('blob '+b.length+'\0'),b])),tree.get(name))
 const m={exports:{},sha:hex('sha256',b)}
 cache.set(name,m)
 if(name.endsWith('.json'))return m.exports=JSON.parse(b.toString())
 const input=name==='lib/ediel/core/kernelLegacy.ts'? "import {resolveCanonicalRouteContext} from '@/lib/ediel/core/routeRegistry'; "+b.toString().slice(b.toString().indexOf('export async function resolveCanonicalOutboundContext'),b.toString().indexOf('export async function resolveCanonicalInboundActor')):b.toString()
 const { outputText }=ts.transpileModule(overlay.get(name)??input,{fileName:name,compilerOptions:{esModuleInterop:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}})
 const proc=name==='lib/ediel/rules/generatedFs.ts'?{
   cwd:()=>'/memory',getBuiltinModule(mod){
     assert.equal(mod,'node:fs')
     return {readFileSync(loc,enc){
       const g=loc.slice('/memory/'.length)
       assert.equal(loc,'/memory/'+g)
       assert(g.startsWith('lib/ediel/rules/generated/')&&tree.has(g))
       assert.equal(enc,'utf8')
       const b=git('cat-file','blob',tree.get(g))
       assert.equal(hex('sha1',Buffer.concat([Buffer.from('blob '+b.length+'\0'),b])),tree.get(g))
       return b.toString()
     }}
   }
 }:process
 new Function('module','exports','require','process',outputText+'\n//# sourceURL='+name)(m,m.exports,x=>load(x,name),proc)
 return m.exports
}
const {resolveCanonicalRouteContext,assertFreshBusinessRegistryRouteSource}=load('@/lib/ediel/core/routeRegistry')
const {routeScopeForProcess}=load('@/lib/ediel/routeMatrix')
const {resolveApplicationReference,validateRouteDeclaredApplicationReference}=load('@/lib/ediel/core/applicationReferenceResolver')
console.log('tree',t,'loaded',cache.size)
const cases=[
 {code:'Z01',scope:'customer_masterdata',role:'supplier',profileRole:'electricity_supplier',reference:'23-DDQ-PRODAT'},
 {code:'Z03',scope:'supplier_switch',role:'supplier',profileRole:'electricity_supplier',reference:'23-DDQ-PRODAT'},
 {code:'Z13',scope:'metering_access',role:'energy_service_company',profileRole:'energy_service_company',reference:'23-DGI-PRODAT'},
]
function fixture(sub){
 rows={
   tenant_ediel_profiles:[{...scope,id:uid(3),market:'electricity',is_enabled:true}],
   tenant_actor_identifiers:[{...scope,id:uid(4),actor_id:uid(5),identifier_type:'EdielId',identifier_value:'21660'}],
   tenant_counterparty_relations:[],tenant_actor_roles:[],ediel_actor_settings:[],
   communication_routes:[],ediel_route_runtime_v:[],ediel_route_profiles:[]
 }
 calls=[]
 routes={}
 dispatch={}
 for(const [i,c] of cases.entries()){
   const actor=uid(i===1?10:10+i),rid=uid(20+i),profile=uid(30+i),registry=uid(90)
   if(i!==1)rows.tenant_actor_roles.push({...scope,id:uid(60+i),role_code:c.profileRole,actor_id:uid(5)})
   if(i!==1)rows.ediel_actor_settings.push({...scope,id:actor,actor_role:c.role,role:c.profileRole,
     ediel_id:'21660',actor_ediel_id:'21660',sender_subaddress_prodat:null,default_application_reference:c.reference,is_active:true})
   rows.communication_routes.push({company_id:company,id:rid,route_scope:c.scope,grid_owner_id:owner.id,
     route_name:'Synthetic '+c.code,route_type:'ediel_partner',is_active:true,environment_type:'production',target_email:addr,
     endpoint:addr,target_system:'production_ediel',counterparty_ediel_id:owner.ediel_id})
   rows.ediel_route_runtime_v.push({...scope,communication_route_id:rid,route_profile_id:profile,receiver_ediel_id:owner.ediel_id,
     receiver_subaddress:sub,receiver_sub_address:sub,receiver_message_subaddress:sub,subaddress_required:sub!==null,
     message_family:'PRODAT',message_standard:'edifact',sender_ediel_id:'21660',sender_subaddress:null,
     application_reference:c.reference,message_code:c.code,is_enabled:true})
   rows.ediel_route_profiles.push({...scope,id:profile,communication_route_id:rid,actor_setting_id:actor,is_active:true,
     metadata:{sender_settings_id:actor},own_subaddress:null})
   const source={
     status:'source_qualified',routeId:registry,actorId:uid(91),market:'EL',
     sourceSha256:'c'.repeat(64),sourceRecordSha256:'d'.repeat(64),countryCode:'SE',
     legalEdielId:owner.ediel_id,roles:['grid_owner'],
     wire:{actorId:uid(91),market:'EL',family:'PRODAT',environment:'production',subaddress:sub,applicationReference:null,
       address:addr,transport:'smtp',partyId:owner.ediel_id,interchangePartyId:owner.ediel_id}
   }
   routes[registry]=source
   dispatch[rid]={...structuredClone(source),companyId:company,communicationRouteId:rid,routeProfileId:profile,selectedApplicationReference:c.reference}
 }
  for(const [i,c] of cases.entries()){
   const coding={business_code:null,ack_mode:i===0?'contrl_only':'contrl_and_aperak',ack_policy:i===0?'contrl_only':'contrl_and_aperak'}
   const security={tls_required:true,transport_type:'smtp',encryption_mode:'smime',security_policy_status:'approved',transport_security_mode:'required_encrypted',receiver_certificate_id:uid(80),certificate_required:true,allow_unencrypted_production:false}
   const channel=rows.communication_routes[i]
   Object.assign(channel,{supported_message_codes:[c.code],supported_message_families:['PRODAT'],market_party_role:'grid_owner',route_group:'grid_owner'})
   const runtime=rows.ediel_route_runtime_v[i]
   Object.assign(runtime,{certificate_id:uid(80),...coding,...security,communication_route_active:true,route_scope:c.scope,grid_owner_id:owner.id,route_type:'ediel_partner',target_system:'production_ediel',target_email:addr,receiver_email:addr,smtp_to:addr,receiver_source:'fixed_counterparty',mailbox:'source@company.invalid'})
   delete runtime.message_code
   Object.assign(rows.ediel_route_profiles[i],runtime,{message_code:c.code,production_mode:'live',is_production_ready:true})
 }
 Object.assign(rows.ediel_actor_settings[0],{production_send_lock_enabled:true,first_production_send_approved:true,application_reference:cases[0].reference})
 rows.ediel_certificates=[{...scope,id:uid(80),owner_ediel_id:owner.ediel_id,scope:'company_specific',status:'valid',usage:'outbound_recipient',purpose:'encryption',certificate_purpose:'encryption',valid_from:'2026-01-01',valid_to:'2029-01-01',fingerprint_sha256:'a'.repeat(64),message_family:'PRODAT'}]
}

const {resolveDecisionBackedOutboundContext}=load('@/lib/ediel/flows/routeDecisionContext')
const {evaluateEdielRouteContract}=load('@/lib/ediel/outbox/routeContract')
async function check(){
 let n=0
 for(const sub of ['SCH',null]) for(const i of [0,1]) for(const mode of ['auto','explicit','wrong','business','DGI']){
   const k=mode==='DGI'?2:['auto','explicit'].includes(mode)?i:1-i
   fixture(sub)
   const c=cases[i],rid=uid(20+k)
   if(mode==='business')rows.ediel_route_runtime_v[k].business_code=cases[k].code
   if(!sub)for(const p of rows.ediel_route_profiles)p.metadata.receiver_subaddress_status='not_required_confirmed'
   const doSelect=()=>resolveDecisionBackedOutboundContext({customerId:uid(70),companyId:company,requestType:c.scope,gridOwner:owner,preferredRouteId:mode==="auto"?null:rid,environment:'production',messageFamily:'PRODAT',messageCode:c.code,messageStandard:'edifact',actorUserId:uid(65)})
   if(k===i){
     const result=await doSelect()
     assert.equal(result.route.id,rid)
     await assertFreshBusinessRegistryRouteSource(result,'PRODAT')
     assert.equal(result.ackMode,i===0?'contrl_only':'contrl_and_aperak')
   }else await assert.rejects(doSelect(),err=>k===2?err.decision?.blockingReasons.some(x=>x.code==='unexpected_application_reference'):err.decision?.decisionStatus==='blocked'&&err.decision.blockingReasons.some(x=>x.code==='route_message_code_mismatch'))
   const message={...scope,id:uid(99),communication_route_id:rid,route_profile_id:uid(30+k),message_code:c.code,message_family:'PRODAT',message_standard:'edifact',direction:'outbound',receiver_ediel_id:owner.ediel_id,receiver_email:addr,receiver_sub_address:sub,sender_ediel_id:'21660',application_reference:c.reference,raw_payload:"UNB+UNOC:3+21660:ZZ:+54321:ZZ:"+(sub??'')+"+261231:0655+1'"}
   const outcome=await evaluateEdielRouteContract(message)
   assert.equal(outcome.ok,i===k)
   assert.equal(outcome.blocker,i===k?null:k===2?'route_sender_subaddress_mismatch':'route_message_code_mismatch')
   console.log(i,k,sub,mode,outcome.ok,outcome.blocker)
   n+=2
 }
 console.log(n,'checks passed: both codes, two addresses, three profiles, selection and queue')
}
check().catch(e=>{console.error(e.stack);process.exitCode=1})
