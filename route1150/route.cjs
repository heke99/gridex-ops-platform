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
   assert(table in rows,table)
   let data=rows[table]
   const sel={
     select(){return this},eq(k,v){data=data.filter(r=>r[k]===v);return this},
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
function load(q,from=''){
 if(q==='@/lib/supabase/service')return {supabaseService:store}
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
 const { outputText }=ts.transpileModule(b.toString(),{fileName:name,compilerOptions:{esModuleInterop:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}})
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
   const actor=uid(10+i),rid=uid(20+i),profile=uid(30+i),registry=uid(90)
   rows.tenant_actor_roles.push({...scope,id:uid(60+i),role_code:c.profileRole,actor_id:uid(5)})
   rows.ediel_actor_settings.push({...scope,id:actor,actor_role:c.role,role:c.profileRole,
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
 // Equal network and sender names must never lend an unrelated route.
 for(const row of rows.communication_routes.slice()){
   rows.communication_routes.push({...row,id:uid(100+rows.communication_routes.length),company_id:uid(96),target_email:'other-company@example.invalid'})
   rows.communication_routes.push({...row,id:uid(100+rows.communication_routes.length),grid_owner_id:uid(97),target_email:'other-owner@example.invalid'})
   rows.communication_routes.push({...row,id:uid(100+rows.communication_routes.length),environment_type:'agt_test',target_email:'test-only@example.invalid'})
 }
}
async function resolve(i,explicit=false) {
 const c=cases[i], applicationReference=resolveApplicationReference({messageFamily:'PRODAT',businessCode:c.code})
 const requestType=routeScopeForProcess({messageFamily:'PRODAT',messageCode:c.code,applicationReference})
 assert.equal(requestType,c.scope)
 assert.equal(applicationReference,c.reference)
 return resolveCanonicalRouteContext({requestType,gridOwner:owner,preferredRouteId:explicit?uid(20+i):null,
   companyId:company,environment:'production',messageStandard:'edifact',applicationReference})
}
async function read(i,explicit=false){
 const result=await resolve(i,explicit)
 await assertFreshBusinessRegistryRouteSource(result,'PRODAT')
 return result
}
let n=0
function pass(...parts){ console.log('PASS',++n,...parts) }
async function check(){
 for(const [i,c] of cases.entries()){
  const tag=c.code
  for(const sub of [null,'SCH','PRODAT'])for(const explicit of [false,true]){
   fixture(sub)
   const result=await read(i,explicit)
   assert.equal(result.routeSelectionSource,explicit?'explicit_route':'auto_route')
   assert.equal(result.route.grid_owner_id,owner.id)
   assert.equal(result.route.id,uid(20+i))
   assert.equal(result.routeRuntime.route_profile_id,uid(30+i))
   assert.equal(result.routeRuntime.actor_setting_id,uid(10+i))
   assert.equal(result.actor.actorRole,c.role)
   assert.equal(result.actor.actor.id,uid(10+i))
   assert.equal(result.actor.legalActorEdielId,'21660')
   assert.equal(result.senderEdielId,'21660')
   assert.equal(result.senderSubAddress,null)
   assert.equal(result.receiverEdielId,owner.ediel_id)
   assert.equal(result.receiverEmail,addr)
   assert.equal(result.receiverSubAddress,sub)
   assert.equal(result.receiverMessageSubAddress,sub)
   assert.equal(result.applicationReference,c.reference)
   assert.equal(validateRouteDeclaredApplicationReference({messageFamily:'PRODAT',businessCode:c.code,routeProfile:{applicationReference:result.routeRuntime.application_reference}}).ok,true)
   assert.deepEqual(calls,['ediel_registry_dispatch_source_v1','ediel_registry_route_source_v1'])
   pass(tag,c.reference,explicit?'explicit':'auto',sub??'blank',addr)
  }
  for(const [key,change,reason,explicit=false] of [
   ['inactive',r=>r.is_active=false,/Ingen aktiv communication_route/],
   ['explicit-inactive-only',r=>r.is_active=false,/Ingen aktiv communication_route/,true],
   ['wrong-tenant',r=>r.company_id=uid(99),/Ingen aktiv communication_route/],
   ['missing-tenant-role',()=>rows.tenant_actor_roles.splice(i,1),/canonical_actor_market_role_missing/],
   ['wrong-environment',r=>r.environment_type='agt_test',/canonical_route_environment_mismatch/,true],
   ['ambiguous',r=>rows.communication_routes.push({...r,id:uid(51)}),/communication_route_ambiguous/],
   ['inactive-profile',(_,p)=>p.is_active=false,/ediel_route_profile_inactive/],
   ['wrong-role',(_,p)=>{p.actor_setting_id=uid(11-i);p.metadata.sender_settings_id=uid(11-i)},/ediel_route_profile_inactive/],
   ['wrong-profile-owner',(_,p)=>p.company_id=uid(96),/ediel_route_profile_inactive/],
   ['role-mirror',(_,p)=>p.metadata.sender_settings_id=uid(11-i),/ediel_route_profile_inactive/],
   ['wrong-sender-sub',(_,p)=>p.own_subaddress='UNKNOWN',/route_sender_subaddress_mismatch/],
   ['missing-runtime',()=>rows.ediel_route_runtime_v.splice(i,1),/ediel_registry_owned_route_profile_required/],
   ['wrong-runtime-owner',(_,p,v)=>v.receiver_ediel_id='54322',/ediel_registry_dispatch_context_mismatch/],
   ['stale-email',r=>r.target_email='stale@example.invalid',/ediel_registry_dispatch_context_mismatch/],
   ['stale-sub',(_,p,v)=>v.receiver_subaddress='OTHER',/ediel_registry_dispatch_context_mismatch/],
   ['required-sub',(_,p,v)=>{v.receiver_subaddress=v.receiver_sub_address=v.receiver_message_subaddress=null},/Route saknar registrerad/],
   ['closed-source',r=>dispatch[r.id].held=true,/fixture_closed_registry/],
   ['held-source',r=>Object.assign(routes[dispatch[r.id].routeId],{status:'held',reason:'inactive'}),/ediel_registry_dispatch_result_invalid/],
   ['wrong-reference',r=>dispatch[r.id].selectedApplicationReference=cases[1-i].reference,/ediel_registry_dispatch_result_invalid/],
   ['stale-source',r=>dispatch[r.id].sourceRecordSha256='e'.repeat(64),/ediel_registry_dispatch_result_invalid/],
   ['gas',r=>{for(const s of [routes[uid(90)],dispatch[r.id]])s.wire.market=s.market='GAS'},/ediel_registry_dispatch_result_invalid/],
  ]){
   fixture('SCH')
   change(rows.communication_routes[i],rows.ediel_route_profiles[i],rows.ediel_route_runtime_v[i])
   await assert.rejects(read(i,explicit),reason,key)
   pass(tag,key)
  }
 }
 console.log('TOTAL',n)
 for(const [path,m] of cache) if(/(routeRegistry|config|tenantEdielIdentity|actorRegistry|routeMatrix|applicationReferenceResolver|registryMarketSource|db-routes)\.ts$/.test(path))console.log('source',path,m.sha)
}
check().catch(e=>{console.error(e);process.exitCode=1})
