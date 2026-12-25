// r4456: NY.31. Use identified registers when testing approval without an investigation.
// AT-Z10M-SUPPLIER native proposal: actual received source -> review -> first
// structural effect -> physical ACK. No whole tag until all clauses are proved.
// External issuer/contract/SMTP fixtures are synthetic; no live acceptance.
import {createHash,randomUUID} from 'node:crypto'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {edielSmtpConfig} from '@/lib/ediel/mailReadiness'
import {getEdielMessageById} from '@/lib/ediel/db'
import {canonicalAdmissionDate} from '@/lib/ediel/core/messagePolicy'
import {resolveAuthoritativeEdielGuide} from '@/lib/ediel/rulebook/guideRegistry'
import {localEdifactDateTimeToUtc,parseEdifactTimezoneOffsetFromComponents} from '@/lib/ediel/utilts/timezone'
import {parseUtilts} from '@/lib/ediel/utilts/parseUtilts'
import {supabaseService} from '@/lib/supabase/service'
import {parseEdifactPayload} from '@/lib/inbound-mail/edielEmailParser'
import {createInboundEdielMessage} from '@/lib/inbound-mail/inboundStatusUpdater'
import {matchMeteringPointForInbound} from '@/lib/inbound-mail/inboundMatcher'
import {resolveTenantForInboundEdiel} from '@/lib/inbound-mail/inboundTenantResolver'
import {resolveCanonicalRuntimeDecisionWithRegistry} from '@/lib/ediel/core/runtimeDecision'
import {buildReceivedSourceValidationEvidence} from '@/lib/ediel/core/receivedSourceValidationEvidence'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {readPhysicalAckSourceCorrelation} from '@/lib/ediel/ack/sourceCorrelation'
import {validateEdifactEnvelope} from '@/lib/ediel/core/edifactValidation'
import {tokenizeEdifact,segmentSourceSpan,segmentComposite} from '@/lib/ediel/core/edifactTokenizer'
import {processInboundEdielMessage} from '@/lib/ediel/flows/inboundProcessing'
import {reviewReceivedStructuralSource} from '@/lib/ediel/sources/reviewReceivedStructuralSource'
import {readReceivedProdatFinalResponsePlan} from '@/lib/ediel/core/receivedProdatFinalResponsePlan'
import {bindReceivedProdatApplicationObjects} from '@/lib/ediel/prodat/prodatApplicationObjectValidation'
import {isEvidenceRecord,isEvidenceUuid} from '@/lib/ediel/utilts/durableSourceDiscovery'
import {approveEdielInboundCase} from '@/lib/ediel/inboundCases'
import {inspectStructuralReadset} from '@/lib/ediel/sources/structuralSourceReadset'
import {prodatMarketMinuteToUtc} from '@/lib/ediel/prodat/render/dates'
import {completedReadingHostedSuite,enterCompletedReadingHostedPhase} from './helpers/ediel-completed-reading-clock-native'
import {createRequestedChangeSupplyFixture} from './helpers/ediel-requested-change-native-fixture'
import {createBilateralSourceOperator,bilateralSourceOperatorPermissions} from './helpers/ediel-bilateral-customer-native-fixture'
import {seedOriginalMailboxNative} from './helpers/originalMailboxNative'
import {futureNativeSupplyDate,nativeSql as sql,literal} from './helpers/ediel-normal-switch-native-fixture'
import {raw,line,characteristic,type Parts} from '../__tests__/fixtures/prodat-register'
import {registerUtiltsIssuer,seedUtiltsIssuerHistoryGround} from './helpers/utiltsConsumptionParties'

const external=vi.hoisted(()=>({send:vi.fn()}))
vi.mock('nodemailer',()=>({default:{createTransport:()=>({sendMail:external.send})}}))
beforeEach(()=>{
  vi.stubEnv('EDIEL_SHARED_MAILBOX_ADDRESS','synthetic@example.invalid')
  vi.stubEnv('EDIEL_APP_DKIM_ENABLED','false')
  vi.stubEnv('EMAIL_PROVIDER','resend');vi.stubEnv('EDIEL_EMAIL_PROVIDER','strato')
  vi.stubEnv('EDIEL_SMTP_FROM','synthetic@example.invalid');vi.stubEnv('EDIEL_SMTP_USER','synthetic@example.invalid')
  vi.stubEnv('EDIEL_SMTP_PASS','synthetic-only');external.send.mockReset()
})
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks()})

async function fixture(){
  const requestedStartDate=futureNativeSupplyDate()
  const f=await createRequestedChangeSupplyFixture(email=>external.send.mockResolvedValue({
    accepted:[email],rejected:[],messageId:'synthetic-own-Z03',response:'250 explicitly synthetic acceptance',
  }),{requestedStartDate})
  // Public disposable route/profile inputs only, as in existing raw-scope
  // acceptance. Canonical ACK readiness/authority are actual owner outputs.
  const routeId=randomUUID(),profileId=randomUUID(),smtp=edielSmtpConfig()
  sql(`INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email)
    VALUES(${literal(routeId)},${literal(f.companyId)},'Synthetic M ACK route','ediel_ack',${literal(f.gridId)},'bilateral_test','ediel',true,'recipient@example.invalid');
    INSERT INTO public.ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,payload_format,transport_security_mode,smtp_to,receiver_email,mailbox,smtp_host,smtp_port)
    VALUES(${literal(profileId)},${literal(f.companyId)},${literal(routeId)},'Synthetic M ACK profile','test','edifact',${literal(f.sender)},${literal(f.receiver)},'23-DDQ-PRODAT',true,true,'edifact','unencrypted','recipient@example.invalid','recipient@example.invalid',${literal(smtp.from)},${literal(smtp.host)},${literal(smtp.port)});`)
  const reviewer=await createBilateralSourceOperator(f.companyId,[...bilateralSourceOperatorPermissions,'communication.send','metering.read','metering.write','ediel_testing.write'])
  expect(await reviewReceivedStructuralSource({companyId:f.companyId,environment:'test',sourceMessageId:f.source,
    reviewerUserId:reviewer.id,confirmedOriginal:true,replacesSourceMessageId:null})).toMatchObject({status:'recorded',sourceDisposition:'accepted'})
  return {...f,reviewer}
}
type Fixture=Awaited<ReturnType<typeof fixture>>

function changeWire(f:Fixture,oldMeter='METER-1'){
  const instant=new Date(`${f.requestedStartDate}T00:00:00Z`);instant.setUTCDate(instant.getUTCDate()+12)
  const minute=instant.toISOString().slice(0,10).replaceAll('-','')+'0000'
  const reference='M-'+randomUUID().replaceAll('-','').slice(0,28)
  // Independent full supplied wire: new meter with two distinct register rows.
  // No caller MeterChangeSelection declares inbound conditional facts.
  const body:Parts[]=[
    ['NAD','FR',[f.receiver,'160','SVK'],'','','','','','','SE'],
    ['NAD','DO',[f.sender,'160','SVK'],'','','','','','','SE'],
    line('1',f.external,'1','9'),['DTM',['157',minute,'203']],['DTM',['354','15','806']],
    ...characteristic('Z13','E58'),...characteristic('Z04','Z04'),
    ...characteristic('Z12','D',3),...characteristic('Z15','Z32'),...characteristic('Z14','L639Q',3),
    ...characteristic('Z16','201',3),...characteristic('Z02','1',3),...characteristic('Z05','6',3),
    ['RFF',['MG','NEW-METER']],['RFF',['Z02',oldMeter]],['RFF',['Z05',f.gridAreaCode]],['RFF',['LI',reference]],
    ['NAD','Z02',[f.brpEdielId,'160','SVK']],
    line('2',f.external,'2','9'),...characteristic('Z16','202',3),
    ...characteristic('Z02','1',3),...characteristic('Z05','6',3),
  ]
  let wire=raw(body,'Z10').replace('+S+R+',`+${f.receiver}:14+${f.sender}:14+`)
    .replace('BGM+Z10+D+9+AB',`BGM+Z10+${reference}+9+AB`)
  const tokens=tokenizeEdifact(wire),header=tokens.segments.find(s=>s.tag==='UNB')!,span=segmentSourceSpan(header)!
  const parts=header.raw.split(tokens.una.dataElementSeparator)
  const marketClock=new Date(Date.now()+3600000).toISOString().replace(/[-:TZ.]/g,'').slice(0,12)
  while(parts.length<12)parts.push('')
  parts[4]=`${marketClock.slice(2,8)}:${marketClock.slice(8,12)}`;parts[5]=reference;parts[9]='1';parts[11]='1'
  wire=(wire.slice(0,span.startOffset)+parts.join(tokens.una.dataElementSeparator)+wire.slice(span.endOffset))
    .replace('DTM+137:202609171200:203',`DTM+137:${marketClock}:203`).replace("UNZ+1+I'",`UNZ+1+${reference}'`)
  return {wire,reference,minute}
}

// A new read after normal failure, before the retained extra resolver/recorder.
// This is not the failed normal read's return and cannot approve any effect.
async function observePostFailureApplicationRead(input:{companyId:string;sourceMessageId:string;rawPayload:string}){
  const observation='new_post_failure_read_before_extra_resolver_recorder'
  let reply
  try{
    reply=await supabaseService.rpc('ediel_read_prodat_application_objects_v1',{
      p_company_id:input.companyId,p_source_message_id:input.sourceMessageId,
    }).abortSignal(AbortSignal.timeout(2000))
  }catch{return {observation,status:'rpc_error',sqlstate:'unknown'}}
  try{
    const {data,error}=reply
    if(error){
      const sqlstate=typeof error.code==='string'&&['42501','P0001','22P02','57014','40001','40P01'].includes(error.code)?error.code:'unknown'
      return {observation,status:'rpc_error',sqlstate}
    }
    if(data===null)return {observation,status:'missing'}
    if(!isEvidenceRecord(data))return {observation,status:'shape'}
    const {assessmentId,...candidate}=data
    if(!isEvidenceUuid(assessmentId))return {observation,status:'shape'}
    const facet=bindReceivedProdatApplicationObjects(candidate,input.rawPayload)
    if(!facet||!['accepted','rejected','held'].includes(facet.headerDecision)
      ||facet.objects.some(object=>!['accepted','rejected','held'].includes(object.applicationDecision)))return {observation,status:'unbound'}
    const objectCount=facet.objects.length,registerCount=facet.objects.reduce((count,object)=>count+object.registers.length,0)
    if(!Number.isSafeInteger(objectCount)||objectCount>8192||!Number.isSafeInteger(registerCount)||registerCount>8192)return {observation,status:'shape'}
    return {observation,status:facet.headerDecision,objectCount,registerCount,
      acceptedObjectCount:facet.objects.filter(object=>object.applicationDecision==='accepted').length,
      rejectedObjectCount:facet.objects.filter(object=>object.applicationDecision==='rejected').length,
      heldObjectCount:facet.objects.filter(object=>object.applicationDecision==='held').length}
  }catch{return {observation,status:'projection_error'}}
}

type ReceiveBoundary={tenant?:Awaited<ReturnType<typeof resolveTenantForInboundEdiel>>;wireHash?:string;mailboxId?:string;inboundEmailMessageId?:string}
// Optional out-parameter: records the EXACT first tenant resolution produced
// inside receive(), at that boundary, before its company assertion runs.
async function receive(f:Fixture,wire:string,boundary?:ReceiveBoundary){
  const mail=await seedOriginalMailboxNative(sql,literal,{companyId:f.companyId,environment:'test',raw:wire,
    smtpFrom:'synthetic@example.invalid'})
  const match=await matchMeteringPointForInbound({companyId:f.companyId,parsed:mail.parsed,
    inboundEmailMessageId:mail.inboundEmailMessageId,parseResultId:mail.parseResultId})
  const tenant=await resolveTenantForInboundEdiel({mailboxCompanyId:f.companyId,mailboxId:mail.mailboxId,
    environment:'test',parsed:mail.parsed})
  if(boundary)Object.assign(boundary,{tenant,wireHash:createHash('sha256').update(wire).digest('hex'),
    mailboxId:mail.mailboxId,inboundEmailMessageId:mail.inboundEmailMessageId})
  expect(tenant.companyId).toBe(f.companyId)
  const sourceId=await createInboundEdielMessage({companyId:f.companyId,actorUserId:f.reviewer.id,environment:'test',
    inboundEmailMessageId:mail.inboundEmailMessageId,parseResultId:mail.parseResultId,parsed:mail.parsed,meteringPointMatch:match,tenantResolution:tenant.shared})
  expect(sourceId).toMatch(/^[a-f0-9-]{36}$/)
  const {data,error}=await supabaseService.from('ediel_messages').select('*').eq('id',sourceId!).single()
  expect(error).toBeNull();expect(data).toMatchObject({company_id:f.companyId,direction:'inbound',raw_payload:wire,
    inbound_email_message_id:mail.inboundEmailMessageId,mailbox_message_id:mail.inboundEmailMessageId})
  try{
    await processInboundEdielMessage({actorUserId:f.reviewer.id,edielMessageId:sourceId!})
  }catch(error){
    const postFailureApplicationRead=await observePostFailureApplicationRead({companyId:f.companyId,sourceMessageId:sourceId!,rawPayload:wire})
    let diagnostic:unknown
    try{
      // Separate fresh canonical invocation after the failed normal processor.
      // The real recorder may write canonical evidence; it never repairs the
      // original failure, fabricates an owner, or continues to business apply.
      const original=data as EdielMessageRow
      const decision=await resolveCanonicalRuntimeDecisionWithRegistry(original)
      const evidence=buildReceivedSourceValidationEvidence({original,validated:original,resolvedCompanyId:f.companyId,decision})
      const recording=evidence?await supabaseService.rpc('gridex_record_prodat_source_validation_v6',{
        p_company_id:evidence.companyId,p_environment:evidence.environment,p_source_message_id:evidence.sourceMessageId,
        p_source_payload_hash:evidence.sourcePayloadHash,p_facts_text:evidence.factsText,
        p_source_function_facts_text:evidence.prodatSourceFunctionValidation?JSON.stringify(evidence.prodatSourceFunctionValidation):null,
        p_object_facts_text:evidence.prodatObjectValidation?JSON.stringify(evidence.prodatObjectValidation):null,
        p_application_facts_text:evidence.prodatApplicationValidation?JSON.stringify(evidence.prodatApplicationValidation):null,
        p_ignored_fields_text:evidence.prodatIgnoredFields?JSON.stringify(evidence.prodatIgnoredFields):null,
        p_response_facts_text:evidence.prodatResponseValidation?JSON.stringify(evidence.prodatResponseValidation):null,
      }).abortSignal(AbortSignal.timeout(2000)):null
      diagnostic={syntax:decision.syntaxDecision,application:decision.applicationDecision,functional:decision.functionalDecision,
        issues:decision.issues,objects:decision.prodatApplicationValidation,registers:decision.prodatRegisterValidation,
        evidenceBuilt:evidence!==null,recording:recording?{error:recording.error?{code:recording.error.code,message:recording.error.message}:null,
          dataVersion:(recording.data as {version?:unknown}|null)?.version}:null}
    }catch(diagnosticError){diagnostic={diagnosticFailure:diagnosticError instanceof Error?diagnosticError.message:String(diagnosticError)}}
    throw new Error(JSON.stringify({normalProcessFailure:error instanceof Error?error.message:String(error),postFailureApplicationRead,diagnostic}),{cause:error})
  }
  const saved=await supabaseService.from('ediel_messages').select('*').eq('id',sourceId!).eq('company_id',f.companyId).single()
  expect(saved.error).toBeNull()
  const decision=await resolveCanonicalRuntimeDecisionWithRegistry(saved.data as EdielMessageRow)
  // Diagnostic projection only: retained source, no flags/profile/clock patch.
  const diagnostic={syntax:decision.syntaxDecision,application:decision.applicationDecision,functional:decision.functionalDecision,
    disposition:decision.prodatProcessingDisposition,issues:decision.issues,trace:decision.decisionTrace,
    objects:decision.prodatApplicationValidation,registers:decision.prodatRegisterValidation}
  return {sourceId:sourceId!,mail,wire,diagnostic}
}

function effects(f:Fixture,source:string){
  return sql<{receipts:Record<string,unknown>[];acks:{id:string;family:string;outcome:string;wire:string;company:string}[];
    outbox:Record<string,unknown>[]}>(`SELECT jsonb_build_object(
    'receipts',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.first_line_index),'[]') FROM gridex_received_sources.structural_object_apply_receipts r WHERE company_id=${literal(f.companyId)} AND source_message_id=${literal(source)}),
    'acks',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'family',message_family,'outcome',ack_outcome,'wire',raw_payload,'company',company_id) ORDER BY id),'[]') FROM public.ediel_messages WHERE related_message_id=${literal(source)} AND direction='outbound'),
    'outbox',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'message',ediel_message_id,'company',company_id,'source',source_message_id,'hash',immutable_payload_hash,'created',created_at) ORDER BY id),'[]') FROM public.ediel_outbox WHERE source_message_id=${literal(source)}))`)
}

it('first genuine two-register Z10 is staged, reviewed, applied and physically acknowledged once',async()=>{
  const f=await fixture(),change=changeWire(f),source=await receive(f,change.wire)
  const early=effects(f,source.sourceId)
  expect(early.receipts).toEqual([])
  expect(early.acks.filter(ack=>ack.family==='CONTRL')).toHaveLength(1)
  expect(early.acks.filter(ack=>ack.family==='APERAK'&&ack.outcome==='positive')).toEqual([])
  expect(await readReceivedProdatFinalResponsePlan({companyId:f.companyId,sourceMessageId:source.sourceId,rawPayload:change.wire})).toBeNull()
  const reviewed=await reviewReceivedStructuralSource({companyId:f.companyId,environment:'test',sourceMessageId:source.sourceId,
    reviewerUserId:f.reviewer.id,confirmedOriginal:true,replacesSourceMessageId:null})
  expect(reviewed,JSON.stringify({reviewed,canonical:source.diagnostic})).toMatchObject({status:'recorded',sourceDisposition:'accepted'})
  const cases=sql<{id:string}[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',id)),'[]') FROM public.ediel_inbound_cases WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(source.sourceId)}`)
  expect(cases).toHaveLength(1)
  const approve=()=>approveEdielInboundCase({companyId:f.companyId,actorUserId:f.reviewer.id,caseId:cases[0].id})
  expect(await approve()).toMatchObject({status:'applied'})
  const final=await readReceivedProdatFinalResponsePlan({companyId:f.companyId,sourceMessageId:source.sourceId,rawPayload:change.wire})
  expect(final).toMatchObject({totalObjectCount:1,plans:[{effectKind:'structural',outcome:'positive',acknowledgedReferences:[change.reference]}]})
  const committed=effects(f,source.sourceId),positive=committed.acks.filter(ack=>ack.family==='APERAK'&&ack.outcome==='positive')
  expect(committed.receipts).toHaveLength(1);expect(positive).toHaveLength(1)
  expect(positive[0].company).toBe(f.companyId)
  expect(validateEdifactEnvelope(positive[0].wire).ok).toBe(true)
  expect(readPhysicalAckSourceCorrelation({id:positive[0].id,company_id:f.companyId,environment:'test',
    direction:'outbound',message_family:'APERAK',raw_payload:positive[0].wire},
    {id:source.sourceId,company_id:f.companyId,environment:'test',direction:'inbound',message_family:'PRODAT',raw_payload:change.wire}))
    .toMatchObject({classification:{family:'APERAK',outcome:'positive',profile:'PRODAT_16_B'},scope:'object',
      acknowledgedReferences:[change.reference],prodatObjectOutcomes:[{objectId:f.external,identityAgency:'9',lineItemReference:change.reference,outcome:'positive'}]})
  expect(committed.outbox).toEqual(expect.arrayContaining([expect.objectContaining({message:positive[0].id,source:source.sourceId,company:f.companyId})]))
  const cutoff=sql<string>('SELECT to_jsonb(clock_timestamp())')
  const snapshot=await supabaseService.rpc('gridex_source_object_snapshot_v1',{p_company_id:f.companyId,p_environment:'test',p_cutoff:cutoff})
  expect(snapshot.error).toBeNull()
  const version=inspectStructuralReadset({companyId:f.companyId,environment:'test',cutoffAt:cutoff},snapshot.data).versions.find(v=>v.sourceMessageId===source.sourceId)
  expect(version?.wire).toMatchObject({meterNumber:'NEW-METER',oldMeterNumber:'METER-1',registers:[{registerId:'201'},{registerId:'202'}]})
  await approve()
  expect(effects(f,source.sourceId)).toEqual(committed)
  expect(await readReceivedProdatFinalResponsePlan({companyId:f.companyId,sourceMessageId:source.sourceId,rawPayload:change.wire})).toEqual(final)
  expect(createHash('sha256').update(source.wire).digest('hex')).toBe(source.mail.sourcePayloadHash)
})

it('a contradictory prior meter obtains no positive first effect or final ACK authority',async()=>{
  const f=await fixture(),change=changeWire(f,'UNRELATED-OLD-METER'),source=await receive(f,change.wire)
  const reviewed=await reviewReceivedStructuralSource({companyId:f.companyId,environment:'test',sourceMessageId:source.sourceId,
    reviewerUserId:f.reviewer.id,confirmedOriginal:true,replacesSourceMessageId:null})
  expect(reviewed,JSON.stringify({reviewed,canonical:source.diagnostic})).toMatchObject({status:'recorded',sourceDisposition:'accepted'})
  const cases=sql<{id:string}[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',id)),'[]') FROM public.ediel_inbound_cases WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(source.sourceId)}`)
  expect(cases).toHaveLength(1)
  // Hypothesis probe: no existing precommit old-meter refusal code was found.
  // Any unexpected throw fails this probe; a generic permission/route error
  // cannot masquerade as a successful business refusal. Inspect actual effects.
  await approveEdielInboundCase({companyId:f.companyId,actorUserId:f.reviewer.id,caseId:cases[0].id})
  const after=effects(f,source.sourceId)
  expect(after.receipts).toEqual([]);expect(after.acks.filter(ack=>ack.family==='APERAK'&&ack.outcome==='positive')).toEqual([])
  expect(await readReceivedProdatFinalResponsePlan({companyId:f.companyId,sourceMessageId:source.sourceId,rawPayload:change.wire})).toBeNull()
})

// masterplan: AT-Z10M-SUPPLIER — history boundary: the accepted Z04 baseline is
// unchanged, Z10 gets its own version effective from the wire change minute,
// and replayed approval/review is a no-op on versions, receipts and ACKs.
it('Z10 adds its own effective-boundary version, preserves the accepted Z04 baseline and replays as a no-op',async()=>{
  const f=await fixture()
  const readset=async()=>{
    const cutoff=sql<string>('SELECT to_jsonb(clock_timestamp())')
    const snapshot=await supabaseService.rpc('gridex_source_object_snapshot_v1',{p_company_id:f.companyId,p_environment:'test',p_cutoff:cutoff})
    expect(snapshot.error).toBeNull()
    return inspectStructuralReadset({companyId:f.companyId,environment:'test',cutoffAt:cutoff},snapshot.data)
  }
  const baselineBefore=(await readset()).versions.find(v=>v.sourceMessageId===f.source)
  expect(baselineBefore?.wire).toMatchObject({messageCode:'Z04',meterNumber:'METER-1'})
  const change=changeWire(f),source=await receive(f,change.wire)
  expect(await reviewReceivedStructuralSource({companyId:f.companyId,environment:'test',sourceMessageId:source.sourceId,
    reviewerUserId:f.reviewer.id,confirmedOriginal:true,replacesSourceMessageId:null})).toMatchObject({status:'recorded',sourceDisposition:'accepted'})
  const cases=sql<{id:string}[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',id)),'[]') FROM public.ediel_inbound_cases WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(source.sourceId)}`)
  expect(cases).toHaveLength(1)
  expect(await approveEdielInboundCase({companyId:f.companyId,actorUserId:f.reviewer.id,caseId:cases[0].id})).toMatchObject({status:'applied'})
  const after=await readset()
  expect(after.versions.find(v=>v.sourceMessageId===f.source)).toEqual(baselineBefore)
  const z10=after.versions.filter(v=>v.sourceMessageId===source.sourceId)
  expect(z10).toHaveLength(1)
  expect(z10[0]).toMatchObject({disposition:'accepted',wire:{messageCode:'Z10',businessCase:'meter_exchange',meterNumber:'NEW-METER',oldMeterNumber:'METER-1',
    effectiveFrom:{marketMinute:change.minute},registers:[{registerId:'201'},{registerId:'202'}]}})
  expect(z10[0].payloadHash).not.toBe(baselineBefore!.payloadHash)
  const committed=effects(f,source.sourceId)
  // Replay: second approval and second review of the same original change nothing.
  await approveEdielInboundCase({companyId:f.companyId,actorUserId:f.reviewer.id,caseId:cases[0].id})
  await reviewReceivedStructuralSource({companyId:f.companyId,environment:'test',sourceMessageId:source.sourceId,
    reviewerUserId:f.reviewer.id,confirmedOriginal:true,replacesSourceMessageId:null}).catch(()=>null)
  const replayed=await readset()
  // A second review appends a new dated assessment (assessmentId/factsHash/
  // availableAt); the stable business version must not change.
  const stable=(list:typeof after.versions)=>list.filter(v=>[f.source,source.sourceId].includes(v.sourceMessageId))
    .map(v=>({source:v.sourceMessageId,disposition:v.disposition,payloadHash:v.payloadHash,meter:v.wire.meterNumber,oldMeter:v.wire.oldMeterNumber,
      registers:v.wire.registers,effectiveFrom:v.wire.effectiveFrom,code:v.wire.messageCode,businessCase:v.wire.businessCase,replaces:v.replaces}))
  expect(stable(replayed.versions)).toEqual(stable(after.versions))
  expect(stable(replayed.versions)).toHaveLength(2)
  expect(effects(f,source.sourceId)).toEqual(committed)
  expect(committed.receipts).toHaveLength(1)
})

// masterplan: AT-Z10M-SUPPLIER — wrong role: NAD FR/DO swapped (supplier named
// as grid owner) must never obtain a structural receipt or a positive APERAK.
it('a Z10 with swapped FR/DO parties obtains no receipt, positive APERAK or final plan',async()=>{
  const f=await fixture(),change=changeWire(f)
  const swapped=change.wire.replace(`NAD+FR+${f.receiver}:160:SVK`,'NAD+XX+SWAP').replace(`NAD+DO+${f.sender}:160:SVK`,`NAD+FR+${f.sender}:160:SVK`).replace('NAD+XX+SWAP',`NAD+DO+${f.receiver}:160:SVK`)
  expect(swapped).not.toBe(change.wire)
  // Observation scope is fixed before receive(): this tenant + the exact sent
  // raw bytes (hash) whose interchange/BGM reference is unique to this case.
  const payloadHash=createHash('sha256').update(swapped).digest('hex')
  const scope=()=>sql<{mails:{id:string;mailbox:string}[];sources:{id:string;status:string|null}[];
    receipts:number;positive:number;companyReceipts:number;companyPositive:number}>(`SELECT jsonb_build_object(
    'mails',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'mailbox',mailbox_id)),'[]') FROM public.inbound_email_messages WHERE company_id=${literal(f.companyId)} AND encode(sha256(convert_to(raw_edifact_payload,'UTF8')),'hex')=${literal(payloadHash)}),
    'sources',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'status',status)),'[]') FROM public.ediel_messages WHERE direction='inbound' AND encode(sha256(convert_to(raw_payload,'UTF8')),'hex')=${literal(payloadHash)}),
    'receipts',(SELECT count(*) FROM gridex_received_sources.structural_object_apply_receipts r JOIN public.ediel_messages m ON m.id=r.source_message_id WHERE encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')=${literal(payloadHash)}),
    'positive',(SELECT count(*) FROM public.ediel_messages a JOIN public.ediel_messages m ON m.id=a.related_message_id WHERE a.direction='outbound' AND a.message_family='APERAK' AND a.ack_outcome='positive' AND encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')=${literal(payloadHash)}),
    'companyReceipts',(SELECT count(*) FROM gridex_received_sources.structural_object_apply_receipts WHERE company_id=${literal(f.companyId)}),
    'companyPositive',(SELECT count(*) FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND direction='outbound' AND message_family='APERAK' AND ack_outcome='positive'))`)
  const before=scope()
  expect(before).toMatchObject({mails:[],sources:[],receipts:0,positive:0})
  // The only accepted refusal is the explicit wrong-legal-receiver tenant
  // refusal: receive()'s tenant assertion sees no company. Any successful
  // reception, other assertion, network/permission or DB error fails the case.
  const boundary:ReceiveBoundary={}
  const refused=await receive(f,swapped,boundary).then(()=>null,(error:unknown)=>error)
  const assertion=refused as {actual?:unknown;expected?:unknown}|null
  expect(refused instanceof Error&&refused.name==='AssertionError'&&assertion!.actual===null&&assertion!.expected===f.companyId,String(refused)).toBe(true)
  const mails=scope().mails
  expect(mails).toHaveLength(1)
  // The ORIGINAL receive() resolution (not a re-run) is the asserted refusal,
  // bound to the exact sent bytes and the mailbox row that received them.
  const tenant=boundary.tenant!
  expect(tenant,'receive() recorded no tenant resolution').toBeDefined()
  expect(boundary.wireHash).toBe(payloadHash)
  expect(boundary).toMatchObject({mailboxId:mails[0].mailbox,inboundEmailMessageId:mails[0].id})
  expect(['held','unassigned','unresolved','unavailable'],JSON.stringify(tenant)).not.toContain(tenant.status)
  // Parsed identities come from the swapped wire itself: legal receiver (DO) is
  // the grid owner, the technical UNB recipient is still this supplier.
  const parsedControl=parseEdifactPayload(change.wire)
  expect(tenant).toMatchObject({status:'ambiguous',companyId:null,marketActorEdielId:f.receiver,receiverEdielId:f.sender,
    reasons:['Juridisk mottagare, teknisk transportidentitet och tenantkontext är inte entydigt verifierade; inga lokala objektfel skapas.']})
  // Ambiguous here means exactly: no verified legal identity for DO, while the
  // mailbox tenant hint is ours (conflict) — not an incomplete identity read.
  expect(tenant.evidence.filter(e=>e.source==='verified_legal_identity')).toEqual([])
  expect(tenant.candidates.filter(Boolean)).toEqual([])
  // Unswapped control through the same resolver and mailbox resolves to us.
  const control=await resolveTenantForInboundEdiel({mailboxCompanyId:f.companyId,mailboxId:mails[0].mailbox,environment:'test',parsed:parsedControl})
  expect(control).toMatchObject({status:'resolved',companyId:f.companyId,marketActorEdielId:f.sender,receiverEdielId:f.sender,source:'verified_legal_identity'})
  const refusalLayer=`inbound_tenant_resolution:${tenant.status}`
  const after=scope()
  // Every branch: zero structural receipts, zero positive APERAK and no final
  // plan for this scope, and no company-wide receipt/positive ACK delta.
  expect(after.receipts).toBe(0);expect(after.positive).toBe(0)
  expect(after.companyReceipts).toBe(before.companyReceipts);expect(after.companyPositive).toBe(before.companyPositive)
  for(const source of after.sources){
    expect(effects(f,source.id).receipts).toEqual([])
    expect(await readReceivedProdatFinalResponsePlan({companyId:f.companyId,sourceMessageId:source.id,rawPayload:swapped})).toBeNull()
  }
  expect(after.sources).toEqual([])
  process.stdout.write(`AT-Z10M party-swap refusal layer: ${refusalLayer}\n`)
})

// masterplan: AT-Z10M-SUPPLIER — readings across the change boundary: the grid
// owner's received UTILTS E66 register readings (QTY+220, RFF+AES/MG) pass the
// real inbound processor. The old meter's final reading (interval ending at the
// Z10 change minute) binds to the accepted Z04 baseline version, the new
// meter's start reading (interval starting at it) binds to the Z10 version, and
// a new-meter reading dated before the boundary obtains no effect or positive ACK.
function readingWire(f:Fixture,changeMinute:string,side:'old'|'new',meter:string,registers:readonly string[]){
  const at=(minute:string,days:number)=>{const d=new Date(Date.UTC(+minute.slice(0,4),+minute.slice(4,6)-1,+minute.slice(6,8)+days));return d.toISOString().slice(0,10).replaceAll('-','')+'0000'}
  const start=side==='old'?at(changeMinute,-1):changeMinute,end=side==='old'?changeMinute:at(changeMinute,1)
  const document='DOC-'+randomUUID().replaceAll('-','').slice(0,28),transaction='READ-'+randomUUID().replaceAll('-','').slice(0,28)
  const interchange=randomUUID().replaceAll('-','').slice(0,14)
  const readings=registers.flatMap((register,index)=>[
    `SEQ++${index*2+1}'`,`RFF+AES:${register}'`,`RFF+MG:${meter}'`,`QTY+220:${side==='old'?10000+index:20+index}'`,`DTM+597:${start}:203'`,"CCI+++E22::260'","CAV+E27::260'",
    `SEQ++${index*2+2}'`,`RFF+AES:${register}'`,`QTY+220:${side==='old'?10500+index:520+index}'`,`DTM+597:${end}:203'`,"CCI+++E22::260'","CAV+E27::260'"])
  const interchangeTime=`${end.slice(2,8)}:${end.slice(8)}`
  const lines=["UNA:+.? '",`UNB+UNOC:3+${f.receiver}:ZZ+${f.sender}:ZZ+${interchangeTime}+${interchange}++23-DDQ-E66-T++1++1'`,"UNH+1+UTILTS:D:02B:UN:E5SE5A'",`BGM+E66::260+${document}+9+AB'`,
    `DTM+137:${end}:203'`,"DTM+735:?+0100:406'","MKS+23+E02::260'",`NAD+MS+${f.receiver}:SVK:260'`,`NAD+MR+${f.sender}:SVK:260'`,"NAD+DDQ'",`IDE+24+${transaction}'`,
    `LOC+172+${f.external}::9'`,`LOC+239+${f.gridAreaCode}:SVK:260'`,"LIN+++8716867000030:::9'",`DTM+324:${start}${end}:719'`,`DTM+597:${end}:203'`,"DTM+354:1:804'","STS+7++E64::260'","MEA+AAZ++KWH'","CCI+++E12::260'","CAV+E17::260'",
    ...readings,`SEQ++${registers.length*2+1}'`,`QTY+136:${500*registers.length}'`]
  return {wire:[...lines,`UNT+${lines.length-1}+1'`,`UNZ+1+${interchange}'`].join('\n'),transaction,document,start,end}
}

async function receiveUtilts(f:Fixture,wire:string){
  registerUtiltsIssuer(sql,literal,f.receiver,f.reviewer.id)
  const mail=await seedOriginalMailboxNative(sql,literal,{companyId:f.companyId,environment:'test',raw:wire,smtpFrom:'synthetic@example.invalid'})
  const match=await matchMeteringPointForInbound({companyId:f.companyId,parsed:mail.parsed,inboundEmailMessageId:mail.inboundEmailMessageId,parseResultId:mail.parseResultId})
  const tenant=await resolveTenantForInboundEdiel({mailboxCompanyId:f.companyId,mailboxId:mail.mailboxId,environment:'test',parsed:mail.parsed})
  expect(tenant.companyId).toBe(f.companyId)
  const sourceId=await createInboundEdielMessage({companyId:f.companyId,actorUserId:f.reviewer.id,environment:'test',
    inboundEmailMessageId:mail.inboundEmailMessageId,parseResultId:mail.parseResultId,parsed:mail.parsed,meteringPointMatch:match,tenantResolution:tenant.shared})
  expect(sourceId).toMatch(/^[a-f0-9-]{36}$/)
  const source=await getEdielMessageById(sourceId!)
  if(!source)throw Error('native_e66_source_missing')
  const physical=tokenizeEdifact(source.raw_payload!)
  const header=physical.segments.slice(0,physical.segments.findIndex(segment=>segment.tag==='SEQ'))
  const dtm=(qualifier:string)=>segmentComposite(header.find(segment=>segment.tag==='DTM'
    &&segmentComposite(segment,1,physical.una)[0]===qualifier),1,physical.una)
  const timezone=parseEdifactTimezoneOffsetFromComponents(dtm('735'))
  const registration=dtm('597')
  const [transaction]=parseUtilts(source.raw_payload!).transactions
  const registeredAt=localEdifactDateTimeToUtc(transaction?.registrationTime,timezone)
  expect(registration[2]).toBe('203')
  expect(timezone?.offsetMinutes).toBe(60)
  expect(Date.parse(registeredAt??'')).toBeLessThanOrEqual(Date.parse(source.message_received_at!))
  expect(source.execution_context_snapshot).toMatchObject({receivedUtiltsContext:{
    contextOrigin:'database_insert',sourceMessageId:sourceId,payloadHash:mail.sourcePayloadHash,
  }})
  expect(resolveAuthoritativeEdielGuide({family:'UTILTS',referenceDate:canonicalAdmissionDate(source)}).guideRevision).toBe('25-A-5')
  seedUtiltsIssuerHistoryGround(sql,literal,sourceId!,f.reviewer.id)
  await processInboundEdielMessage({actorUserId:f.reviewer.id,edielMessageId:sourceId!})
  return sourceId!
}

// Read globally by immutable source: a wrong company attribution must not
// disappear behind an own-company filter or a company-equality JOIN.
const readingState=(_f:Fixture,source:string)=>sql<{message:{status:string;code:string;company:string;environment:string;structure:{comparisons?:{transactionId:string;status:string;codes:string[];selected:{sourceMessageId:string;meterNumber:string;registerIds:string[]}[]}[]}|null};
  dispositions:Record<string,unknown>[];series:Record<string,unknown>[];contracts:Record<string,unknown>[];
  meterValues:Record<string,unknown>[];normalizedValues:Record<string,unknown>[];billing:Record<string,unknown>[];
  values:{id:string;series:string;company:string;quantity:string|null;qualifier:string;reading_at:string;observation:string|null;metadata:Record<string,unknown>}[];
  acks:{id:string;family:string;code:string;outcome:string;wire:string;company:string;environment:string;source:string;operation:string}[];
  outbox:{id:string;message:string;source:string;company:string;environment:string;hash:string}[]}>(`SELECT jsonb_build_object(
  'message',(SELECT jsonb_build_object('status',status,'code',message_code,'company',company_id,'environment',environment,'structure',parsed_payload#>'{normalizedMeteringPayload,receivedStructureQualification}') FROM public.ediel_messages WHERE id=${literal(source)}),
  'dispositions',(SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.id),'[]') FROM public.ediel_ack_transaction_results d WHERE source_message_id=${literal(source)}),
  'series',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]') FROM public.meter_reading_series s WHERE source_ediel_message_id=${literal(source)}),
  'contracts',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.series_id),'[]') FROM gridex_utilts_binding.contracts c WHERE source_message_id=${literal(source)}),
  'values',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.reading_at,v.id),'[]') FROM (SELECT v.id,v.series_id AS series,v.company_id AS company,v.quantity::text AS quantity,v.qualifier,v.reading_at,v.observation_id AS observation,v.metadata FROM public.meter_reading_values v WHERE v.series_id IN(SELECT id FROM public.meter_reading_series WHERE source_ediel_message_id=${literal(source)})) v),
  'meterValues',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.id),'[]') FROM public.metering_values v WHERE source_message_id=${literal(source)} OR source_ediel_message_id=${literal(source)}),
  'normalizedValues',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.id),'[]') FROM public.normalized_metering_values v WHERE source_message_id=${literal(source)}),
  'billing',(SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.id),'[]') FROM public.billing_underlays b WHERE payload->>'edielMessageId'=${literal(source)}),
  'acks',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'family',message_family,'code',message_code,'outcome',ack_outcome,'wire',raw_payload,'company',company_id,'environment',environment,'source',related_message_id,'operation',source_operation_id) ORDER BY id),'[]') FROM public.ediel_messages WHERE related_message_id=${literal(source)} AND direction='outbound'),
  'outbox',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'message',ediel_message_id,'source',source_message_id,'company',company_id,'environment',environment,'hash',immutable_payload_hash) ORDER BY id),'[]') FROM public.ediel_outbox WHERE source_message_id=${literal(source)} OR ediel_message_id IN(SELECT id FROM public.ediel_messages WHERE related_message_id=${literal(source)} AND direction='outbound')))`)

// Also detect unlinked own-tenant sink writes/mutations; accepted siblings are
// present before the negative reception and must stay byte-for-byte unchanged.
const readingSinks=(f:Fixture)=>sql(`SELECT jsonb_build_object(
  'series',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]') FROM public.meter_reading_series s WHERE company_id=${literal(f.companyId)}),
  'values',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.id),'[]') FROM public.meter_reading_values v WHERE company_id=${literal(f.companyId)}),
  'contracts',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.series_id),'[]') FROM gridex_utilts_binding.contracts c WHERE company_id=${literal(f.companyId)}),
  'meterValues',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.id),'[]') FROM public.metering_values v WHERE company_id=${literal(f.companyId)}),
  'normalizedValues',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.id),'[]') FROM public.normalized_metering_values v WHERE company_id=${literal(f.companyId)}),
  'billing',(SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.id),'[]') FROM public.billing_underlays b WHERE company_id=${literal(f.companyId)}))`)

it('UTILTS readings bind the old meter to the Z04 baseline and the new meter to the Z10 version across the change minute',async()=>{
  // Admit Z10 prospectively. Only the protected run has a disposable clock
  // that can complete both reporting periods before actual mailbox reception.
  const hosted=completedReadingHostedSuite('z10m')
  const f=await fixture()
  const change=changeWire(f),z10=await receive(f,change.wire)
  expect(await reviewReceivedStructuralSource({companyId:f.companyId,environment:'test',sourceMessageId:z10.sourceId,
    reviewerUserId:f.reviewer.id,confirmedOriginal:true,replacesSourceMessageId:null})).toMatchObject({status:'recorded',sourceDisposition:'accepted'})
  const cases=sql<{id:string}[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',id)),'[]') FROM public.ediel_inbound_cases WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(z10.sourceId)}`)
  expect(cases).toHaveLength(1)
  expect(await approveEdielInboundCase({companyId:f.companyId,actorUserId:f.reviewer.id,caseId:cases[0].id})).toMatchObject({status:'applied'})
  const structureEffectiveAt=prodatMarketMinuteToUtc(change.minute)
  if(!structureEffectiveAt)throw Error('z10m_native_exact_effective_minute_required')
  const committed=effects(f,z10.sourceId)
  expect(committed.receipts).toHaveLength(1)
  const effect=committed.receipts[0].effect as {effectiveAt:string}
  expect(Date.parse(effect.effectiveAt)).toBe(Date.parse(structureEffectiveAt))
  if(!hosted)return
  // The Z10 is fully acknowledged; the fixture's disposable ACK profiles now
  // carries the received E66 application reference (as setOwnAckApplication in
  // the Z14 suite). No ACK authority/readiness is seeded.
  expect(sql(`WITH u AS (UPDATE public.ediel_route_profiles SET application_reference='23-DDQ-E66-T' WHERE company_id=${literal(f.companyId)} AND application_reference='23-DDQ-PRODAT' RETURNING id) SELECT to_jsonb(count(*)) FROM u`)).toBeGreaterThan(0)
  const bound=(state:ReturnType<typeof readingState>)=>(state.message.structure?.comparisons??[]).map(c=>({status:c.status,codes:c.codes,
    selected:c.selected.map(v=>({source:v.sourceMessageId,meter:v.meterNumber,registers:v.registerIds}))}))
  const positive=(state:ReturnType<typeof readingState>)=>state.acks.filter(ack=>ack.family==='APERAK'&&ack.outcome==='positive')
  const readings=(state:ReturnType<typeof readingState>)=>state.values.filter(v=>v.qualifier==='220').map(v=>[v.observation,v.quantity]).sort()
  // (1) Old meter: interval ending exactly at the Z10 change minute; its final
  // reading is the old meter's last stand and binds to the Z04 baseline version.
  const old=readingWire(f,change.minute,'old','METER-1',['101'])
  const fresh=readingWire(f,change.minute,'new','NEW-METER',['201','202'])
  const early=readingWire(f,change.minute,'old','NEW-METER',['201','202'])
  const finishPhase=await enterCompletedReadingHostedPhase('z10m',{
    supply:f,structuralSourceId:z10.sourceId,structureEffectiveAt,actor:f.reviewer,wires:[old.wire,fresh.wire,early.wire],
  })
  const oldSource=await receiveUtilts(f,old.wire),oldState=readingState(f,oldSource)
  expect(bound(oldState)).toEqual([{status:'matched',codes:[],selected:[{source:f.source,meter:'METER-1',registers:['101']}]}])
  expect(oldState.dispositions).toMatchObject([{source_transaction_id:old.transaction,disposition:'accepted',persistence_status:'persisted',final_response_type:'positive_aperak'}])
  expect(readings(oldState)).toEqual([['1','10000'],['2','10500']])
  expect(positive(oldState)).toHaveLength(1)
  expect(oldState.dispositions[0]).toMatchObject({response_message_id:positive(oldState)[0].id,persisted_series_id:oldState.values[0].series})
  expect(positive(oldState)[0].wire).toContain(`RFF+ACW:${old.transaction}'`);expect(positive(oldState)[0].wire).toContain(`+${old.document}'`)
  // (2) New meter: interval starting at the change minute, both new registers;
  // its start readings bind to the Z10 version, never to the baseline.
  const newSource=await receiveUtilts(f,fresh.wire),newState=readingState(f,newSource)
  expect(bound(newState)).toEqual([{status:'matched',codes:[],selected:[{source:z10.sourceId,meter:'NEW-METER',registers:['201','202']}]}])
  expect(newState.dispositions).toMatchObject([{source_transaction_id:fresh.transaction,disposition:'accepted',persistence_status:'persisted',final_response_type:'positive_aperak'}])
  expect(readings(newState)).toEqual([['1','20'],['2','520'],['3','21'],['4','521']])
  expect(positive(newState)).toHaveLength(1)
  expect(newState.dispositions[0]).toMatchObject({response_message_id:positive(newState)[0].id})
  expect(positive(newState)[0].wire).toContain(`RFF+ACW:${fresh.transaction}'`);expect(positive(newState)[0].wire).toContain(`+${fresh.document}'`)
  expect(newState.values[0].series).not.toBe(oldState.values[0].series)
  // (3) First receive: E61/E62 produce their physical persisted negative
  // ERR/TN response after #789. No post-failure repair or second receive may
  // qualify the first receive; legitimate diagnostic binding receipts remain.
  const beforeNegative=readingSinks(f)
  const earlySource=await receiveUtilts(f,early.wire),earlyState=readingState(f,earlySource)
  expect(bound(earlyState)).toEqual([{status:'mismatch',codes:['E61','E62'],selected:[{source:f.source,meter:'METER-1',registers:['101']}]}])
  expect(earlyState.message).toMatchObject({company:f.companyId,environment:'test',code:'E66'})
  expect(earlyState.acks.filter(ack=>ack.family==='CONTRL')).toHaveLength(1)
  expect(earlyState.acks.filter(ack=>ack.family==='APERAK')).toEqual([])
  const errors=earlyState.acks.filter(ack=>ack.family==='UTILTS_ERR')
  expect(errors).toHaveLength(1)
  const err=errors[0]
  expect(earlyState.acks.filter(ack=>ack.family!=='CONTRL')).toEqual([err])
  expect(err).toMatchObject({family:'UTILTS_ERR',code:'ERR',outcome:'negative',company:f.companyId,environment:'test',source:earlySource,
    operation:`ediel_ack:${earlySource}:UTILTS_ERR:${early.transaction}`})
  expect(earlyState.dispositions).toHaveLength(1)
  expect(earlyState.dispositions[0]).toMatchObject({company_id:f.companyId,environment:'test',source_message_id:earlySource,
    source_transaction_id:early.transaction,disposition:'processability_rejected',
    issue_codes:['UTILTS_RECEIVED_STRUCTURE_E61','UTILTS_RECEIVED_STRUCTURE_E62'],persistence_status:'not_applicable',persisted_series_id:null,
    planned_response_type:'utilts_err',final_response_type:'utilts_err',response_message_id:err.id,finalized_at:expect.any(String)})
  for(const rows of [earlyState.series,earlyState.values,earlyState.contracts,earlyState.meterValues,earlyState.normalizedValues,earlyState.billing])expect(rows).toEqual([])
  expect(readingSinks(f)).toEqual(beforeNegative)
  expect(validateEdifactEnvelope(err.wire).ok).toBe(true)
  expect(readPhysicalAckSourceCorrelation({id:err.id,company_id:err.company,environment:err.environment,
    direction:'outbound',message_family:err.family,raw_payload:err.wire})).toMatchObject({classification:{family:'UTILTS_ERR',outcome:'negative',code:'ERR'},scope:'transaction',acknowledgedReferences:[early.transaction,early.transaction]})
  const sourceWire=tokenizeEdifact(early.wire),errorWire=tokenizeEdifact(err.wire)
  const element=(wire:typeof sourceWire,tag:string,index:number)=>segmentComposite(wire.segments.find(t=>t.tag===tag),index,wire.una)
  const legal=(wire:typeof sourceWire,role:string)=>wire.segments.filter(t=>t.tag==='NAD'&&segmentComposite(t,1,wire.una)[0]===role).map(t=>segmentComposite(t,2,wire.una))
  expect(element(errorWire,'UNB',2)).toEqual(element(sourceWire,'UNB',3))
  expect(element(errorWire,'UNB',3)).toEqual(element(sourceWire,'UNB',2))
  expect(element(errorWire,'UNB',7)).toEqual(element(sourceWire,'UNB',7))
  expect(element(errorWire,'UNB',11)).toEqual(element(sourceWire,'UNB',11))
  expect(legal(errorWire,'MS')).toEqual(legal(sourceWire,'MR'));expect(legal(errorWire,'MR')).toEqual(legal(sourceWire,'MS'))
  const ownIdes=errorWire.segments.filter(t=>t.tag==='IDE').map(t=>segmentComposite(t,2,errorWire.una)[0])
  expect(ownIdes).toHaveLength(2);expect(new Set(ownIdes).size).toBe(2);expect(ownIdes).not.toContain(early.transaction)
  const codes=errorWire.segments.filter(t=>t.tag==='STS'&&segmentComposite(t,1,errorWire.una)[0]==='E01').map(t=>[segmentComposite(t,1,errorWire.una),segmentComposite(t,2,errorWire.una),segmentComposite(t,3,errorWire.una)])
  expect(codes).toEqual([[['E01','','260'],['41'],['E61','','260']],[['E01','','260'],['41'],['E62','','260']]])
  const refs=errorWire.segments.filter(t=>t.tag==='RFF').map(t=>segmentComposite(t,1,errorWire.una))
  expect(refs.filter(c=>c[0]==='TN')).toEqual([['TN',early.transaction],['TN',early.transaction]])
  expect(refs.filter(c=>c[0]==='E66')).toEqual([['E66',early.document],['E66',early.document]])
  // Persisted ERR is the requirement here; neither a send nor a new outbox row
  // is assumed. Any existing outbox row must own its exact immutable ACK.
  for(const row of earlyState.outbox){
    const ack=earlyState.acks.find(a=>a.id===row.message)
    expect(ack).toBeDefined();expect(row).toMatchObject({company:f.companyId,environment:'test',source:earlySource,
      hash:createHash('sha256').update(ack!.wire,'utf8').digest('hex')})
  }
  expect(new Set(earlyState.outbox.map(row=>row.message)).size).toBe(earlyState.outbox.length)
  // Replay only after the first persisted ERR passed every assertion.
  await processInboundEdielMessage({actorUserId:f.reviewer.id,edielMessageId:earlySource})
  const replay=readingState(f,earlySource)
  expect(replay.dispositions).toEqual(earlyState.dispositions);expect(replay.acks).toEqual(earlyState.acks);expect(replay.outbox).toEqual(earlyState.outbox)
  for(const rows of [replay.series,replay.values,replay.contracts,replay.meterValues,replay.normalizedValues,replay.billing])expect(rows).toEqual([])
  expect(readingSinks(f)).toEqual(beforeNegative)
  // Earlier old-meter values and both bound readings are unchanged afterwards.
  expect(readingState(f,oldSource)).toEqual(oldState)
  expect(readingState(f,newSource)).toEqual(newState)
  finishPhase([{id:oldSource,outcome:'persisted'},{id:newSource,outcome:'persisted'},{id:earlySource,outcome:'structural_err'}])
})
