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
 const { outputText }=ts.transpileModule(name==='lib/ediel/productionAttestation.ts'?require('node:fs').readFileSync('v3/productionAttestation.ts','utf8'):b.toString(),{fileName:name,compilerOptions:{esModuleInterop:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}})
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
     ediel_id:'21660',actor_ediel_id:'21660',sender_subaddress_prodat:null,application_reference:c.reference,default_application_reference:c.reference,is_active:true})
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
const raw=path=>git('cat-file','blob',tree.get(path)).toString().split('\n')
const read=(part,a,b)=>raw('lib/ediel/productionReadiness.part-'+part+'.ts').slice(a-1,b).join('\n')
const fs=require('node:fs')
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
     assert.equal(r.sender_ediel_id,'21660')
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
   return {actorRole,messageFamily:'PRODAT',actorTestApproved:true,ready:missing.length===0,missing,codes:i?['Z13','Z18']:state.noZ01?['Z03']:['Z01','Z03'],routes}
 })
 if(state.utilts)capabilities.push({actorRole:'supplier',messageFamily:'UTILTS',actorTestApproved:true,ready:true,missing:[],codes:['E73'],routes:[{id:uid(231),receiverEdielId:null}]})
 return {companyId:company,completionRequired:!!state.live,capabilities,heldDigest:null,heldMessages:0,ownChanges:[]}
}
store.rpc=async(name,input)=>{
 if(name==='ediel_registry_route_source_v1')return baseRpc(name,input)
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
       targets.push({company,registry:z.registry,source:'c'.repeat(64),actor:z.actor,family:'PRODAT',role:a.actorRole,setting:uid(10+roles.indexOf(a.actorRole)),sender:'21660',
        receiver:z.receiver,subaddress:'SCH',unb:'21660:ZZ:',address:z.address,application:null,code:own?.code??null,codes:a.codes,prepared:own?.id??null,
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
 rows.ediel_route_profiles.push({...scope,id:uid(30+i),route_version:7,message_code:p.messageCode,communication_route_id:uid(20+i),actor_setting_id:c.setting,metadata:{preparedForApproval:true,sender_settings_id:c.setting},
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
 assert.equal(p.receiver_subaddress,'SCH')
 const held=state.invalid&&p.application_reference==='23-DGI-PRODAT'
 const blockers=[{code:'production_send_locked'}]
 if(held) blockers.push({code:'receiver_certificate_missing'})
 return {ready:false,blockers,updates:held?{}:{receiver_certificate_id:uid(81),security_policy_status:'approved'},evidence:{certificate:{fingerprintSha256:'c'.repeat(64)}}}
}})
substitute('productionRouteOpening',{openCompanyProductionRoutes:async({managedFamilies})=>assert(state.old||managedFamilies.includes('PRODAT'))})
const activation=load('@/lib/ediel/productionActivation')
const deps={
  ...activation,...load('@/lib/ediel/core/marketRole'),...load('@/lib/ediel/productionMailboxScope'),...load('@/lib/ediel/core/registeredSenderSubaddress'),
  currentBlocks:()=>state.blocked,pass:(_,code)=>state.passed.add(code),block:(_,code)=>state.blocked.add(code)
}
// Evaluate only the named unmodified route / sender / template / dry-run selection sections. No I/O.
const tsSource=[
 read(1,309,319),read(1,325,334),read(1,336,380),read(1,414,423),
 'export async function getCompanyProductionReadiness(companyId,options){const {actors,routes,company}=fixtureData();',
 read(2,171,173),read(2,178,212),read(2,408,411),
 'const verifiedRecipient=Boolean(productionProdatRoute?.metadata?.preparedForApproval);',
 read(2,441,487),read(2,553,573),'const actorEdielId=productionActor?.ediel_id;',read(2,733,809),
 'return {blockingIssues:Array.from(currentBlocks()).map(code=>({code,area:"test",message:code})),warnings:[],summary:{activeProductionProdatRouteProfileId:productionProdatRoute?.id,actor:productionActor?.id}}}',
 read(3,16,70),'return result;}',
].join('\n')
const transpiled=ts.transpileModule(tsSource,{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}})
assert.deepEqual(transpiled.diagnostics.map(e=>e.messageText),[])
const parts={}
new Function('exports','require','fixtureData',...Object.keys(deps),transpiled.outputText)(parts,q=>load(q,'lib/ediel/productionReadiness.part-2.ts'),()=>({
   actors:rows.ediel_actor_settings,routes:rows.ediel_route_profiles,company:{ediel_primary_production_route_profile_id:state.template?wizardId:null,ediel_primary_actor_setting_id:null}
}),...Object.values(deps))
const stop=Symbol('isolated no activation')
activation.activateCompanyProduction=async args=>{state.last=args;throw stop}
substitute('productionReadiness',{getCompanyProductionReadiness:async(...a)=>{
 const out=await parts.getCompanyProductionReadiness(...a)
 const n=state.dry.length
 const meta=structuredClone(state.dry.at(-1)??{})
 if(n&&state.sameOtherGroup)meta.previewMetadata.selection.trialGroupId=require('node:crypto').randomUUID()
 if(n&&state.sameOtherTry)meta.previewMetadata.selection.trialId=require('node:crypto').randomUUID()
 if(n&&state.version)meta.previewMetadata.selection.routeVersion='6'
 return {...out,configurationSnapshot:{id:uid(87),hash:n&&state.changed?'new':'same'},latestCheck:{id:uid(95)},latestDryRun:{id:n?uid(state.replay?101:100+n):null,
  metadata:n>1&&state.swapped?state.dry[0]:meta}}
},runProductionDryRun:async(...args)=>{
 const out=await parts.runProductionDryRun(...args)
 assert.equal(out.previewMetadata.wouldSend,false)
 state.dry.push(out)
 if(state.invalidSecond&&state.dry.length===2)out.success=false
 return out
}})
const {finishProductionApproval}=load('@/lib/ediel/productionAttestation')
function seed(over) {
 fixture('SCH')
 state={active:[0,1],template:true,source:true,strict:false,prepared:[],passed:new Set(),blocked:new Set(),dry:[],existing:[],collisions:0,...over}
 rows.ediel_route_profiles=[];rows.communication_routes=[];rows.ediel_production_state=[]
 for(const a of rows.ediel_actor_settings)Object.assign(a,{production_send_lock_enabled:true,first_production_send_approved:false})
 if(state.template) for(let j=0;j<2;j++){
  rows.ediel_route_profiles.push({...scope,id:uid(45+j),communication_route_id:uid(48+j),actor_setting_id:uid(10),sender_ediel_id:'21660',
   metadata:{source:'platform_go_live_route_wizard'},receiver_source:'selected_metering_point_grid_owner',dynamic_receiver_strategy:'resolve_from_selected_metering_point_grid_owner',receiver_ediel_id:null,application_reference:'23-DDQ-PRODAT',
   is_enabled:true,is_active:true,is_test_route:null,message_family:'PRODAT',production_mode:'shadow',encryption_mode:'smime'})
  rows.communication_routes.push({company_id:company,id:uid(48+j),is_active:true,route_scope:'supplier_switch',environment_type:null,grid_owner_id:null,target_email:null})
 }
 for(let i=0;i<172;i++){
  const z={id:i?uid(1000+i):uid(30),registry:i?uid(2000+i):uid(90),actor:i?uid(3000+i):uid(91),receiver:i?String(54321+i):owner.ediel_id,address:i?'owner'+i+'@example.invalid':addr,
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
function check(label,count,dry,last) {
 const codes=state.dry.map(d=>d.previewMetadata.selection.messageCode)
 assert.equal(state.count,count)
 assert.deepEqual(codes,dry)
 assert.equal(!!state.last,last)
 if(last) {
   assert.equal(state.last.dryRunId,uid(102))
   const [a,b]=state.dry.map(d=>d.previewMetadata.selection)
   assert.match(a.trialGroupId,/^[0-9a-f-]{36}$/)
   assert.match(a.trialId,/^[0-9a-f-]{36}$/)
   assert.match(b.trialId,/^[0-9a-f-]{36}$/)
   assert.equal(a.trialGroupId,b.trialGroupId)
   assert.notEqual(a.trialId,b.trialId)
   assert.equal(a.routeVersion,'7')
   assert.equal(b.routeVersion,'7')
 }
 console.log('PASS',label,'targets',state.count,'collisions',state.collisions,'trials',codes.join(',')||'-','stop',last?'before-activation':'waiting')
}
;(async()=>{
 seed({source:false})
 await attempt()
 check('2xDDQ + 172xZ01, absent EL source',0,[],false)
 seed({})
 await attempt()
 assert.equal(state.collisions,172)
 check('2xDDQ + 172xZ01 even with EL source',0,[],false)
 seed({strict:true,noZ01:true})
 await attempt()
 check('exclude templates, Z01 not enabled',0,[],false)
 seed({strict:true})
 await attempt()
 assert.equal(state.collisions,172)
 check('hypothesis: exclude templates, first pass',172,[],false)
 assert.deepEqual(state.prepared,['supplier'])
 state.collisions=0
 await attempt()
 check('second pass on a prepared Z01 peer',1,['Z01','Z13'],true)
 for(const [k,v] of Object.entries({swapped:true,sameOtherGroup:true,sameOtherTry:true,version:true,replay:true,changed:true,invalidSecond:true,invalid:true,wrong:true,role:true,reverse:true})){
   seed({strict:true,[k]:v})
   await attempt()
   state.collisions=0
   if(state.wrong)rows.ediel_route_profiles.at(-1).message_code='Z18'
   if(state.role)rows.ediel_route_profiles.at(-1).metadata.sender_settings_id=uid(11)
   await attempt(state.reverse)
   check(k,1,state.reverse?['Z13','Z01']:state.wrong||state.role||state.invalid?[]:(state.changed||state.sameOtherTry||state.sameOtherGroup||state.version)?['Z01']:['Z01','Z13'],!!state.reverse)
 }

 for(const variant of ['single','sameRoleTwoFamilies','old','live']){
   seed({strict:true})
   await attempt()
   await attempt()
   state.last=null
   state.dry=[]
   if(variant==='old')state.old=true
   if(variant==='live'){
     state.live=true
     rows.ediel_production_state=[{company_id:company,state:'live',first_live_send_approved_at:'2026-01-02T00:00:00Z'}]
   }
   if(variant==='sameRoleTwoFamilies'){
     state.only=[keys[0],'supplier|UTILTS'];state.utilts=true;state.active=[0];state.pending=[0]
   }
   if(variant==='single'){state.only=[keys[0]];state.active=[0];state.pending=[0]}
   assert.equal(await attempt(),'sentinel')
   assert.equal(state.dry.length,1)
   assert.equal(state.dry[0].previewMetadata.selection.trialId,undefined)
   console.log('PASS',variant,'ordinary flow, no extra trial')
 }
 seed({strict:true})
 await attempt()
 state.collisions=0;state.utilts=true;state.only=['supplier|UTILTS',...keys]
 await attempt()
 check('both fresh PRODAT plus UTILTS',1,['Z01','Z13'],true)

 for(const only of [[keys[0]],[keys[1]],['supplier|UTILTS'],['supplier|PRODAT','supplier|UTILTS'],[]]){
   seed({strict:true})
   await attempt()
   state.collisions=0
   await attempt()
   state.last=null;state.dry=[];state.utilts=true;state.only=only;state.count=-1
   assert.equal(await attempt(),'waiting')
   assert.equal(state.count,-1)
   assert.equal(state.dry.length,0)
   assert.equal(state.last,null)
   console.log('PASS two ready profiles plus two fresh attested roles, incomplete choice blocked',only.join(',')||'-')
 }
})().catch(err=>{console.error(err);process.exitCode=1})
