const original=variant==='base.ts'
console.log('Target',variant,hex('sha256',require('node:fs').readFileSync(variant)))
function substitute(name,exports){cache.set('lib/ediel/'+name+'.ts',{exports})}
const {projectCanonicalAckMode}=load('@/lib/ediel/ack/routeAckModeProjection')
const baseRpc=store.rpc
const fingerprint='f'.repeat(64),actor=uid(78),mailbox='trial@example.invalid'
const smtp={host:'smtp.example.invalid',from:mailbox,port:465}
const certificate=uid(81),fp='b'.repeat(64)
let target,planned,saveResult,writes,last,apiFail,options
const z03=cases[0]
cases[0]={...z03,code:'Z01',scope:'customer_masterdata'}
function setup(sub){
 cases.splice(2)
 fixture(sub)
 cases.push(z03)
 for(let i=0;i<2;i++){
  const mode=i?'contrl_and_aperak':'contrl_only'
  Object.assign(rows.ediel_route_runtime_v[i],{ack_mode:mode})
  Object.assign(rows.ediel_route_profiles[i],{message_code:i?null:'Z01',ack_policy:mode,ack_mode:mode,route_version:7})
 }
 target={company,registry:uid(90),source:'c'.repeat(64),actor:uid(91),owner:owner.id,family:'PRODAT',
   role:'supplier',setting:uid(10),sender:'88881',unb:'88881',senderSubaddress:null,senderProof:{},attestation:null,approver:actor,live:true,stateVersion:4,
   receiver:owner.ediel_id,subaddress:sub,address:addr,application:null,mailbox,materialized:false,code:'Z03',
   codes:['Z01','Z03'],version:null,prepared:null,receiverScopes:{[certificate]:'d'.repeat(64)},
   siblingZ01:{profile:uid(30),channel:uid(20),mapping:uid(40),version:7},
   siblingDGI:{profile:uid(31),channel:uid(21),mapping:uid(41),version:7}}
 planned={ready:true,blockers:[],updates:{receiver_certificate_id:certificate,security_policy_status:'approved'},evidence:{certificate:{fingerprintSha256:fp}}}
 saveResult={companyId:company,routeProfileId:uid(32),status:'opened'}
 writes=0;last=null;options={companyId:company};apiFail=false
}
store.rpc=async(name,input)=>{
 if(name==='ediel_verified_grid_owner_routes_v1'){
  assert.equal(input.p_company_id,company)
  assert.equal(input.p_capability_fingerprint,fingerprint)
  return {data:{total:1,targets:[structuredClone(target)]}}
 }
 if(name==='ediel_open_verified_grid_owner_route_v1'){
  writes++
  assert.equal(input.p_company_id,company)
  assert.equal(input.p_capability_fingerprint,fingerprint)
  assert.deepEqual(input.p_candidate,target)
  assert.equal(input.p_certificate_id,certificate)
  assert.equal(input.p_certificate_fingerprint,fp)
  assert.deepEqual(input.p_projection.smtp,smtp)
  last=input.p_projection
  return apiFail?{error:new Error('unavailable')}:{data:saveResult}
 }
 return baseRpc(name,input)
}
substitute('capabilityFingerprint',{currentEdielCapabilityFingerprint:()=>fingerprint})
substitute('mailReadiness',{assertEdielSmtpReadiness:()=>({...smtp,harmlessExtra:'not part of RPC contract'})})
substitute('routeProfileProductionReadiness',{checkPlannedProductionRoute:async p=>{
 assert.equal(p.company_id,company)
 assert.equal(p.environment,'production')
 assert.equal(p.message_family,'PRODAT')
 assert.equal(p.message_code,target.code)
 assert.equal(p.receiver_subaddress,target.subaddress)
 assert.equal(p.receiver_ediel_id,owner.ediel_id)
 assert.equal(p.receiver_email,addr)
 assert.equal(p.smtp_to,addr)
 assert.equal(p.application_reference,target.role==='supplier'?'23-DDQ-PRODAT':'23-DGI-PRODAT')
 assert(p.tls_required&&p.certificate_required&&!p.allow_unencrypted_production)
 assert.equal(p.transport_security_mode,'required_encrypted')
 assert.equal(p.encryption_mode,'smime')
 return planned
}})
const {syncVerifiedGridOwnerRoutes:sync}=load('@/lib/ediel/verifiedGridOwnerRoutes')
const exactZ03={application:'23-DDQ-PRODAT',scope:'supplier_switch',ack:'contrl_and_aperak',messageCode:'Z03',smtp}
const request=c=>({companyId:company,gridOwner:owner,requestType:routeScopeForProcess({messageFamily:'PRODAT',messageCode:c.code}),applicationReference:resolveApplicationReference({messageFamily:'PRODAT',businessCode:c.code}),environment:'production'})
const route=async c=>resolveCanonicalRouteContext(request(c))
function addSeparate(){
 const channel=uid(22),profile=uid(32)
 rows.communication_routes.push({...rows.communication_routes[0],id:channel,route_scope:last.scope,route_name:'synthetic supplier switch'})
 rows.ediel_route_runtime_v.push({...rows.ediel_route_runtime_v[0],communication_route_id:channel,route_profile_id:profile,application_reference:last.application,message_code:last.messageCode,ack_mode:last.ack})
 rows.ediel_route_profiles.push({...rows.ediel_route_profiles[0],id:profile,communication_route_id:channel,message_code:last.messageCode,ack_mode:last.ack,ack_policy:last.ack,route_version:1})
 dispatch[channel]={...dispatch[uid(20)],communicationRouteId:channel,routeProfileId:profile}
}
async function prove(sub){
 setup(sub)
 const siblings=structuredClone(rows)
 await assert.rejects(route(cases[2]),/Ingen aktiv communication_route/)
 const res=await sync(options)
 assert.equal(writes,1)
 assert.equal(res.opened,1)
 assert.deepEqual(last,exactZ03)
 assert.deepEqual(rows,siblings)
 addSeparate()
 const used=new Set()
 for(const [i,c] of cases.entries()){
  const x=await route(c)
  assert.equal(x.route.id,uid(20+i))
  assert.equal(x.route.route_scope,c.scope)
  assert.equal(x.routeRuntime.route_profile_id,uid(30+i))
  assert.equal(x.actor.actor.id,uid(i===1?11:10))
  assert.equal(x.receiverEdielId,owner.ediel_id)
  assert.equal(x.receiverSubAddress,sub)
  assert.equal(x.receiverEmail,addr)
  assert.equal(x.applicationReference,c.reference)
  assert.equal(x.ackMode,projectCanonicalAckMode({messageFamily:'PRODAT',messageCode:c.code}))
  await assertFreshBusinessRegistryRouteSource(x,'PRODAT')
  used.add(x.route.id)
 }
 assert.equal(used.size,3)
 for(const key of ['ediel_route_profiles','ediel_route_runtime_v','communication_routes'])
  assert.deepEqual(rows[key].slice(0,siblings[key].length),siblings[key])
 rows.communication_routes.push({...rows.communication_routes.at(-1),id:uid(707)})
 await assert.rejects(route(z03),/communication_route_ambiguous/)
 console.log('PASS',sub??'null','no Z03 before separate route, three distinct scopes, actors, DDQ/DGI, ACK and source; ambiguous switch refused')
}
async function held(name,mutate,calls=0){
 setup('SCH')
 mutate()
 const res=await sync(options)
 assert.equal(res.held,1,name+' held')
 assert.equal(res.failed,0,name+' failed')
 assert.equal(res.opened+res.prepared,0,name+' opened')
 assert.equal(writes,calls,name+' attempted')
}
return (async()=>{
 await prove('SCH');await prove(null)
 for(const [code,role,scope,ack] of [['Z01','supplier','customer_masterdata','contrl_only'],['Z13','esco','metering_access','contrl_and_aperak']]){
  setup(null)
  delete target.siblingZ01;delete target.siblingDGI
  Object.assign(target,{role,code,codes:[code],setting:uid(role==='supplier'?10:11)})
  assert.equal((await sync(options)).opened,1)
  assert.equal(last.scope,scope);assert.equal(last.ack,ack);assert.equal(last.messageCode,code)
 }
 console.log('PASS existing non-sibling Z01 and Z13 unchanged')
 if(original){
  setup('SCH');delete target.siblingDGI
  assert.equal((await sync(options)).opened,1);assert.equal(writes,1)
  console.log('BASE forwards incomplete sibling evidence to mock RPC; SQL authority not evaluated')
  return
 }
 const bad=[
  ['other company',()=>target.company=uid(400)],['other actor',()=>target.setting=uid(11)],
  ['other role',()=>target.role='esco'],['other family',()=>target.family='UTILTS'],
  ['pre-live',()=>{target.live=false;options.actorUserId=actor}],['explicit live activation',()=>options.actorUserId=actor],
  ['missing version',()=>delete target.stateVersion],['invalid version',()=>target.stateVersion=-1],
  ['Z01 substitution',()=>target.code='Z01'],['implicit',()=>target.code=null],
  ['Z01 unavailable',()=>target.codes=['Z03']],['Z03 unavailable',()=>target.codes=['Z01']],['fixed source',()=>target.application='23-DDQ-PRODAT'],
  ['legacy materialization',()=>target.materialized=true],['existing route',()=>target.prepared=uid(30)],
  ['previous version',()=>target.version=1],['missing materialized',()=>delete target.materialized],
  ['missing Z01',()=>delete target.siblingZ01],['missing DGI',()=>delete target.siblingDGI],
  ['unknown field',()=>target.siblingZ01.extra=true],['id absent',()=>delete target.siblingDGI.profile],
  ['same channel',()=>target.siblingDGI.channel=uid(20)],['same mapping',()=>target.siblingDGI.mapping=uid(40)],
  ['alias',()=>target.siblingZ01.profile=uid(21)],['invalid id',()=>target.siblingZ01.channel=''],
  ['zero revision',()=>target.siblingZ01.version=0],['revision text',()=>target.siblingDGI.version='7'],
  ['wrong receiver',()=>target.receiver='88883'],['subaddress',()=>target.subaddress=null],
  ['address',()=>target.address='wrong@example.invalid'],['wrong SHA',()=>target.source='a'.repeat(64)],
  ['certificate missing',()=>delete planned.updates.receiver_certificate_id],['not approved',()=>planned.updates.security_policy_status='not_approved'],
  ['no scope',()=>target.receiverScopes=null],['wrong id scope',()=>target.receiverScopes={[uid(800)]:'c'.repeat(64)}],
  ['bad scope',()=>target.receiverScopes[certificate]='f'.repeat(63)],['invalid scope type',()=>target.receiverScopes[certificate]=[]],
  ['inconsistent readiness',()=>planned.blockers=[{code:'production_send_locked'}]],
  ['send lock',()=>{planned.ready=false;planned.blockers=[{code:'production_send_locked'}]}],
  ['stale sibling',()=>saveResult.status='held',1],['other company receipt',()=>saveResult.companyId=uid(99),1],
  ['no profile receipt',()=>delete saveResult.routeProfileId,1],['same profile receipt',()=>saveResult.routeProfileId=uid(31),1],
  ['malformed receipt',()=>saveResult.routeProfileId='not-an-id',1],
 ]
 for(const t of bad)await held(...t)
 console.log('PASS',bad.length,'refusals including source, siblings, role, send lock, receipt')
})()
