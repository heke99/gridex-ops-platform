const {readFileSync,writeFileSync}=require('node:fs'),{load,mocks,hashes,rev}=require('./load.cjs')
const assert=require('node:assert/strict')
const pin=(p,digest)=>{
 const b=readFileSync(p)
 assert.equal(require('node:crypto').createHash('sha256').update(b).digest('hex'),digest)
 return b.toString()
}
const subset=pin('subset.txt','29fa090d944006ed09595b6be8e1e88bda8736f09688bf9a84005ab208bd8e6e')
const obstruction=pin('branch.txt','5000a98a55e9b07271bb3d0266bf3bc54e2183f6252f35232107130eda7299a0')
assert(subset.includes(obstruction))
assert(subset.includes("IF routes IS NULL THEN missing:=missing||'production_route_missing'"))
assert(subset.includes("IF codes IS NULL THEN missing:=missing||'message_code_missing'"))
const coupled=obstruction.match(/other\.actor_role IN \(([^)]+)\)/)[1].split(',').map(p=>p.slice(1,-1))
assert.deepEqual(coupled,['supplier','electricity_supplier','energy_service_company'])
const active=(id,role)=>({company_id:'C',id,is_active:true,actor_role:role,environment:'production',valid_from:null,valid_to:null})
const ddq=active('a','electricity_supplier'), dgi=active('b','energy_service_company')
const today='2026-12-31'
const current=r=>r.company_id==='C'&&r.environment==='production'&&r.is_active
 &&(r.valid_from===null||r.valid_from<=today)&&(r.valid_to===null||r.valid_to>=today)
const roleOf=r=>r.actor_role==='energy_service_company'?'esco':['supplier','electricity_supplier'].includes(r.actor_role)?'supplier':null
// Explicit comparison model for the pinned predicates. No SQL runtime or database.
function target(cards,role,ref=null){
 const own=cards.filter(r=>current(r)&&roleOf(r)===role)
 if(own.length!==1)return false // STRICT
 const [setting]=own
 if(!coupled.includes(setting.actor_role))return false
 if(ref!==null && !(role==='supplier'?['23-DDQ-E66-S','23-DDQ-E66-T','23-DDQ-S02-S']:['23-DGI-E66-T']).includes(ref))return false
 return ref!==null||!cards.some(r=>current(r)&&r.id!==setting.id&&coupled.includes(r.actor_role))
}
let cases=0
for(const [cards,ref,x,y] of [
 [[ddq],null,true,false],[[dgi],null,false,true],[[ddq,dgi],null,false,false],
 [[ddq,dgi],'',false,false],[[ddq,dgi],'23-DDQ-E66-T',true,false],[[ddq,dgi],'23-DGI-E66-T',false,true],
 [[ddq,dgi],'23-DDQ-PRODAT',false,false],
 [[ddq,{...dgi,company_id:'B'}],null,true,false],
 [[ddq,{...dgi,environment:'test'}],null,true,false],
 [[ddq,{...dgi,is_active:false}],null,true,false],
 [[ddq,{...dgi,valid_to:'2026-12-30'}],null,true,false],
 [[ddq,{...dgi,valid_from:'2027-01-01'}],null,true,false],
 [[ddq,{...dgi,valid_to:today}],null,false,false],
 [[ddq,{...dgi,valid_from:today}],null,false,false],
 [[ddq,active('x','supplier')],null,false,false]
]){
 assert.equal(target(cards,'supplier',ref),x);assert.equal(target(cards,'esco',ref),y);cases++
}
console.log('PASS',cases,'model rows incl overlapping, expired, inactive and cross-company. SQL not executed.')
const companyId='C',actorUserId='super',heldDigest=null,identity={approvalFormVersion:2,edielAddresses:['synthetic@example.invalid']}
const roles=['supplier','esco'], keys=roles.flatMap(role=>['PRODAT','UTILTS'].map(f=>role+'|'+f))
let opts,view,steps=[],forbidden=0,probes=0
function stop(){forbidden++;throw Error('test boundary')}
global.fetch=stop
const api={
 from(name){
  assert.equal(name,'ediel_production_state')
  return {select:()=>({eq:(key,v)=>{assert.equal(key,'company_id');assert.equal(v,companyId);return {maybeSingle:async()=>({data:{state:'prepared'}})}}})}
 },
 async rpc(name,p){
  assert.equal(p.p_actor_user_id,actorUserId);assert.equal(p.p_company_id,companyId)
  steps.push(name)
  if(name==='ediel_production_attestation_view_v1')return {data:view}
  if(name==='ediel_verified_grid_owner_routes_v1')return {data:{total:0,targets:[]}}
  if(name==='ediel_production_activation_options_v1')return {data:opts}
  return stop()
 }
}
mocks.set('lib/supabase/service',{supabaseService:api})
mocks.set('lib/ediel/capabilityFingerprint',{currentEdielCapabilityFingerprint:()=>'a'.repeat(64)})
mocks.set('lib/ediel/gridOwnerMailbox',{verifiedMeteringSmtp:m=>m==='synthetic@example.invalid'})
mocks.set('lib/ediel/productionRouteOpening',{openCompanyProductionRoutes:async()=>{steps.push('opening simulated, zero changes')}})
const stopBeforeDryRun=new Error('stop before dry run')
mocks.set('lib/ediel/productionReadiness',{getCompanyProductionReadiness:async()=>({blockingIssues:[],warnings:[{code:'production_utilts_route_missing'}]}),
 runProductionDryRun:async(c,u,choice)=>{assert.equal(c,companyId);assert.equal(u,actorUserId);assert.equal(choice.messageFamily,'PRODAT');probes++;throw stopBeforeDryRun}})
const approve=load('lib/ediel/productionAttestation')
function scenario(withCode){
 const capabilities=keys.map(key=>{
  const [actorRole,messageFamily]=key.split('|')
  const prodat=messageFamily==='PRODAT'
  const route=prodat||target([ddq,dgi],actorRole)
  const codes=prodat?[actorRole==='supplier'?'Z03':'Z13']:withCode?['E73']:[]
  const missing=[...(codes.length?[]:['message_code_missing']),...(route?[]:['production_route_missing'])]
  return {actorRole,messageFamily,codes,ready:missing.length===0,missing,actorTestApproved:true,routes:route?[{id:'route-'+actorRole}]:[]}
 })
 opts={companyId,heldDigest,heldMessages:0,ownChanges:[],capabilities}
 view={companyId,items:capabilities.map(c=>({...c,identity})),attestations:capabilities.map(c=>({...c,identity,endedAt:null,settledAt:null}))}
}
async function run(){
 for(const withCode of [true,false]){
  scenario(withCode)
  for(const selection of [keys,keys.filter(k=>k.startsWith('supplier')),keys.filter(k=>k.startsWith('esco')),keys.filter(k=>k.includes('UTILTS')).reverse()]){
   const r=await approve.finishProductionApproval({companyId,actorUserId,heldDigest,selection})
   assert.equal(r.status,'waiting')
   assert.equal(r.gaps.length,selection.filter(k=>k.endsWith('UTILTS')).length*(withCode?1:2))
   assert(r.gaps.every(g=>g.text.includes('UTILTS')))
   assert.equal(forbidden,0)
   if(selection===keys)console.log('PASS',withCode?'E73 only':'no code',r.status,r.gaps.map(g=>g.text))
  }
 }
 assert.equal(probes,0)
 scenario(true)
 await assert.rejects(approve.finishProductionApproval({companyId,actorUserId,heldDigest,selection:keys.filter(k=>k.endsWith('PRODAT'))}),e=>e===stopBeforeDryRun)
 assert.equal(probes,1)
 assert.equal(steps.filter(s=>s==='ediel_verified_grid_owner_routes_v1').length,9)
 assert.equal(forbidden,0)
 console.log('PASS eight selections with missing UTILTS outbound held before any dry run. PRODAT-only control reached stop marker, no action.')
 console.log('Source',rev, [...hashes.keys()])
 writeFileSync('sources.sha256',[...hashes].sort().map(([file,h])=>h+'  '+file).join('\n')+'\n',{mode:0o600})
}
run().catch(e=>{console.error(e);process.exitCode=1})
