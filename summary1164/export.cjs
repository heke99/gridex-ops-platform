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
const owner={id:uid(2),name:'Syntetisk nätägare',ediel_id:'88882'}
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
 if(q.startsWith('node:')||['zod','nodemailer/lib/addressparser'].includes(q))return runtime(q)
 const p=q.startsWith('@/')?q.slice(2):path.join(path.dirname(from),q)
 const name=[p+'.ts',p+'/index.ts',p].find(v=>tree.has(v))
 if(!name)throw Error('dependency '+q+' from '+from)
 if(cache.has(name))return cache.get(name).exports
 const b=git('cat-file','blob',tree.get(name))
 assert.equal(hex('sha1',Buffer.concat([Buffer.from('blob '+b.length+'\0'),b])),tree.get(name))
 const m={exports:{},sha:hex('sha256',b)}
 cache.set(name,m)
 if(name.endsWith('.json'))return m.exports=JSON.parse(b.toString())
 const text=['lib/ediel/productionAttestation.ts','lib/ediel/productionReadiness.part-2.ts','lib/ediel/productionReadiness.part-3.ts'].includes(name)?require('node:fs').readFileSync(path.basename(name),'utf8'):b.toString()
 m.sha=hex('sha256',text)
 const { outputText }=ts.transpileModule(text,{fileName:name,compilerOptions:{esModuleInterop:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}})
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
   tenant_actor_identifiers:[{...scope,id:uid(4),actor_id:uid(5),identifier_type:'EdielId',identifier_value:'88881'}],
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
     ediel_id:'88881',actor_ediel_id:'88881',sender_subaddress_prodat:null,application_reference:c.reference,default_application_reference:c.reference,is_active:true})
   rows.communication_routes.push({company_id:company,id:rid,route_scope:c.scope,grid_owner_id:owner.id,
     route_name:'Synthetic '+c.code,route_type:'ediel_partner',is_active:true,environment_type:'production',target_email:addr,
     endpoint:addr,target_system:'production_ediel',counterparty_ediel_id:owner.ediel_id})
   rows.ediel_route_runtime_v.push({...scope,communication_route_id:rid,route_profile_id:profile,receiver_ediel_id:owner.ediel_id,
     receiver_subaddress:sub,receiver_sub_address:sub,receiver_message_subaddress:sub,subaddress_required:sub!==null,
     message_family:'PRODAT',message_standard:'edifact',sender_ediel_id:'88881',sender_subaddress:null,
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
const raw=path=>git('cat-file','blob',tree.get(path)).toString().split('\n')
const read=(part,a,b)=>raw('lib/ediel/productionReadiness.part-'+part+'.ts').slice(a-1,b).join('\n')
const fs=require('node:fs')
assert.equal(hex('sha256',fs.readFileSync('../choice1160/v3/productionAttestation.ts')),'b119d29b6f980fab0bac0c1b74d94bb8f95f6533013eca9b39ec1e818e7e931c')
const uuid=require('node:crypto').randomUUID
assert.equal(hex('sha256',fs.readFileSync('predicates.sql')),'a46f7a7ee55878808d30ea12988f32843bf70f6e4ec50b9bd017b4607debe044')
function substitute(name,exports){cache.set('lib/ediel/'+name+'.ts',{exports})}
const actor=uid(78),fingerprint='f'.repeat(64),baseRpc=store.rpc
const wizardId=uid(45), roles=['supplier','esco'], keys=roles.map(r=>r+'|PRODAT')
let state
function simulateSQL() {
 // Only fresh superadmin PRODAT-v2 attestations and shadow profiles in this closed world.
 // All gates unrelated to routing assumed green, or unrelated gap deliberately injected.
 const capabilities=state.active.map(i=>{
   const actorRole=roles[i], routes=[]
   for(const r of rows.ediel_route_profiles){
     assert.equal(r.company_id,company)
     assert.equal(r.environment,'production')
     assert.equal(r.message_family,'PRODAT')
     assert(r.is_active&&r.is_enabled&&!r.is_test_route&&r.production_mode==='shadow')
     assert.equal(r.sender_ediel_id,'88881')
     const c=rows.communication_routes.find(x=>x.id===r.communication_route_id)
     assert(c.is_active&&c.company_id===company&&(c.environment_type??'production')==='production')
     // schema.sql:96697-96709. Templates have neither registry nor receiver.
     if([wizardId,uid(46)].includes(r.id)){
       assert(!r.metadata.platform_actor_route_id&&!r.receiver_ediel_id&&!c.target_email&&!c.grid_owner_id)
       assert.equal(r.application_reference,'23-DDQ-PRODAT')
       // Hypothesis only: exclude generic templates for the two fixed-recipient business capabilities.
       if(state.strict) continue
     }else{
       // A prepared audit receipt is only current for its own role
       assert.equal(r.metadata.preparedForApproval,true)
       if(r.attestedRole!==actorRole) continue
       assert.equal(r.actor_setting_id,uid(10+i))
       assert.equal(r.application_reference,cases[i].reference)
       assert(state.existing.some(z=>z.receiver===r.receiver_ediel_id))
       assert.equal(c.target_email,addr)
     }
     if(r.application_reference.startsWith('23-DDQ-')&&actorRole==='esco'||r.application_reference.startsWith('23-DGI-')&&actorRole==='supplier')continue
     routes.push({id:r.id,receiverEdielId:r.receiver_ediel_id,preparedForApproval:!!r.metadata.preparedForApproval})
   }
   const missing=state.gap?['mailbox_missing']:[]
   if(!routes.length)missing.push('production_route_missing')
   return {actorRole,messageFamily:'PRODAT',evidenceReference:state.inputs[i].evidenceReference,approvedAt:state.inputs[i].approvedAt,actorTestApproved:true,ready:missing.length===0,missing,codes:i?['Z13','Z18']:state.noZ01?['Z03']:['Z01','Z03'],routes}
 })
 if(state.utilts)capabilities.push({actorRole:'supplier',messageFamily:'UTILTS',actorTestApproved:true,ready:true,missing:[],codes:['E73'],routes:[{id:uid(231),receiverEdielId:null}]})
 return {companyId:company,completionRequired:!!state.live,capabilities,heldDigest:null,heldMessages:0,ownChanges:[]}
}
store.rpc=async(name,input)=>{
 if(name==='ediel_registry_route_source_v1')return baseRpc(name,input)
 if(name==='canonical_capture_ediel_configuration_snapshot')return {data:{id:state.snapshotId,configuration_hash:state.hash}}
 if(name==='gridex_company_go_live_readiness')return {data:{supplier_required:true}}
 assert.equal(input.p_company_id,company)
 if(state.live&&name==='ediel_verified_grid_owner_routes_v1'){assert.equal(input.p_actor_user_id,null);return {data:{targets:[],total:0},error:null}}
 assert.equal(input.p_actor_user_id,actor)
 const ok=data=>({data,error:null})
 if(name==='ediel_production_attestation_view_v1')return ok({companyId:company,items:[],attestations:(state.pending??state.active).map(i=>({actorRole:roles[i],messageFamily:'PRODAT',identity:{approvalFormVersion:state.old?1:2}}))})
 assert.equal(input.p_capability_fingerprint,fingerprint)
 if(name==='ediel_production_activation_options_v1')return ok(simulateSQL())
 if(name==='ediel_verified_grid_owner_routes_v1'){
   // schema.sql:36238-36248, live=false, p_check_profile=null, valid v2 input.
   const targets=[]
   for(const a of simulateSQL().capabilities){
     if(JSON.stringify(a.missing)!=='["production_route_missing"]')continue
     const supplier=a.actorRole==='supplier'
     for(const z of state.existing){
       // schema.sql 36326–36410, 36476–87. One generic platform route per synthetically modelled receiver.
       // Existing DDQ is a peer for ESCO only with proper receipt, exact EL source and active or prepared status.
       if(!state.source)continue
       const peer=!supplier&&z.prepared&&z.audit&&z.source&&z.mode==='shadow'&&z.code==='Z01'&&z.scope==='customer_masterdata'&&z.ack==='contrl_only'
       const own=peer?null:z
       if(own&&own.application!==cases[+!supplier].reference){state.collisions++;continue}
       if(own&&(!a.codes.includes(own.code)||own.mode!=='disabled'))continue
       targets.push({company,registry:z.registry,source:'c'.repeat(64),actor:z.actor,family:'PRODAT',role:a.actorRole,setting:uid(10+roles.indexOf(a.actorRole)),sender:'88881',
        receiver:z.receiver,subaddress:state.sub,unb:'88881:ZZ:',address:z.address,application:null,code:own?.code??null,codes:a.codes,prepared:own?.id??null,
        materialized:!!own,live:false,approver:actor})
     }
   }
   state.count=targets.length
   return ok({targets,total:targets.length})
 }
 assert.equal(name,'ediel_open_verified_grid_owner_route_v1')
 const {p_candidate:c,p_projection:p}=input
 assert.equal(c.live,false)
 const i=roles.indexOf(c.role)
 assert.equal(p.application,cases[i].reference)
 assert.equal(p.scope,i?'metering_access':'customer_masterdata')
 assert.equal(p.ack,i?'contrl_and_aperak':'contrl_only')
 assert.equal(p.messageCode,i?null:'Z01')
 const z=state.existing.find(x=>x.registry===c.registry)
 assert(z && z.receiver===c.receiver)
 if(!i){assert(c.materialized);assert.equal(c.prepared,z.id);assert.equal(z.ack,'contrl_and_aperak')
 const v_ack=p.ack
 assert(['contrl_and_aperak',v_ack].includes(z.ack))
 Object.assign(z,{mode:'shadow',prepared:true,audit:true,source:true,ack:v_ack,ack_policy:v_ack})
 assert.equal(z.ack,'contrl_only')
 assert.equal(z.ack_policy,'contrl_only')}
 assert.equal(input.p_certificate_id,uid(81))
 assert.equal(c.setting,uid(10+i))
 rows.communication_routes.push({...scope,id:uid(20+i),is_active:true,environment_type:'production',grid_owner_id:owner.id,target_email:addr})
 rows.ediel_route_profiles.push({...scope,id:uid(30+i),receiver_sub_address:state.sub,receiver_subaddress:state.sub,transport_type:'smtp',tls_required:true,mailbox_id:uid(82),mailbox:'trial@example.invalid',smtp_to:addr,receiver_email:addr,receiver_certificate_id:uid(81),route_version:7,message_code:p.messageCode,communication_route_id:uid(20+i),actor_setting_id:c.setting,metadata:{preparedForApproval:true,sender_settings_id:c.setting},
   sender_ediel_id:c.sender,attestedRole:c.role,application_reference:p.application,receiver_ediel_id:c.receiver,receiver_source:'fixed_counterparty',encryption_mode:'smime',
   production_mode:'shadow',is_active:true,is_enabled:true,message_family:c.family})
 state.prepared.push(c.role)
 return ok({companyId:company,status:'prepared',routeProfileId:uid(30+i)})
}
substitute('capabilityFingerprint',{currentEdielCapabilityFingerprint:()=>fingerprint})
substitute('mailReadiness',{assertEdielSmtpReadiness:()=>({host:'smtp.example.invalid',from:'sender@example.invalid',port:465})})
substitute('routeProfileProductionReadiness',{checkPlannedProductionRoute:async p=>{
 assert.equal(p.company_id,company)
 assert(p.tls_required&&p.certificate_required&&!p.allow_unencrypted_production)
 assert.equal(p.encryption_mode,'smime')
 assert(state.existing.some(z=>z.receiver===p.receiver_ediel_id))
 assert.equal(p.receiver_subaddress,state.sub)
 const held=state.invalid&&p.application_reference==='23-DGI-PRODAT'
 const blockers=[{code:'production_send_locked'}]
 if(held) blockers.push({code:'receiver_certificate_missing'})
 return {ready:false,blockers,updates:held?{}:{receiver_certificate_id:uid(81),security_policy_status:'approved'},evidence:{certificate:{fingerprintSha256:'c'.repeat(64)}}}
}})
substitute('productionRouteOpening',{openCompanyProductionRoutes:async({managedFamilies})=>assert(state.old||managedFamilies.includes('PRODAT'))})
const activation=load('@/lib/ediel/productionActivation')

const tick=()=>{
 while(Date.now()<=state.clock)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1)
 state.clock=Date.now()
 return new Date(state.clock).toISOString()
}
const serial=row=>JSON.parse(JSON.stringify(row))
const stop=Symbol('isolated no activation')
activation.activateCompanyProduction=async args=>{state.last=args;throw stop}

const storeFrom=store.from
store.from=table=>{
 if(table==='ediel_production_readiness_checks'){
  const filters={}
  return {
    insert(row){
      const time=tick()
      const copy=serial({id:uuid(),checked_at:time,created_at:time,stale_reason:null,...row})
      state.checks.push(copy)
      return {select:()=>({maybeSingle:async()=>({data:{id:copy.id,checked_at:time,checked_by:copy.checked_by},error:null})})}
    },
    select(columns){assert.equal(columns,'configuration_snapshot_id,configuration_hash');return this},
    eq(key,value){filters[key]=value;return this},
    async single(){
      assert.equal(filters.company_id,company)
      const row=state.checks.find(c=>c.id===filters.id&&c.company_id===filters.company_id)
      assert(row)
      return {data:{configuration_snapshot_id:row.configuration_snapshot_id,configuration_hash:row.configuration_hash},error:null}
    }
  }
 }
 if(table==='ediel_go_live_events')return {async insert(row){
    assert.equal(row.company_id,company)
    assert.equal(row.event_type,'production_dry_run')
    assert.equal(row.metadata.previewMetadata.wouldSend,false)
    // Only the two database defaults are supplied by the isolated store.
    state.events.push(serial({id:uuid(),created_at:tick(),...row}))
    return {error:null}
 }}
 return storeFrom(table)
}

cache.set('lib/tenant/scope.ts',{exports:{isMissingRelationError:()=>false}})
cache.set('lib/production/supplyStartRequirements.ts',{exports:{productionSupplyStartIssues:async()=>({blocking:[],warnings:[]})}})
substitute('certificationEvidence',{getEdielCertificationEvidenceReadiness:async()=>({missing:[]})})
substitute('actorTesting',{ACTOR_TEST_CASES:[]})
substitute('productionReadinessTestAuthority',{evaluateCanonicalActorTestReadiness:()=>({ready:true,prodatPassed:0,prodatTotal:0,utiltsPassed:0,utiltsTotal:0})})
substitute('operations/runtimeHealth',{getLatestSystemClockHealth:async()=>({status:'ok'})})
substitute('ruleEditionReadiness',{readEdielRuleEditionReadiness:async()=>({status:'match',message:'fixture only'})})
const c=raw('lib/ediel/security/outboundRecipientCertificate.ts')
const bindings={}
new Function('exports',ts.transpileModule(c.slice(55,58).concat(c.slice(86,93)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(bindings)
substitute('security/outboundRecipientCertificate',{...bindings,resolveOutboundRecipientCertificate:async p=>{
 assert.equal(p.receiverEdielId,owner.ediel_id)
 assert.equal(p.receiverSubaddress,state.sub)
 assert.equal(p.smtpTo,addr)
 assert.equal(p.companyId,company)
 assert.equal(p.certificateId,uid(81))
 assert([uid(30),uid(31)].includes(p.routeProfileId))
 state.resolved.push(p)
 return {id:uid(81)}
}})
const helpers=load('@/lib/ediel/productionReadiness.part-1')
Object.assign(helpers,{
 getCompany:async id=>({id,status:'active',production_ediel_id:'88881',ediel_production_status:'prepared',ediel_primary_production_route_profile_id:wizardId,technical_contact_email:'ops@example.invalid',esett_status:'ready',production_mailbox:'trial@example.invalid'}),
 getLatestMessage:async()=>null,getLatestGoLiveEvents:async()=>[],safeCount:async()=>0,
 readProductionMailboxes:async()=>[{id:uid(82),...scope,is_active:true,email_address:'trial@example.invalid',secret_reference:'test-only'}],
 safeSelect:async table=>{
  if(table==='ediel_actor_settings')return [{...scope,id:uid(95),environment:'test',is_active:true},...rows.ediel_actor_settings]
  if(table==='ediel_route_profiles')return [{...scope,id:uid(96),environment:'test',communication_route_id:uid(97),is_active:true,is_enabled:true},...rows.ediel_route_profiles]
  if(table==='ediel_brp_settings')return [{...scope,brp_ediel_id:'88889',is_enabled:true,is_active:true,is_default:true}]
  if(table==='ediel_send_locks')return [{...scope,locked:true}]
  if(table==='ediel_production_readiness_checks')return state.checks.slice(-1)
  if(table==='ediel_go_live_events')return state.events.slice(-1)
  throw Error(table)
 }
})
const {getCompanyProductionReadiness}=load('@/lib/ediel/productionReadiness.part-2')
substitute('scopedCapabilityReadiness',{})
cache.set('lib/tenant/operationPolicy.ts',{exports:{}})
const {runProductionDryRun}=load('@/lib/ediel/productionReadiness.part-3')
substitute('productionReadiness',{getCompanyProductionReadiness,runProductionDryRun})
const {finishProductionApproval}=load('@/lib/ediel/productionAttestation')
function seed(over) {
 fixture(over.sub)
 state={clock:0,resolved:[],active:[0,1],template:true,source:true,strict:false,prepared:[],passed:new Set(),blocked:new Set(),dry:[],existing:[],collisions:0,...over}
 rows.ediel_route_profiles=[];rows.communication_routes=[];rows.ediel_production_state=[]
 for(const a of rows.ediel_actor_settings)Object.assign(a,{receiver_subaddress:'OLD',mailbox:'trial@example.invalid',production_send_lock_enabled:true,first_production_send_approved:false})
 if(state.template) for(let j=0;j<2;j++){
  rows.ediel_route_profiles.push({...scope,id:uid(45+j),communication_route_id:uid(48+j),actor_setting_id:uid(10),sender_ediel_id:'88881',mailbox_id:uid(82),mailbox:'trial@example.invalid',tls_required:true,transport_type:'smtp',
   metadata:{source:'platform_go_live_route_wizard'},receiver_source:'selected_metering_point_grid_owner',dynamic_receiver_strategy:'resolve_from_selected_metering_point_grid_owner',receiver_ediel_id:null,application_reference:'23-DDQ-PRODAT',
   is_enabled:true,is_active:true,is_test_route:null,message_family:'PRODAT',production_mode:'shadow',encryption_mode:'smime'})
  rows.communication_routes.push({company_id:company,id:uid(48+j),is_active:true,route_scope:'supplier_switch',environment_type:null,grid_owner_id:null,target_email:null})
 }
 for(let i=0;i<172;i++){
  const z={id:i?uid(1000+i):uid(30),registry:i?uid(2000+i):uid(90),actor:i?uid(3000+i):uid(91),receiver:i?String(88882+i):owner.ediel_id,address:i?'owner'+i+'@example.invalid':addr,
    code:'Z01',scope:'customer_masterdata',ack:'contrl_and_aperak',materialized:true,source:false,audit:false,prepared:false,mode:'disabled',application:'23-DDQ-PRODAT'}
  state.existing.push(z)
 }
}
async function attempt(reverse=false){
 const r=await finishProductionApproval({companyId:company,actorUserId:actor,selection:state.only??(reverse?[...keys].reverse():keys),heldDigest:null})
   .catch(err=>{if(err===stop)return {status:'sentinel'};throw err})
 assert(rows.ediel_actor_settings.every(a=>a.production_send_lock_enabled&&!a.first_production_send_approved))
 assert(state.existing.every(x=>x.code==='Z01'&&x.scope==='customer_masterdata'&&x.ack===(x.prepared?'contrl_only':'contrl_and_aperak')))
 return r.status
}
;(async()=>{
 const groups=[]
 for(const reverse of [false,true]){
   const inputs=[0,1].map((n)=>({evidenceReference:'intyg:'+uuid(),approvedAt:'2026-01-03T00:0'+n+':00+00:00'}))
   const snapshotId=uuid(),hash=hex('sha256','localSyntheticSnapshot:'+snapshotId)
   seed({inputs,snapshotId,hash,checks:[],events:[],strict:true,sub:reverse?null:'SCH'})
   assert.equal(await attempt(reverse),'waiting')
   assert.equal(state.events.length,0)
   assert.equal(state.existing.filter(x=>x.prepared&&x.ack==='contrl_only').length,1)
   const status=await attempt(reverse)
   if(status!=='sentinel')console.log(state.events.map(r=>r.to_status),state.checks.map(x=>x.blocking_issues.map(i=>i.code)),state.resolved.length)
   assert.equal(status,'sentinel')
   assert.equal(state.events.length,2)
   assert.equal(state.last.dryRunId,state.events.at(-1).id)
   assert.deepEqual(state.events.map(row=>row.metadata.previewMetadata.selection.messageCode),reverse?['Z13','Z01']:['Z01','Z13'])
   const expected=Object.fromEntries(inputs.map((data,i)=>[roles[i],{...data,routeProfileId:uid(30+i),routeVersion:'7',messageCode:i?'Z13':'Z01'}]))
   for(const event of state.events){
     const m=event.metadata, v=m.previewMetadata, s=v.selection
     const e=expected[s.actorRole]
     assert(m.success&&v.dryRunOnly&&!v.wouldSend&&!v.wouldBeBlocked)
     assert.equal(v.edielId,'88881')
     assert.equal(s.routeProfileId,e.routeProfileId)
     assert.equal(s.routeVersion,e.routeVersion)
     assert.equal(s.messageCode,e.messageCode)
     assert.equal(v.receiverSubAddress,state.sub)
     assert.equal(v.productionRouteProfileId,s.routeProfileId)
     assert.equal(v.productionProdatRouteProfileId,s.routeProfileId)
     assert.deepEqual(v.approvedCapabilities,inputs.map((data,i)=>({actorRole:roles[i],messageFamily:'PRODAT',...data})))
     assert.equal(v.excludedCapabilities.length,0)
     assert.equal(state.checks.filter(row=>row.id===event.readiness_check_id).length,1)
   }
   const checks=state.checks
   assert.equal(checks.length,4)
   assert.equal(state.resolved.length,4)
   assert.equal(state.last.readinessCheckId,checks[3].id)
   for(let i=0;i<4;i++){
     const event=state.events[i<2?0:1]
     const s=event.metadata.previewMetadata.selection
     const snap=checks[i].readiness_snapshot
     assert.equal(snap.summary.activeProductionProdatRouteProfileId,s.routeProfileId)
     assert.equal(snap.summary.activeProductionRouteProfileId,s.routeProfileId)
     assert.equal(snap.summary.receiverSubAddress,state.sub)
     assert.equal(state.resolved[i].routeProfileId,s.routeProfileId)
     assert.equal(snap.latestCheck.id,checks[i-1]?.id??null)
     assert.equal(snap.latestDryRun.id,state.events[Math.floor((i-1)/2)]?.id??null)
     if(!(i%2))assert.equal(event.readiness_check_id,checks[i].id)
   }
   groups.push({companyId:company,actorUserId:actor,snapshotId,hash,lastId:state.last.dryRunId,readinessId:state.last.readinessCheckId,expected,events:state.events,checks})
   console.log('PASS',reverse?'Z13+Z01':'Z01+Z13',state.events.length,'actual metadata inserts, no activation')
 }
 const data=JSON.stringify(groups,null,2)
 assert(!data.includes('21660'))
 fs.writeFileSync('export.json',data,{flag:'wx'})
 console.log('sha256 export.json',hex('sha256',data))
 console.log('sha256 productionReadiness.part-3.ts',cache.get('lib/ediel/productionReadiness.part-3.ts').sha)
})().catch(err=>{console.error(err);process.exitCode=1})
