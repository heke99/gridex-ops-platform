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
       assert.equal(r.receiver_ediel_id,owner.ediel_id)
       assert.equal(c.target_email,addr)
     }
     if(r.application_reference.startsWith('23-DDQ-')&&actorRole==='esco'||r.application_reference.startsWith('23-DGI-')&&actorRole==='supplier')continue
     routes.push({id:r.id,receiverEdielId:r.receiver_ediel_id,preparedForApproval:!!r.metadata.preparedForApproval})
   }
   const missing=state.gap?['mailbox_missing']:[]
   if(!routes.length)missing.push('production_route_missing')
   return {actorRole,messageFamily:'PRODAT',actorTestApproved:true,ready:missing.length===0,missing,codes:i?['Z13','Z18']:['Z03'],routes}
 })
 return {companyId:company,capabilities,heldDigest:null,heldMessages:0,ownChanges:[]}
}
store.rpc=async(name,input)=>{
 if(name==='ediel_registry_route_source_v1')return baseRpc(name,input)
 assert.equal(input.p_company_id,company)
 assert.equal(input.p_actor_user_id,actor)
 const ok=data=>({data,error:null})
 if(name==='ediel_production_attestation_view_v1')return ok({companyId:company,items:[],attestations:state.active.map(i=>({actorRole:roles[i],messageFamily:'PRODAT',identity:{approvalFormVersion:2}}))})
 assert.equal(input.p_capability_fingerprint,fingerprint)
 if(name==='ediel_production_activation_options_v1')return ok(simulateSQL())
 if(name==='ediel_verified_grid_owner_routes_v1'){
   // schema.sql:36238-36248, live=false, p_check_profile=null, valid v2 input.
   const targets=simulateSQL().capabilities.filter(a=>JSON.stringify(a.missing)==='["production_route_missing"]').map(a=>({
      company,registry:uid(90),source:'c'.repeat(64),actor:uid(91),family:'PRODAT',role:a.actorRole,setting:uid(10+roles.indexOf(a.actorRole)),sender:'21660',
      receiver:owner.ediel_id,subaddress:'SCH',unb:'21660:ZZ:',address:addr,application:null,code:null,codes:a.codes,prepared:null,live:false,approver:actor
   }))
   state.count=targets.length
   return ok({targets,total:targets.length})
 }
 assert.equal(name,'ediel_open_verified_grid_owner_route_v1')
 const {p_candidate:c,p_projection:p}=input
 assert.equal(c.live,false)
 const i=roles.indexOf(c.role)
 assert.equal(p.application,cases[i].reference)
 assert.equal(p.scope,cases[i].scope)
 assert.equal(input.p_certificate_id,uid(81))
 assert.equal(c.setting,uid(10+i))
 rows.communication_routes.push({...scope,id:uid(20+i),is_active:true,environment_type:'production',grid_owner_id:owner.id,target_email:addr})
 rows.ediel_route_profiles.push({...scope,id:uid(30+i),communication_route_id:uid(20+i),actor_setting_id:c.setting,metadata:{preparedForApproval:true,sender_settings_id:c.setting},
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
 assert.equal(p.receiver_ediel_id,owner.ediel_id)
 assert.equal(p.receiver_subaddress,'SCH')
 const held=state.invalid&&p.application_reference==='23-DGI-PRODAT'
 const blockers=[{code:'production_send_locked'}]
 if(held) blockers.push({code:'receiver_certificate_missing'})
 return {ready:false,blockers,updates:held?{}:{receiver_certificate_id:uid(81),security_policy_status:'approved'},evidence:{certificate:{fingerprintSha256:'c'.repeat(64)}}}
}})
substitute('productionRouteOpening',{openCompanyProductionRoutes:async({managedFamilies})=>assert(managedFamilies.includes('PRODAT'))})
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
substitute('productionReadiness',{getCompanyProductionReadiness:parts.getCompanyProductionReadiness,runProductionDryRun:async(...args)=>{
 const out=await parts.runProductionDryRun(...args)
 assert.equal(out.previewMetadata.wouldSend,false)
 state.preview=out.previewMetadata
 // Hard stop BEFORE any approval. Store also rejects every unexpected RPC.
 return {blockingIssues:[{code:'private_test_stop',area:"test",message:'private_test_stop'}]}
}})
const {finishProductionApproval}=load('@/lib/ediel/productionAttestation')
async function check(title,over,prepared,dryId,expectedCount){
 fixture('SCH')
 state={active:[0,1],template:true,strict:false,prepared:[],passed:new Set(),blocked:new Set(),...over}
 rows.ediel_route_profiles=[];rows.communication_routes=[];rows.ediel_production_state=[]
 rows.ediel_actor_settings=rows.ediel_actor_settings.filter((_,i)=>state.active.includes(i))
 for(const a of rows.ediel_actor_settings)Object.assign(a,{production_send_lock_enabled:true,first_production_send_approved:false})
 if(state.template){
  rows.ediel_route_profiles.push({...scope,id:wizardId,communication_route_id:uid(44),actor_setting_id:uid(10+state.active[0]),sender_ediel_id:'21660',
   metadata:{source:'platform_go_live_route_wizard'},receiver_source:'selected_metering_point_grid_owner',dynamic_receiver_strategy:'resolve_from_selected_metering_point_grid_owner',receiver_ediel_id:null,application_reference:'23-DDQ-PRODAT',
   is_enabled:true,is_active:true,is_test_route:null,message_family:'PRODAT',production_mode:'shadow',encryption_mode:'smime'})
  rows.communication_routes.push({company_id:company,id:uid(44),is_active:true,route_scope:'supplier_switch',environment_type:null,grid_owner_id:null,target_email:null})
 }
 const first=rows.ediel_route_profiles[0]
 rows.ediel_route_profiles.push({...first,id:uid(46),communication_route_id:uid(47)})
 rows.communication_routes.push({...rows.communication_routes[0],id:uid(47)})
 assert.equal(simulateSQL().capabilities[0].routes.length,2)
 const before=simulateSQL().capabilities[1]
 assert.deepEqual(before.routes,[])
 assert.deepEqual(before.missing,state.gap?['mailbox_missing','production_route_missing']:['production_route_missing'])
 if(state.priorDDQ){
   rows.communication_routes.push({...scope,id:uid(20),is_active:true,environment_type:'production',grid_owner_id:owner.id,target_email:addr})
   rows.ediel_route_profiles.unshift({...scope,id:uid(30),communication_route_id:uid(20),actor_setting_id:uid(10),metadata:{preparedForApproval:true,sender_settings_id:uid(10)},
      sender_ediel_id:'21660',attestedRole:'supplier',application_reference:cases[0].reference,receiver_ediel_id:owner.ediel_id,receiver_source:'fixed_counterparty',encryption_mode:'smime',
      production_mode:'shadow',is_active:true,is_enabled:true,message_family:'PRODAT'})
 }
 const selection=(state.reverse?[1,0]:state.active).map(i=>keys[i])
 const r=await finishProductionApproval({companyId:company,actorUserId:actor,selection,heldDigest:null})
 const after=simulateSQL().capabilities[1]
 assert.deepEqual(after.routes.map(r=>r.id),prepared.length?[uid(31)]:[])
 const summary=await parts.getCompanyProductionReadiness(company,{checkedBy:actor})
 assert.equal(summary.summary.actor,uid(10))
 assert.equal(summary.summary.activeProductionProdatRouteProfileId,wizardId)
 if(after.ready) {
   const dgi={actorRole:'esco',messageCode:'Z13',messageFamily:'PRODAT'}
   assert(activation.selectionProblem(simulateSQL(),{...dgi,routeProfileId:wizardId}))
   assert.equal(activation.selectionProblem(simulateSQL(),{...dgi,routeProfileId:uid(31)}),null)
 }
 assert.equal(r.status,'waiting')
 assert.equal(state.count,expectedCount)
 assert.deepEqual(state.prepared,prepared)
 assert(rows.ediel_actor_settings.every(a=>a.production_send_lock_enabled&&!a.first_production_send_approved))
 assert.equal(state.preview?.selection.routeProfileId,dryId)
 if(dryId){
   assert.deepEqual([...state.blocked],[])
   assert.equal(state.preview.wouldBeBlocked,false)
   assert.equal(state.preview.selection.actorRole,selection[0].split('|')[0])
   assert.equal(state.preview.approvedCapabilities.length,state.active.length)
   assert.equal(r.gaps[0].text,'private_test_stop')
   if(state.template){
      assert.equal(state.preview.productionProdatRouteProfileId,wizardId)
      assert(state.passed.has('production_recipient_certificate_resolved_at_send'))
      assert(state.passed.has('subaddress_known'))
      assert(state.passed.has('production_route_dynamic_receiver_valid'))
   }
 }else assert(!state.preview&&r.gaps.length>0&&r.gaps[0].text!=='private_test_stop')
 console.log('PASS',title,'targets',state.count,'prepared',state.prepared.join(',')||'-','preview',state.preview?.selection.messageCode??'-',
  'selected',dryId===wizardId?'template':dryId?'bound':'-','aggregate',state.preview?state.preview.productionProdatRouteProfileId===wizardId?'template':'bound':'-',
  'included',state.preview?.approvedCapabilities.length??0)
}

;(async()=>{
 await check('2x DDQ, supplier selected',{},['esco'],wizardId,1)
 await check('2x DDQ, ESCO selected',{reverse:true},['esco'],uid(31),1)
 await check('2x DDQ, ESCO invalid certificate',{reverse:true,invalid:true},[],undefined,1)
 await check('2x DDQ, separate prerequisite missing',{gap:true},[],undefined,0)
})().catch(err=>{console.error(err);process.exitCode=1})
