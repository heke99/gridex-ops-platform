const {load,mocks,hashes,rev}=require('./load.cjs'), assert=require('node:assert/strict')
const forbidden=[]
const stop=(...args)=>{forbidden.push(1);throw Error('forbidden call')}
global.fetch=stop
mocks.set('lib/supabase/service',{supabaseService:{from:stop,rpc:stop}})
mocks.set('lib/supabase/tenantDb',{tenantDb:stop})
mocks.set("lib/ediel/mailReadiness",{})
mocks.set("lib/ediel/rules/generatedFs",{lasGenereradJson:name=>{assert.match(name,/^[a-z0-9][a-z0-9.-]*[.]json$/);return load("lib/ediel/rules/generated/"+name)}})
const utilts=load('lib/ediel/utilts')
const review=load('lib/ediel/utilts/e73LocationReview')
const selectors=load('lib/ediel/flows/e73ApplicationReference')
const source=load('lib/ediel/sources/dataRequestLegalParties')
const facade=load('lib/ediel/rulebook/canonicalEdielFacade')
console.log('loaded',hashes.size)
const RealDate=Date; const instant='2026-12-29T13:45:00Z'
global.Date=new Proxy(RealDate,{construct:(c,p)=>new RealDate(...(p.length?p:[instant])),get:(c,k)=>k==='now'?()=>RealDate.parse(instant):c[k]})
const cid=n=>'11520000-0000-4000-8000-'+String(n).padStart(12,'0')
const A=cid(1),B=cid(2),X=cid(3),actor=cid(4),network=cid(5),sender='11111',client='33333',receiver='22222'
const environment='production',start='2026-10-31T23:00:00Z',end='2026-11-01T23:00:00Z',point='735999260731000007'
const base={environment,valid_from:'2026-02-01T00:00:00Z',valid_to:null,is_enabled:true}, idA=cid(10),idB=cid(11)
function identityState(){
 const parties=[A,B].map((company_id,i)=>({...base,company_id,id:cid(101+i),actor_id:i?idB:idA}))
 return {
  ediel_actor_settings:parties.map((o,i)=>({...o,id:cid(690+i),is_active:true,actor_role:'supplier',ediel_id:i?client:sender,application_reference:'23-DDQ-PRODAT'})),
  tenant_ediel_profiles:parties.map(o=>({...o,market:'electricity'})),
  tenant_actor_identifiers:parties.map((o,i)=>({...o,id:cid(201+i),identifier_type:'EdielId',identifier_value:i?client:sender})),
  tenant_actor_roles:parties.map((o,i)=>({...o,id:cid(301+i),role_code:'electricity_supplier'})),
  tenant_message_capabilities:parties.map((o,i)=>({...o,id:cid(401+i),direction:'outbound',message_family:'UTILTS',message_code:'E73',bilateral:true})),
  tenant_counterparty_relations:[{...base,id:cid(510),company_id:B,counterparty_actor_id:idA,relation_type:'ediel_transport_agent',edi_agreement_reference:'synthetic',edi_agreement_signed_on:'2026-01-15',svk_approved_on:'2026-01-20',mandate_roles:['electricity_supplier']}],
  platform_actor_identifiers:[{id:cid(611),actor_id:idA,identifier_type:'EdielId',identifier_value:sender,valid_from:null,valid_to:null,is_verified:true}],
  ediel_route_profiles:parties.map((o,i)=>({...o,id:cid(701+i),message_family:'UTILTS',receiver_ediel_id:receiver,application_reference:null})),
  tenant_bilateral_agreements:parties.map((o,i)=>({...o,id:cid(801+i),counterparty_actor_id:network,capability_code:'utilts_e73',
    terms:{seriesId:cid(910),senderRole:'DDQ',legalEdielId:i?client:sender,requestedType:'E66'}}))
 }
}
let insertRow=null,rows,ctx, reads=0,mode='E66',resolution='15',accepted=[],drafts=[]
function from(t,tenant){
 if(t==='ediel_messages' && !rows.ediel_messages) return {insert:payload=>{assert.equal(insertRow,null);insertRow=structuredClone(payload);throw HALT}}
 assert(Array.isArray(rows[t]),'unexpected table '+t)
 let list=rows[t].filter(o=>!tenant||o.company_id===tenant), max=1000
 const filter=(fn)=>{list=list.filter(fn);return api}
 const api={
   select(){return api},in:(k,v)=>filter(o=>v.includes(o[k])),order(k){list.sort((a,b)=>a[k].localeCompare(b[k]));return api},abortSignal(){return api},limit(n){max=n;return api},
   eq:(k,v)=>filter(o=>k.split('->>').reduce((r,f)=>r[f],o)===v),
   ilike:(k,v)=>filter(o=>o[k].toLowerCase()===v.toLowerCase()),lte:(k,v)=>filter(o=>o[k]<=v),
   is:(k,v)=>filter(o=>o[k]===v),
   or:q=>{if(q.startsWith('company_id.is.null,')){assert(q.includes(ctx));return filter(o=>o.company_id===ctx||o.company_id===null)}
    assert(q.startsWith('valid_to.is.null,valid_to.gt.'));return filter(o=>o.valid_to===null||o.valid_to>q.slice('valid_to.is.null,valid_to.gt.'.length))},
   maybeSingle(){reads++;assert(list.length<=1);return {data:list[0]??null,error:null}},
   then(resolve){reads++;resolve({error:null,data:list.slice(0,max),count:list.length})}
 }
 return api
}
mocks.set('lib/supabase/service',{supabaseService:{from,rpc:stop}})
mocks.set('lib/supabase/tenantDb',{tenantDb:company=>({from:t=>from(t,company),unscoped:()=>({from:t=>from(t)})})})
const legal=()=>ctx===A?sender:client
const gridOwner={ediel_id:receiver,platform_market_actor_id:network}
const silo=load('lib/ediel/tenant/tenantEdielIdentity')
let revokeAfterRoute=false
const resolveId=async()=>silo.resolveCanonicalTenantEdielIdentity({companyId:ctx,environment,requireVerifiedTransport:true,asOf:new Date().toISOString()})
const verifySender=(over={})=>review.verifyE73TransportSender({companyId:ctx,legalSender:legal(),transportSender:sender,role:'DDQ',...over})
mocks.set('lib/ediel/sources/qualifiedCustomerStructure',{readQualifiedCustomerStructure:async args=>{
 assert.equal(args.companyId,ctx);assert.equal(args.legalSupplier,legal());assert.equal(args.legalNetwork,receiver)
 return {status:'selected',objectId:point,periodStart:start,periodEnd:end,identityAgency:'9',legalSupplier:legal(),legalNetwork:receiver,fields:{reportingFrequency:'D',measurementMethod:resolution==='60'?'Z02':'Z04',productCode:'8716867000030'},snapshotId:cid(13),readsetHash:'d'.repeat(64),selection:{}}
}})
mocks.set('lib/ediel/core/dedupe',{findOutboundEdielMessageDuplicate:async()=>null})
const legacy=load('lib/ediel/core/kernelLegacy')
mocks.set('lib/ediel/flows/shared',{
 ensureActorUserId:x=>x, makeServerClient:async()=>({}), resolveOutboundRuntimeEnvironment: async({companyId})=>{assert.equal(ctx,companyId);return environment},
 getGridOwnerDataRequestById:async id=>rows.grid_owner_data_requests.find(r=>r.id===id),
 findOrCreateDataRequestOutbound:async p=>{assert.equal(p.dataRequest.company_id,ctx);return {id:cid(24)}},finalizeOutboundDraft:async({actorUserId,requestType,routeContext,draft,duplicateCheck})=>{
  drafts.push(draft)
  const baseInput={...draft,companyId:routeContext.companyId,routeProfileId:routeContext.routeRuntime.route_profile_id}
  return legacy.createCanonicalOutboundMessage({actorUserId,requestType,baseInput,duplicateCheck})
}})
mocks.set('lib/ediel/services/authorization',{assertEdielTenantActor:async p=>{assert.deepEqual(p,{companyId:ctx,actorUserId:actor,permission:'communication.write'})}})
mocks.set('lib/ediel/intent/intentEngine',{createEdielMessageIntent:async p=>{
 assert.equal(p.companyId,ctx);assert.equal(p.senderEdielId,sender);assert.equal(p.receiverEdielId,receiver)
 return {id:cid(21),messageReference:'1',interchangeReference:'EX1152006',validationStatus:'validated'}
}})
mocks.set('lib/tenant/governance',{requireCompanyOperationalForWrites:async company=>assert.equal(company,ctx)})
mocks.set('lib/masterdata/db',{
 getCustomerSiteById:async()=>({grid_area_code:'TES',site_type:'consumption'}),getMeteringPointById:async()=>({meter_point_id:point}),
 getGridOwnerById:async(db,id,c)=>{assert.equal(c,ctx);return gridOwner}
})
mocks.set('lib/routes/routeDecisionEngine',{resolveEdielRoute:async p=>({
   blockingReasons:[],decisionStatus:'resolved',senderEdielId:legal(),receiverEdielId:receiver,
   communicationRouteId:cid(32),applicationReference:null,payload:{route_decision_evidence:{sender_ediel_id_source:'actor_settings'}}
})})
mocks.set('lib/ediel/core/kernel',{resolveCanonicalOutboundContext:async p=>{
 const actor=await load('lib/ediel/core/actorRegistry').resolveCanonicalActorContext(p.environment,p.companyId,'supplier','UTILTS')
 const identity=actor.tenantIdentity
 assert.equal(identity.legalEdielId,legal())
 const route={companyId:p.companyId,environment:p.environment,actor,
 senderEdielId:actor.senderEdielId,receiverEdielId:receiver,route:{id:cid(32)},routeRuntime:{route_profile_id:cid(33),application_reference:profile().application_reference},
 applicationReference:p.applicationReference || null,senderSubAddress:null,receiverSubAddress:null,receiverEmail:mail}
 if(revokeAfterRoute){rows.tenant_counterparty_relations[0].valid_to=instant;revokeAfterRoute=false}
 return route
}})
const HALT=new Error('draft captured before any persistence')
const flow=load('lib/ediel/flows/utiltsSupplierRequest')
const execute=()=>flow.prepareAndQueueUtiltsE73({actorUserId:actor,gridOwnerDataRequestId:cid(881),environment})
const mail='fixture@example.invalid', profile=()=>rows.ediel_route_profiles.find(r=>r.company_id===ctx)
function state(){
 const r=identityState(), subject={company_id:ctx,customer_id:cid(912)}, ownerId=cid(913)
 const auth={...subject,site_id:cid(911),metering_point_id:cid(910)}
 const rights={...subject,valid_from:'2026-01-15',valid_to:null,signed_scope_snapshot:['metering_data'],revoked_at:null}
 r.grid_owner_data_requests=[{id:cid(881),...auth,status:'pending',sent_at:null,authorization_document_id:cid(40),grid_owner_id:ownerId,
   requested_at:instant,requested_period_start:start,requested_period_end:end,request_scope:'meter_values',request_payload:{requestedMessageCode:mode,requested_resolution:mode==='S02'?'month':resolution==='60'?'hour':'quarter_hour'}}]
 r.customer_sites=[{...subject,id:cid(911),grid_owner_id:ownerId,site_type:'consumption',grid_area_code:'TES'}]
 r.metering_points=[{...subject,id:cid(910),grid_owner_id:ownerId,site_id:cid(911),meter_point_id:point,grid_area_code:'TES',grid_owner_ediel_id:receiver}]
 r.grid_owners=[{...gridOwner,id:ownerId,environment,is_active:true,company_id:null}]
 r.platform_actor_identifiers.push({id:cid(613),actor_id:network,identifier_type:'EdielId',identifier_value:receiver,is_verified:true,valid_from:null,valid_to:null})
 r.communication_routes=[{id:cid(32),company_id:ctx,grid_owner_id:ownerId,is_active:true,market_party_role:'grid_owner',environment_type:environment,
   counterparty_ediel_id:receiver,target_email:mail,route_scope:'meter_values',route_type:'ediel_partner',target_system:'production_ediel'}]
 for(const p of r.ediel_route_profiles)Object.assign(p,{id:p.company_id===ctx?cid(33):cid(37),environment_type:environment,is_test_route:false,is_active:true,production_mode:'live',is_production_ready:true,
    transport_type:'smtp',message_standard:'edifact',payload_format:'edifact',tls_required:true,encryption_mode:'none',certificate_required:false,signing_mode:'none',
    transport_security_mode:'unencrypted',receiver_certificate_id:null,certificate_id:null,default_test_flag:0,security_policy_status:'approved',
    sender_ediel_id:p.company_id===A?sender:client,smtp_to:mail,receiver_email:mail,communication_route_id:cid(32),business_code:'E73'})
 for(const a of r.tenant_bilateral_agreements) {
    a.source_reference='FICTIVE'
    a.terms={...a.terms,agreementId:a.id,mandateId:cid(41),networkEdielId:receiver,receiverRole:'MDR',requestedType:mode,queryRight:true,receiveRight:true,
       series:{objectKind:'point',objectId:point,agency:'9',installation:'E17',area:'TES',areaIn:null,areaOut:null,periodStart:start,periodEnd:end}}
 }
 r.authorization_scopes=[{...rights,id:cid(41),authorization_document_id:cid(40),status:'active',covers_metering_data:true}]
 r.customer_authorization_documents=[{...auth,id:cid(40),power_of_attorney_id:cid(42),status:'signed'}]
 r.powers_of_attorney=[{...auth,...rights,id:cid(42),document_id:cid(40),status:'signed',valid_until:null,expires_at:null,signed_at:'2026-01-15T12:00:00Z'}]
 return r
}
const transport=load('lib/ediel/gridOwnerTransport')
function message(draft){
 const m={id:cid(985),company_id:ctx,route_profile_id:cid(33)}
 for(const k of Object.keys(draft))m[k.replace(/[A-Z]/g,c=>'_'+c.toLowerCase())]=draft[k]
 return m
}
async function sealed(m){
 const p=profile(),r={...rows.communication_routes[0],...p,route_profile_id:p.id,endpoint:mail,communication_route_active:true}
 const i=await resolveId()
 assert.equal(transport.gridOwnerUtiltsMatches(r,p,m,{companyId:ctx,legal:i.legalEdielId,transport:i.transportEdielId,
    legalActorId:i.legalActorId,transportActorId:i.transportActorId,transportRelationId:i.transportRelationId}),true)
 rows.ediel_messages=[structuredClone(m)]
 const e=await flow.assertSealedE73Agreement(m,actor)
 assert.equal(e.authority.legalSender,legal());assert.equal(e.authority.transportSender,sender)
 assert.equal(e.authority.transportRelationId,ctx===A?null:cid(510));assert.equal(e.authority.role,'DDQ')
 assert.equal(e.certificateId,null)
}
const {tokenizeEdifact,segmentComposite,segmentUntrimmedRaw}=load('lib/ediel/core/edifactTokenizer')
const results=new Map(), baseline=new Map()
const agreement=()=>rows.tenant_bilateral_agreements.find(r=>r.company_id===ctx)
async function run(){
 for(ctx of [A,B])for(const pair of [['E66','15'],['E66','60'],['S02','15']]){
  ;[mode,resolution]=pair
  rows=state();insertRow=null
  await verifySender()
  try {await execute();assert.fail('queue must never be reached')}catch(e){if(e!==HALT)throw e}
  const draft=drafts.at(-1), m={...insertRow,id:cid(985)}
  assert.equal(m.raw_payload,draft.rawPayload)
  assert.deepEqual(m.parsed_payload,draft.parsedPayload)
  const pp=m.parsed_payload
  assert.equal(m.direction,'outbound');assert.equal(m.message_family,'UTILTS');assert.equal(m.message_code,'E73')
  assert.equal(m.grid_owner_data_request_id,cid(881));assert.equal(m.process_type,'meter_values_request');assert.equal(m.company_id,ctx)
  assert.equal(pp.resolution,resolution);assert.equal(pp.measurementMethod,resolution==='60'?'Z02':'Z04')
  assert.equal(pp.requestedMessageCode,mode);assert.equal(pp.bilateralCapabilityVerified,true);assert.equal(pp.readingFrequency,'D')
  assert.equal(m.application_reference,draft.applicationReference)
  assert.equal(pp.requestedResolution,mode==='S02'?'month':resolution==='60'?'hour':'quarter_hour')
  assert(!draft.rawPayload.includes('DTM+354:'))
  console.log('INSERT',ctx===A?'own':'represented',JSON.stringify({direction:m.direction,family:m.message_family,code:m.message_code,process:m.process_type,ref:m.application_reference,present:!!m.grid_owner_data_request_id,
     requestedMessageCode:pp.requestedMessageCode,resolution:pp.resolution,readingFrequency:pp.readingFrequency,measurementMethod:pp.measurementMethod,requestedResolution:pp.requestedResolution,bilateralCapabilityVerified:pp.bilateralCapabilityVerified}))
  await sealed(m)
  const raw=draft.rawPayload, expected=mode==='E66'?'23-DDQ-E66-T':'23-DDQ-S02-S'
  const {segments,una}=tokenizeEdifact(raw)
  assert.equal(segments.filter(x=>x.tag==='UNB').length,1)
  assert.equal(segments[0].tag,'UNB')
  const unb=i=>segmentComposite(segments[0],i,una)
  assert.deepEqual(unb(2),[sender,'ZZ']); assert.deepEqual(unb(3),[receiver,'ZZ'])
  assert.deepEqual(unb(7),[expected]); assert.equal(draft.applicationReference,expected)
  const only=tag=>segments.filter(x=>x.tag===tag).map(segmentUntrimmedRaw)
  assert.deepEqual(only('NAD'),['NAD+MS+'+legal()+':SVK:260','NAD+MR+'+receiver+':SVK:260','NAD+DDQ'])
  assert.deepEqual(only('RFF'),['RFF+'+mode])
  assert.deepEqual(only('STS'),[mode==='E66'?'STS+7++E88::260':'STS+7++Z01:SVK:260'])
  assert.deepEqual(only('MKS'),[mode==='E66'?'MKS+23+E02::260':'MKS+23+E04::260'])
  if(ctx===B){
   assert.equal(raw.split(sender).length,2)
   assert.equal(raw,baseline.get(pair.join('/')).replace('NAD+MS+'+sender+':','NAD+MS+'+client+':'))
  }else baseline.set(pair.join('/'),raw)
  results.set([ctx,mode,resolution].join('/'),m)
  console.log('PASS',ctx===A?'own':'represented',mode,resolution,only('UNB')[0],only('NAD').join(' '),only('RFF')[0])
 }
 let declines=0
 ctx=B;resolution='15'
 const cases=[
   ['other agreement only',()=>rows.tenant_bilateral_agreements=rows.tenant_bilateral_agreements.filter(r=>r.company_id!==ctx)],
   ['different network',()=>agreement().counterparty_actor_id=X],
   ['no series',()=>delete agreement().terms.seriesId],
   ['missing permission',()=>agreement().terms.queryRight=false],
   ['changed owner period',()=>agreement().terms.series.periodEnd=start],
   ['expired right',()=>agreement().valid_to='2026-12-29T13:44:59Z'],
   ['withdrawn customer mandate',()=>rows.authorization_scopes[0].revoked_at=instant],
   ['wrong customer',()=>rows.customer_sites[0].customer_id=X],
   ['wrong point',()=>rows.metering_points[0].meter_point_id='735999100001686670'],
   ['wrong network alias',()=>rows.platform_actor_identifiers[1].identifier_value=sender],
   ['revoked agent',()=>rows.tenant_counterparty_relations[0].valid_to=instant],
   ['agent role mismatch',()=>rows.tenant_counterparty_relations[0].mandate_roles=['energy_service_company']],
   ['no tls',()=>profile().tls_required=false],
   ['wrong profile legal sender',()=>profile().sender_ediel_id=sender],
   ['unknown transport',()=>rows.platform_actor_identifiers[0].is_verified=false],
   ['Mandate belongs to A',()=>rows.powers_of_attorney[0].company_id=A],
   ['wrong capability',()=>rows.tenant_message_capabilities.find(r=>r.company_id===ctx).is_enabled=false],
 ]
 const expectedFailure=/^(utilts_application_reference_not_allowed:(E66:23-DDQ-S02-S|S02:23-DDQ-E66-T)|utilts_e73_agreement_required|utilts_e73_bilateral_capability_missing:production|utilts_application_reference_explicit_value_required:E66|tenant_ediel_transport_agent_mandate_role_not_held:.*|transport_actor_ediel_identity_unverified:.*|canonical_application_reference_mismatch:.*)$/
 for(mode of ['E66','S02']){
  const m=results.get([ctx,mode,'15'].join('/'))
  const hold=async(name,change)=>{
   rows=state(); rows.ediel_messages=[structuredClone(m)]
   change(rows.ediel_messages[0])
   try{await assert.rejects(flow.assertSealedE73Agreement(rows.ediel_messages[0],actor),e=>e instanceof Error&&expectedFailure.test(e.message))}
   catch(e){console.error(mode,name); throw e}
   declines++
  }
  for(const [name,change] of cases){
   await hold(name,change)
   rows=state();if(name==='revoked agent')revokeAfterRoute=true;else change()
   try{await assert.rejects(execute(),e=>e instanceof Error&&expectedFailure.test(e.message))}
   catch(e){console.error('prepare',mode,name);throw e}
   declines++
  }
  await hold('changed sender UNB',q=>q.raw_payload=q.raw_payload.replace('+'+sender+':ZZ','+'+client+':ZZ'))
  await hold('agent as NAD+MS',q=>q.raw_payload=q.raw_payload.replace('NAD+MS+'+client,'NAD+MS+'+sender))
  await hold('DGI instead of DDQ',q=>q.raw_payload=q.raw_payload.replace('NAD+DDQ','NAD+DGI'))
  await hold('different UNB reference',q=>q.raw_payload=q.raw_payload.replace(q.application_reference,'23-DDQ-PRODAT'))
  await hold('missing request',q=>q.raw_payload=q.raw_payload.replace('RFF+'+mode,'RFF+E31'))
  await hold('another profile',q=>q.route_profile_id=cid(37))
  await hold('transport changes',q=>q.sender_ediel_id=client)
  await hold('wrong application',q=>q.application_reference=mode==='E66'?'23-DDQ-S02-S':'23-DDQ-E66-T')
 }
 assert.equal(drafts.length,6);assert.deepEqual(forbidden,[])
 rows=state()
 rows.tenant_counterparty_relations[0].valid_to=instant
 const after=await load('lib/ediel/core/actorRegistry').resolveCanonicalActorContext(environment,ctx,'supplier','UTILTS')
 assert.equal(after.senderEdielId,client)
 assert.equal(after.representedByTransportAgent,false)
 assert.equal(after.tenantIdentity.transportRelationId,null)
 await assert.rejects(verifySender(),/utilts_e73_agreement_required/)
 console.log('After revocation: previous agent denied. New identity lookup selects legal party, no dispatch rights tested.')
 const {utiltsReviewLog}=load('lib/ediel/utilts/reviewLog')
 for(const n of ['15','60']){
  const d=await utilts.buildUtiltsOutboundDraft({code:'E66',environment,senderEdielId:receiver,receiverEdielId:sender,
   applicationReference:'23-DDQ-E66-T',interchangeReference:'EX1152006',messageReference:'1',externalReference:'E66DEMO',transactionReference:'TXDEMO',
   payload:{legalSenderEdielId:receiver,legalReceiverEdielId:client,meterPointId:point,gridAreaId:'TES',periodStart:start,periodEnd:end,
    resolution:n,registrationTime:instant,quantity:1,siteType:'consumption'}})
  const wire=d.rawPayload
  assert(wire.includes('DTM+354:'+n+':806'))
  const body=utiltsReviewLog({rawPayload:wire,answered:false,agreement:()=>true})
  assert.equal(body.mode,'logg')
  const hourly=body.findings.filter(r=>r.problem==='hourly_agreement_unverified')
  assert.equal(hourly.length,n==='60'?1:0)
  if(hourly.length){assert.equal(hourly[0].status,'review');assert.equal(hourly[0].field,'508');assert.equal(hourly[0].response,null)}
  console.log('E66 isolated diagnostics only', 'DTM+354:'+n+':806', 'hourly agreement flags', hourly.length, 'response', hourly[0]?.response||'none')
 }
 assert.deepEqual(forbidden,[])
 console.log('PASS',drafts.length,'positive rendered and rechecked;',declines,'expected stops;',reads,'in-memory reads, no persistence, transport or queue')
 console.log(rev,hashes.size,'original files loaded via on-demand imports')
 require('node:fs').writeFileSync('sources.sha256',[...hashes].sort().map(([p,h])=>h+'  '+p).join('\n')+'\n',{mode:0o600})
}
run().catch(e=>{console.error(e);process.exitCode=1})
