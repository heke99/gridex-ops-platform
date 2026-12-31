const {mocks,load,hashes,rev}=require('./load.cjs')
const assert=require('node:assert/strict'), ts=require('typescript'), fs=require('node:fs'), cp=require('node:child_process'),crypto=require('node:crypto')
const get=name=>{
 const src=cp.execFileSync('git',['--no-lazy-fetch','-C','../save1048','show',rev+':'+name],{encoding:'utf8',maxBuffer:3e6})
 hashes.set(name,crypto.createHash('sha256').update(src).digest('hex'))
 return src
}
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const companyId=id(1),actorUserId=id(2),ownerId=id(3),companyB=id(4),address='office@example.invalid'
const identity={approvalFormVersion:2,legalEdielId:'88881',unbEdielIds:['88881'],edielAddresses:[address]}
const keys=['supplier|PRODAT','supplier|UTILTS','esco|PRODAT','esco|UTILTS']
const raw=get('lib/ediel/productionReadiness.part-2.ts').split('\n').slice(704,732).join('\n')
assert.match(raw,/warn\(\s+"route",\s+"production_utilts_route_missing"/)
const routeReadiness=new Function('productionProdatRoute','productionUtiltsRoute','pass','block','warn',raw)
function readiness(prodat,utilts){
 const blockingIssues=[], warnings=[], actual=arr=>(_,code,header,message)=>arr.push({code,message})
 routeReadiness(prodat,utilts,()=>{},actual(blockingIssues),actual(warnings))
 return {blockingIssues,warnings}
}
const guardStop=new Error('end before dry run')
let calls,routeRows,expectOptions,expectView,probe,blocks,pending,smtp,heldReply,denied,visits
function refuse(){denied++;throw new Error('test boundary')}
global.fetch=refuse
const base={company_id:companyId,environment:'production',is_active:true,receiver_ediel_id:'88882',route_version:7,tls_required:true,certificate_required:false,encryption_mode:'none',transport_security_mode:'unencrypted'}
const ack={...base,id:id(15),communication_route_id:id(16),message_family:'EDIEL_ACK',receiver_subaddress:null,metadata:{replyFamily:'UTILTS'},is_enabled:false,production_mode:'disabled'}
const old={...base,id:id(91),message_code:'E73',communication_route_id:id(92),message_family:'UTILTS',metadata:{quarantineReason:'legacy_utilts_route_contains_prodat_application_reference'},is_enabled:false,production_mode:'disabled',is_production_ready:false}
const channel={id:id(92),company_id:companyId,grid_owner_id:ownerId,target_email:'network@example.invalid',route_group:'grid_owner',market_party_role:'grid_owner'}
const query=table=>{
 if(!['ediel_route_profiles','communication_routes','ediel_production_state'].includes(table))return refuse()
 let data=table==='ediel_route_profiles'?routeRows.slice():table==='communication_routes'?[channel]:[{company_id:companyId,state:'prepared'}]
 const filter=(f)=>{data=data.filter(f);return q}
 const q={order:()=>q,limit:()=>q,select:()=>q,
  eq(k,v){if(k==='company_id')assert.equal(v,companyId);return filter(r=>k.startsWith('metadata->>')?r.metadata[k.slice(11)]===v:r[k]===v)},
  neq:(k,v)=>filter(r=>r[k]!==v),
  or(expr){
   if(expr==='is_active.is.null,is_active.eq.true')return filter(r=>r.is_active!==false)
   if(expr==='is_enabled.is.null,is_enabled.eq.true')return filter(r=>r.is_enabled!==false)
   if(expr==='production_mode.eq.disabled,is_production_ready.eq.false')return filter(r=>r.production_mode==='disabled'||r.is_production_ready===false)
   throw Error(expr)
  },in:(k,items)=>filter(r=>items.includes(r[k])),
  async maybeSingle(){assert(data.length<=1);return {data:data[0]??null,error:null}},
  then(ok){ok({data,error:null})}
 }
 return q
}
const api={
 from:query,
 async rpc(name,input){
  assert.equal(input.p_company_id,companyId)
  assert.equal(input.p_actor_user_id,actorUserId)
  calls.push(name)
  if(name==='ediel_production_attestation_view_v1')return {data:expectView}
  if(name==='ediel_verified_grid_owner_routes_v1')return {data:{total:0,targets:[]}}
  if(name==='ediel_production_activation_options_v1')return {data:expectOptions}
  if(name==='ediel_prepare_reply_routes_v1')return {data:{prepared:0,remaining:0}}
  if(name==='ediel_release_reply_route_v1'){
   assert.equal(input.p_route_profile_id,ack.id)
   return {data:heldReply?{status:'held',blockers:['mailbox_unresolved']}:{status:'opened'}}
  }
  if(name==='ediel_open_test_system_reply_routes_v1')return {data:{opened:[],problems:[]}}
  if(name==='ediel_release_utilts_route_v1'){
   assert.equal(input.p_route_profile_id,old.id)
   assert.equal(input.p_certificate_id,null)
   return {data:{status:'held',blockers:['registry_route_not_verified']}}
  }
  return refuse()
 }
}
mocks.set('lib/supabase/service',{supabaseService:api})
mocks.set('lib/supabase/tenantDb',{tenantDb:c=>{assert.equal(c,companyId);return{unscoped:()=>api}}})
mocks.set('lib/ediel/mailReadiness',{assertEdielSmtpReadiness:()=>({from:address,host:'smtp.example.invalid',port:465})})
mocks.set('lib/ediel/capabilityFingerprint',{currentEdielCapabilityFingerprint:()=>'a'.repeat(64)})
mocks.set('lib/ediel/gridOwnerMailbox',{verifiedMeteringSmtp:m=>smtp&&m===address})
mocks.set('lib/ediel/routeProfileProductionReadiness',{findRecipientCertificate:refuse,approveRouteProfileForProduction:async arg=>{visits.push(arg.routeProfileId);return{ready:false,blockers:[{message:'test boundary'}]}}})
mocks.set('lib/ediel/productionReadiness',{getCompanyProductionReadiness:async()=>({...readiness(true,false),blockingIssues:blocks}),
 runProductionDryRun:async(c,u,choice)=>{assert.equal(c,companyId);assert.equal(u,actorUserId);probe.push(choice);throw guardStop}})
const approve=load('lib/ediel/productionAttestation')
const routes=load('lib/ediel/replyRoutes')
const open=load('lib/ediel/productionRouteOpening')
const activate=load('lib/ediel/productionActivation')
const blockedReply='ediel_release_reply_route_v1', attempted='ediel_release_utilts_route_v1'
function scenario({hasCode=false,hasRoute=false,held=false,eligible=keys}={}){
 smtp=true;calls=[];probe=[];blocks=[];heldReply=false;denied=0;visits=[];routeRows=[ack]
 const capabilities=keys.map((key,i)=>{
  const [actorRole,messageFamily]=key.split('|'),p=messageFamily==='PRODAT'
  const codes=p?[i===0?'Z01':'Z13']:hasCode?['E73']:[]
  const paths=p||hasRoute?[{id:id(60+i)}]:[]
  const missing=[...(eligible.includes(key)?[]:['actor_test_not_approved']),...(codes.length?[]:['message_code_missing']),...(paths.length?[]:['production_route_missing'])]
  return {actorRole,messageFamily,codes,routes:paths,ready:missing.length===0,missing,actorTestApproved:eligible.includes(key)}
 })
 expectOptions={companyId,capabilities,ownChanges:[],heldDigest:held?'a'.repeat(64):null,heldMessages:held?1:0,mayActivate:true}
 expectView={companyId,items:capabilities.map(c=>({...c,identity})),attestations:capabilities.filter(c=>c.actorTestApproved).map(c=>({...c,identity,endedAt:null,settledAt:null}))}
}
function compile(name,deps){
 const src=get(name),exports={}
 const tr=ts.transpileModule(src,{fileName:name,reportDiagnostics:true,compilerOptions:{esModuleInterop:true,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,jsxFactory:'jsx'}})
 assert.deepEqual(tr.diagnostics,[])
 new Function('require','exports','jsx',tr.outputText)(k=>{assert(Object.hasOwn(deps,k),k);return deps[k]},exports,(tag,props,...children)=>({tag,props:props??{},children}))
 return exports
}
const redirect=new Error('form result')
let account=true
const actions=compile('app/admin/platform/go-live/approval-actions.ts',{
 'next/cache':{revalidatePath:()=>{}},'next/navigation':{redirect:()=>{throw redirect}},
 '@/lib/admin/guards':{requirePlatformAdminActionAccess:async()=>{if(!account)throw Error('auth refused');return {userId:actorUserId}}},
 '@/lib/ediel/productionReadiness':mocks.get('lib/ediel/productionReadiness'),
 '@/lib/ediel/productionActivation':activate,
 '@/lib/ediel/productionAttestation':{attestProduction:async i=>{pending=i;return {status:'waiting',gaps:[{text:'fixture'}]}}}
})
const panel=compile('components/admin/go-live/ProductionAttestationPanel.tsx',{
 'next/link':'link','./ProductionApprovalButton':'button','@/app/admin/platform/go-live/approval-actions':actions,
 '@/lib/ediel/productionActivation':activate,'@/lib/ui/format':{}
})
const form=()=>{
 const view={...expectView,mayAttest:true,digest:'c'.repeat(64),attestations:[],platform:[]}
 const node=panel.ProductionAttestationPanel({companyId,view,options:expectOptions,gaps:null,live:false})
 const fields=new FormData()
 function push(n){
  if(Array.isArray(n)){n.forEach(push);return}
  if(!n?.props)return
  const p=n.props
  if(n.tag==='form')assert.equal(p.action,actions.attestCompanyProductionAction)
  if(n.tag==='input'){
   if(p.name==='attest')assert(p.required&&!p.defaultChecked)
   if(p.type==='checkbox'&&!p.defaultChecked)return
   fields.append(p.name,String(p.value??p.defaultValue??''))
  }
  n.children.forEach(push)
 }
 push(node)
 return fields
}
const finish=selection=>approve.finishProductionApproval({companyId,actorUserId,selection,heldDigest:null})
const stop=e=>e===guardStop
async function prove(){
 scenario()
 const fd=form()
 assert.deepEqual(fd.getAll('selection'),keys)
 assert.equal(fd.get('attest'),null);assert.equal(fd.get('company_id'),companyId);assert.equal(fd.get('digest'),'v2:'+expectView.items.map(()=>'c'.repeat(16)).join(''))
 await assert.rejects(actions.attestCompanyProductionAction(fd),e=>e===redirect)
 assert.equal(pending,undefined)
 fd.set('attest','yes')
 account=false;await assert.rejects(actions.attestCompanyProductionAction(fd),/auth refused/);account=true
 assert.equal(pending,undefined)
 await assert.rejects(actions.attestCompanyProductionAction(fd),e=>e===redirect)
 assert.deepEqual(pending.selection,keys);assert.equal(pending.shownDigest,fd.get('digest'));assert.equal(pending.heldDigest,null)
 console.log('PASS actual panel and action before intercepted attestation',pending.selection.join(','),'unchecked attest and missing access blocked')
 assert.deepEqual(readiness(true,false).warnings.map(r=>r.code),['production_utilts_route_missing'])
 assert.deepEqual(readiness(false,false).blockingIssues.map(r=>r.code),['production_prodat_route_missing'])
 console.log('PASS original lines 705–732 PRODAT absence blocks; outgoing UTILTS absence warns')
 for(const withCode of [false,true]){
   scenario({hasCode:withCode})
   const r=await finish(pending.selection)
   assert.equal(r.status,'waiting');assert.equal(r.gaps.length,withCode?2:4)
   assert(r.gaps.every(g=>g.text.includes('UTILTS')))
   assert(calls.includes(blockedReply));assert(!probe.length);assert.equal(denied,0)
   console.log('PASS both PRODAT ready, simulated successful reply-route result, no E73 route. Code',withCode,'-> waiting',r.gaps.length,'gaps, no dry run')
 }
 const prodat=keys.filter(k=>k.endsWith('PRODAT'))
 scenario({eligible:prodat})
 routeRows.push(old)
 heldReply=true
 await assert.rejects(finish(prodat),stop)
 assert(calls.includes(attempted)&&calls.includes(blockedReply))
 assert.equal(probe[0].messageCode,'Z01');assert.equal(probe.length,1);assert.equal(denied,0)
 console.log('PASS PRODAT-only reached first dry-run boundary despite held simulated reply route. Quarantined UTILTS release was also attempted and denied')
 scenario({held:true});await assert.doesNotReject(async()=>assert.match((await finish(prodat)).gaps[0].text,/Spärren/))
 assert.equal(probe.length,0);assert.equal(denied,0)
 scenario();smtp=false
 assert.match((await finish(prodat)).gaps[0].text,/SMTP/);assert.equal(probe.length,0);assert(!calls.includes(blockedReply))
 scenario();blocks=[{code:'required_tests_missing',message:'test evidence absent'}]
 assert.match((await finish(prodat)).gaps[0].text,/test evidence absent/);assert.equal(probe.length,0)
 console.log('PASS withheld message confirmation, SMTP missing with pending UTILTS, test evidence absent held before dry run')
 scenario({hasCode:true,hasRoute:true})
 await assert.rejects(finish([...keys].reverse()),stop)
 assert.equal(probe[0].messageCode,'E73')
 assert.deepEqual(activate.readyCapabilities(expectOptions).map(c=>c.messageFamily),['PRODAT','UTILTS','PRODAT','UTILTS'])
 console.log('PASS simulated eligible E73 first in selection chosen as dry-run when role order reversed')
 scenario()
 const scopedAck={...ack,is_enabled:true}, other={...scopedAck,company_id:companyB,communication_route_id:id(37)}
 routeRows=[scopedAck,other]
 for(const reference of ['23-DDQ-E66-S','23-DDQ-E66-T','23-DDQ-S02-S','23-DDQ-S03-S','23-DDQ-E31-S','23-DGI-E66-T']){
  const input={companyId,receiverEdielId:'88882',receiverSubAddress:null,applicationReference:reference}
  assert.equal(await routes.findReplyCommunicationRouteId(input),ack.communication_route_id)
  assert.equal(await routes.findReplyCommunicationRouteId({...input,receiverEdielId:'88883'}),null)
  assert.equal(await routes.findReplyCommunicationRouteId({...input,receiverSubAddress:'SCH'}),null)
 }
 const lookup=()=>routes.findReplyCommunicationRouteId({companyId,receiverEdielId:'88882',receiverSubAddress:null,applicationReference:'23-DDQ-E66-S'})
 routeRows=[other,old];assert.equal(await lookup(),null)
 routeRows=[scopedAck,scopedAck];await assert.rejects(lookup(),/ambiguous/)
 routeRows=[ack];assert.equal(await lookup(),null)
 assert.equal(denied,0)
 console.log('PASS six reference lookup cases to tenant EDIEL_ACK without outgoing E73. Wrong recipient, subaddress, tenant-only, duplicate or disabled routes held')
 fs.writeFileSync('sources.sha256',[...hashes].sort().map(([file,h])=>h+'  '+file).join('\n')+'\n')
}
prove().catch(e=>{console.error(e);process.exitCode=1})
