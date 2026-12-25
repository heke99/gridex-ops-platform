// Shared native chain: ordinary L start or explicit bilateral H proof, authenticated national
// legal original, independent review, mandate and real Z08 H rescission original.
// Test files keep their own hoisted mocks (provider, session) and pass them in.
import {beforeEach,expect,vi,type Mock} from 'vitest'
import {createHash,createHmac,randomUUID} from 'node:crypto'
import {createClient,type SupabaseClient} from '@supabase/supabase-js'

import {acceptOrdinaryStart} from './ediel-z05-independent-end-native-fixture'
import {type NormalSwitchStageNativeFixture,nativeActorRoleSql,seedNormalSwitchNativeFixture,nativeSql as sql,literal} from './ediel-normal-switch-native-fixture'
import {createBilateralProdatGroundNativeFixture} from './ediel-bilateral-prodat-profile-native-fixture'
import {archiveBilateralProdatGround,reviewBilateralProdatGround} from '@/lib/ediel/production/bilateralProdatProfileIntake'
import {prepareAndQueueEdielZ03} from '@/lib/ediel/flows/prodatSwitch'
import {readAcceptedEdielTransportProjection} from '@/lib/ediel/transport/acceptedProjection'
import {assertHistoricalHScope,assertHistoricalH} from './ediel-historical-h-original'


import {getEdielMessageById} from '@/lib/ediel/db'
import {supabaseService} from '@/lib/supabase/service'

import {guideOrderedFixtureBody} from '../../__tests__/helpers/prodatGuideOrderedFixture'
import {line,qty,common,characteristic,type Parts} from '../../__tests__/fixtures/prodat-register'
import {seedOriginalMailboxNative} from './originalMailboxNative'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {segmentComposite,segmentElementCount,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {originalAckPartyIdentities,originalAckLegalNadSegment} from '@/lib/ediel/core/originalAckPartyIdentities'
import {prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups'
import {prodatRegisterReadingState} from '@/lib/ediel/prodat/prodatRegisterReadings'
import {readSourceQualifiedProdatBilateralCapability} from '@/lib/ediel/core/prodatBilateralSourceCapability'
import {qualifyPersistedBilateralProdatOutboundOriginal,readSourceQualifiedBilateralProdatOutboundOriginal} from '@/lib/ediel/production/bilateralProdatOutboundDraft'
import {matchMeteringPointForInbound,matchOutboundRequestForInbound} from '@/lib/inbound-mail/inboundMatcher'
import {inboundLegalReceiverEdielId,resolveInboundTenantFromIdentifiers} from '@/lib/ediel/tenant/resolveInboundTenant'
import {createInboundEdielMessage} from '@/lib/inbound-mail/inboundStatusUpdater'
import {assertEdielSmtpReadiness} from '@/lib/ediel/mailReadiness'
import {processInboundEdielMessage} from '@/lib/ediel/flows/inboundProcessing'
import {resolveCanonicalRuntimeDecisionWithRegistry} from '@/lib/ediel/core/runtimeDecision'


import {prepareAndQueueSupplyRescissionZ08} from '@/lib/ediel/flows/prodatSupplyRescission'
import {recordDisconnectionReview} from '@/lib/customer-legal/disconnectionReview'
import {currentStockholmCalendarDate,stockholmDateForInstant} from '@/lib/time/stockholm'
import {readSupplyRescissionScope,archiveSupplyRescission,reviewSupplyRescission} from '@/lib/ediel/production/supplyRescissionIntake'

/** One observed database clock supplies this disposable national fixture.
 * Completion is a declared synthetic legal prerequisite, not measured legal proof.
 * Ediel market minutes use fixed UTC+1, including during Stockholm DST. */
export type NationalRescissionFixturePlan=Readonly<{
 observedAt:string;effectiveAt:string;issuedAt:string;completedAt:string;endWireMinute:string;endDate:string
}>
export function nationalRescissionFixturePlan(databaseClock:string):NationalRescissionFixturePlan{
 const observed=Date.parse(databaseClock)
 if(!Number.isFinite(observed))throw Error('national_native_database_clock_required')
 // NY.25, T17: the supply ends at 00.00 market time on the day after the rescission day.
 const effective=Date.parse(`${stockholmDateForInstant(new Date(observed))}T23:00:00.000Z`),market=new Date(effective+3600000).toISOString()
 return Object.freeze({observedAt:new Date(observed).toISOString(),effectiveAt:new Date(effective).toISOString(),
  issuedAt:new Date(observed).toISOString(),completedAt:new Date(Math.floor(observed/60000)*60000-1000).toISOString(),
  endWireMinute:market.slice(0,16).replace(/[-T:]/g,''),endDate:market.slice(0,10)})
}

/** The plan rounds down to a minute, and the product counts exactly 00:00 as the day before. A test that starts
 * within two minutes of midnight could therefore see two different days. Returns how long to wait until two
 * minutes past midnight, for the market day (fixed UTC+1) and for the Swedish calendar day. Zero otherwise. */
const MIDNIGHT_MARGIN_MS=120000,realTimeout=globalThis.setTimeout
export function nationalRescissionMidnightWait(databaseClock:string):number{
 const observed=Date.parse(databaseClock)
 if(!Number.isFinite(observed))throw Error('national_native_database_clock_required')
 const days=[(at:number)=>new Date(at+3600000).toISOString().slice(0,10),(at:number)=>stockholmDateForInstant(new Date(at))]
 return Math.max(...days.map(day=>{
  if(day(observed-MIDNIGHT_MARGIN_MS)===day(observed+MIDNIGHT_MARGIN_MS))return 0
  // Every midnight falls on a whole hour in UTC, so the nearest hour is the boundary.
  return Math.round(observed/3600000)*3600000+MIDNIGHT_MARGIN_MS-observed
 }))
}

// A matching consumer notice is necessary but does not independently prove
// payment demand or simultaneous dispatch. The private case must stay held.
function declareNationalRescissionSocialServicesNotice(f:{companyId:string;customerId:string;contractId:string;pointId:string}){
 sql(`INSERT INTO public.customer_legal_records(company_id,customer_id,contract_id,metering_point_id,kind,occurred_on,details,legal_basis) VALUES(${literal(f.companyId)},${literal(f.customerId)},${literal(f.contractId)},${literal(f.pointId)},'social_services_notice',(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date,jsonb_build_object('municipalityCode','0180','paymentDemandReference','SYNTHETIC PAYMENT DEMAND','paymentDemandSentOn',(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date,'protectedCustomer',false,'chosenMeasure','avbrott'),'SFS 2026:1281 16 kap. 3 § (synthetic native prerequisite)')`)
}

// SV.07, NY.47: from 2027-01-01 Z08H is sent on the day the company rescinded the contract, so the contract
// needs its registered termination: a rescission of consumption with the disconnection question answered.
export function registerNationalRescissionTermination(f:{companyId:string;customerId:string;contractId:string;pointId:string;actorUserId:string},plan:NationalRescissionFixturePlan){
 sql(`INSERT INTO public.customer_contract_events(company_id,customer_contract_id,customer_id,event_type,happened_at,actor_user_id,metadata) VALUES(${literal(f.companyId)},${literal(f.contractId)},${literal(f.customerId)},'supplier_termination_withdrawal',${literal(plan.observedAt)},${literal(f.actorUserId)},jsonb_build_object('termination_kind','rescission','disconnectionRequested',false,'supplyEndOn',${literal(plan.endDate)},'ground','SYNTHETIC NATIONAL RESCISSION GROUND','energyDirection','consumption','meteringPointId',${literal(f.pointId)}))`)
}

// C01/C05 (Ellag 9 kap. 23 c §, Elmarknadslag 12 kap. 25 §) apply to every electricity user, business
// customers included: Z08H needs the documented same-day review of complaints and out-of-court dispute
// resolution for the action day, with an explicit 'proceed'. Recorded through the production writer
// (gridex_record_customer_disconnection_review_v1) by a separate reviewer holding the route's
// permissions (contracts.write, customers.read), for the period's own contract and point, after the
// fixture's last case and invoice event and before queueing. Private customers keep their notice.
export async function recordNationalRescissionReview(f:{companyId:string;customerId:string;contractId:string;pointId:string;periodId:string},
 effectiveAt:string,reviewer:string){
 const period=sql<{customerId:string;contractId:string;pointId:string}>(`SELECT jsonb_build_object('customerId',customer_id,'contractId',coalesce(customer_contract_id,contract_id),'pointId',metering_point_id) FROM public.customer_supply_periods WHERE company_id=${literal(f.companyId)} AND id=${literal(f.periodId)}`)
 expect(period).toEqual({customerId:f.customerId,contractId:f.contractId,pointId:f.pointId})
 const reviewId=await recordDisconnectionReview({companyId:f.companyId,customerId:f.customerId,contractId:f.contractId,meteringPointId:f.pointId,
  matter:'SYNTHETIC NATIONAL RESCISSION GROUND',actionOn:stockholmDateForInstant(effectiveAt),assessedOn:currentStockholmCalendarDate(),
  source:'SYNTHETIC native review of complaint register and out-of-court dispute resolution; not a real legal assessment',
  applicableLawReviewed:true,complaint:'none',resolution:'none',decision:'proceed',actorUserId:reviewer})
 expect(sql(`SELECT jsonb_build_object('reviewer',created_by,'decision',decision,'open',superseded_at IS NULL,'rule',action_rule) FROM public.customer_disconnection_reviews WHERE company_id=${literal(f.companyId)} AND id=${literal(reviewId)}`))
  .toEqual({reviewer,decision:'proceed',open:true,rule:stockholmDateForInstant(effectiveAt)<'2027-01-01'?'C01':'C05'})
 return reviewId
}

// Only the prospective reply route is shared. Each original and each ACK
// still comes from its own company, grid owner and production message owner.
export function seedSupplyAckRoute(
 f:Pick<NormalSwitchStageNativeFixture,'companyId'|'gridId'|'sender'|'receiver'>,
 original:Pick<import('@/lib/ediel/types').EdielMessageRow,'company_id'|'environment'|'direction'|'message_code'|'raw_payload'>
){
 expect(original).toMatchObject({company_id:f.companyId,environment:'test',direction:'outbound',message_code:'Z03'})
 const envelope=EdifactEnvelopeCodec.decode(original.raw_payload!)
 expect(envelope).toMatchObject({sender:f.sender,receiver:f.receiver,applicationReference:'23-DDQ-PRODAT'})
 const routeId=randomUUID(),profileId=randomUUID(),smtp=assertEdielSmtpReadiness()
 // Only prospective GIVEN routing. The production parser/birth chooses source
 // custody and the current profile; no canonical source/catalog INSERT occurs.
 sql(`INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email)
  VALUES(${literal(routeId)},${literal(f.companyId)},'Synthetic supply ACK route','ediel_ack',${literal(f.gridId)},'bilateral_test','ediel',true,'recipient@example.invalid');
  INSERT INTO public.ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,
   sender_ediel_id,receiver_ediel_id,sender_sub_address,receiver_sub_address,application_reference,is_enabled,is_active,transport_security_mode,
   smtp_to,receiver_email,mailbox,smtp_host,smtp_port)
  VALUES(${literal(profileId)},${literal(f.companyId)},${literal(routeId)},'Synthetic supply ACK profile','test','edifact','edifact',
   ${literal(envelope.sender)},${literal(envelope.receiver)},${literal(envelope.senderSubAddress)},${literal(envelope.receiverSubAddress)},
   ${literal(envelope.applicationReference)},true,true,'unencrypted','recipient@example.invalid','recipient@example.invalid',
   ${literal(smtp.from)},${literal(smtp.host)},${literal(smtp.port)});`)
 return smtp
}

type TestSmtp={send:Mock;createTransport:()=>{sendMail:Mock}}
// r4456: AV05. H-originalet skrivs och sänds av dagens kod, med en granskad syntetisk överenskommelse.
export function currentHFixture(smtp:TestSmtp) {
  type HScope = Pick<NormalSwitchStageNativeFixture,'companyId'|'actorUserId'|'routeId'|'switchId'>
  async function queuedOriginal(f:HScope) {
    expect(process.env.NEXT_PUBLIC_SUPABASE_URL).toBe('http://127.0.0.1:54321')
    const original = await prepareAndQueueEdielZ03({actorUserId:f.actorUserId, switchRequestId:f.switchId,
      communicationRouteId:f.routeId, environment:'test'})
    assertHistoricalHScope(f,original)
    return original
  }

  async function acceptedOriginal(f:HScope,original:Awaited<ReturnType<typeof queuedOriginal>>) {
    assertHistoricalHScope(f,original)
    expect(process.env.NEXT_PUBLIC_SUPABASE_URL).toBe('http://127.0.0.1:54321')
    const transport = await import('@/lib/ediel/transport')
    expect(process.env.EDIEL_SMTP_HOST).toBe('smtp.example.invalid')
    expect((await import('nodemailer')).default.createTransport).toBe(smtp.createTransport)
    const calls=smtp.send.mock.calls.length
    const result=await transport.sendEdielMessageViaSmtp(original,{actorUserId:f.actorUserId,smtpMimeMode:'nodemailer-attachment'})
    expect(smtp.send).toHaveBeenCalledTimes(calls+1)
    expect(result.accepted).toEqual(['recipient@example.invalid'])
    expect(result.rejected).toEqual([])
    expect(result.messageId).toMatch(/^<synthetic-/)
    // Re-read through current, tenant-scoped ports.
    const current=await getEdielMessageById(original.id,{companyId:f.companyId})
    const accepted=await readAcceptedEdielTransportProjection({companyId:f.companyId,actorUserId:f.actorUserId,
      messageId:original.id,environment:'test'})
    assertHistoricalH(f,original,current,accepted)
    expect(accepted?.providerReceipt.messageId).toBe(result.messageId)
    expect(await readSourceQualifiedBilateralProdatOutboundOriginal(current!,f.actorUserId)).toMatchObject({
      companyId:f.companyId,environment:'test',messageCode:'Z03',payloadHash:createHash('sha256').update(original.raw_payload!).digest('hex'),
      objects:[expect.objectContaining({process:'normal_start_h'})]})
    return result
  }
  return {queuedOriginal,acceptedOriginal}
}

export function nationalRescissionNativeChain(deps:{provider:Mock;createTransport?:TestSmtp['createTransport'];sourceSession:{client:SupabaseClient|null};customerName?:string}){
 const {provider,sourceSession}=deps
 // Each test has at most two minutes. Waiting before the test keeps the whole test on one day.
 beforeEach(async()=>{
  const wait=nationalRescissionMidnightWait(sql<string>('SELECT to_jsonb(clock_timestamp())'))
  if(wait>0)await new Promise(resolve=>realTimeout(resolve,wait))
 },300000)
async function stage(requestedStartDate='2026-10-15',customerType:'private'|'business'='private'){const f=await seedNormalSwitchNativeFixture({requestedStartDate,deferOriginal:true,initialSubtype:'H',customerName:deps.customerName,customerType});sql(`INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,effect,is_active,status) SELECT ${literal(f.actorUserId)},${literal(f.companyId)},id,key,'allow',true,'active' FROM public.permissions WHERE key IN('communication.read','communication.write','communication.send','contracts.read','metering.read','metering.write');`);return f}
async function authorized(customerType:'private'|'business'='private'){
 const f=await createBilateralProdatGroundNativeFixture(await stage(undefined,customerType),'normal_start_h'),artifact=await archiveBilateralProdatGround({companyId:f.companyId,actorUserId:f.actorUserId,...f.signed()}),review=await reviewBilateralProdatGround({companyId:f.companyId,actorUserId:f.reviewer,artifactId:String(artifact.artifactId),sourceHash:String(artifact.sourceHash),scopeHash:String(artifact.scopeHash),decision:'approve',reason:'Independent review of synthetic original; mechanism only'})
 expect(review.status,JSON.stringify(review)).toBe('authorized');return {...f,profileVersionId:String(review.profileVersionId)}
}
const originate=(f:{actorUserId:string;switchId:string;routeId:string})=>prepareAndQueueEdielZ03({actorUserId:f.actorUserId,switchRequestId:f.switchId,communicationRouteId:f.routeId,environment:'test'})
function configureStartMail(){
 for(const [name,value]of Object.entries({EDIEL_SHARED_MAILBOX_ADDRESS:'synthetic@example.invalid',EDIEL_APP_DKIM_ENABLED:'false',EMAIL_PROVIDER:'resend',EDIEL_SMTP_FROM:'synthetic@example.invalid',EDIEL_SMTP_USER:'synthetic@example.invalid',EDIEL_SMTP_PASS:'synthetic-only',EDIEL_EMAIL_PROVIDER:'strato'}))vi.stubEnv(name,value)
}
async function receivedHStart(customerType:'private'|'business'='private'){
 if(!deps.createTransport || deps.createTransport().sendMail!==provider || !vi.isMockFunction(provider)) throw Error('historical_h_mock_required')
 const {queuedOriginal,acceptedOriginal}=currentHFixture({send:provider,createTransport:deps.createTransport})
 configureStartMail()
 vi.stubEnv('EDIEL_SMTP_HOST','smtp.example.invalid')
 const f=await authorized(customerType),original=await queuedOriginal(f)
 provider.mockReset()
 provider.mockResolvedValue({accepted:['recipient@example.invalid'],rejected:[],messageId:`<synthetic-${randomUUID()}@example.invalid>`,response:'250 synthetic accepted'})
 await acceptedOriginal(f,original)
 expect(sql(`SELECT to_jsonb(gridex_received_sources.sent_source_is_current_v1(m))
  FROM public.ediel_messages m WHERE m.company_id=${literal(f.companyId)} AND m.id=${literal(original.id)}`)).toBe(true)
 const qualification=await qualifyPersistedBilateralProdatOutboundOriginal(original,f.actorUserId)
 expect(qualification.qualification?.objects).toEqual([expect.objectContaining({profileVersionId:f.profileVersionId,
  process:'normal_start_h',objectId:f.external,customerId:f.customerId,siteId:f.siteId,contractId:f.contractId})])
 const originals=sql<{objects:{start:string;li:string}[]}>(`SELECT gridex_received_sources.normal_switch_wire_v1(${literal(original.raw_payload)})`).objects
 expect(originals).toHaveLength(1);const physical=originals[0]
 const parts=(raw:string):Parts[]=>{const wire=tokenizeEdifact(raw);return wire.segments.map(s=>[s.tag,
  ...Array.from({length:segmentElementCount(s,wire.una)},(_,i)=>{const values=segmentComposite(s,i+1,wire.una);return values.length===1?values[0]:values})])}
 const originalParts=parts(original.raw_payload!),endUsers=originalParts.filter(p=>p[0]==='NAD'&&p[1]==='UD')
 expect(endUsers).toHaveLength(1)
 expect(endUsers[0][2]).toEqual([f.customerIdentity.id,f.customerIdentity.qualifier,f.customerIdentity.agency])
 const envelope=EdifactEnvelopeCodec.decode(original.raw_payload!),parties=originalAckPartyIdentities({rawPayload:original.raw_payload!,expectedFamily:'PRODAT'}),
  refs={interchange:randomUUID().replaceAll('-','').slice(0,14),message:randomUUID().replaceAll('-','').slice(0,14),document:randomUUID().replaceAll('-','').slice(0,14),createdAt:new Date()}
 expect(envelope).toMatchObject({sender:f.sender,receiver:f.receiver,environment:'test',applicationReference:'23-DDQ-PRODAT'})
 const body:Parts[]=[['BGM','Z04',refs.document,'9','AB'],['DTM',['137',refs.createdAt.toISOString().replace(/[-:T]/g,'').slice(0,12),'203']],['DTM',['ZZZ','1','805']],
  ...parts(originalAckLegalNadSegment('FR',parties.legalReceiver)+"'"),...parts(originalAckLegalNadSegment('DO',parties.legalSender)+"'"),
  line('1',f.external,undefined,'9'),qty('1000'),...common(f.external,'Synthetic',physical.start),
  // Prospective synthetic incoming DSO declares daily balance settlement.
  // Field254 uses Z32; the independent reporting frequency remains D.
  ...characteristic('Z07','Z12'),...characteristic('Z12','D',3),...characteristic('Z15','Z32'),
  // Receiver-local declarations precede immutable public birth. They describe
  // future UTILTS only; no reading inventory or accepted policy fact is seeded.
  // Synthetic DSO declares one cumulative meter-stand counter: original RK
  // v1.7 single-tariff101 covers all hours, week and year. Interval-energy
  // sampling is separate; no actual register inventory or delivery is asserted.
  ...characteristic('Z02','1',3),...characteristic('Z05','6',3),...characteristic('Z16','101',3),
  ['CCI','','Z14'],['CAV',['','','','L917','8716867000030']],
  ['NAD','IT',[f.external,'','9'],'','','Street','Town','','12345','SE'],['NAD','Z02',[f.brpEdielId,'160','SVK']]]
 const own=guideOrderedFixtureBody(body.map(p=>p[0]==='CAV'&&Array.isArray(p[1])&&p[1][0]==='Z22'?['CAV',['Z25']]
  :p[0]==='RFF'&&Array.isArray(p[1])&&p[1][0]==='LI'?['RFF',['LI',physical.li]]
  :p[0]==='RFF'&&Array.isArray(p[1])&&p[1][0]==='Z05'?['RFF',['Z05',f.gridAreaCode]]
  :p[0]==='NAD'&&p[1]==='UD'?endUsers[0]:p))
 const render=(p:Parts)=>p.map(v=>(typeof v==='string'?[v]:v).map(x=>x.replace(/[?':+]/g,c=>'?'+c)).join(':')).join('+')
 const wire=EdifactEnvelopeCodec.encode({sender:envelope.receiver!,receiver:envelope.sender!,senderQualifier:envelope.receiverQualifier,
  receiverQualifier:envelope.senderQualifier,senderSubAddress:envelope.receiverSubAddress,receiverSubAddress:envelope.senderSubAddress,
  interchangeReference:refs.interchange,applicationReference:envelope.applicationReference,acknowledgementRequest:true,environment:'test',createdAt:refs.createdAt,
  messages:[{messageReference:refs.message,messageTypeToken:'PRODAT:D:97A:UN:E2SE6A',businessSegments:own.map(render)}]})
 const smtp=seedSupplyAckRoute(f,original)
  // Original field306 declares installation status on the first object.
  // Qualify its prospective positive premise before immutable mailbox birth.
  expect(sql(`SELECT jsonb_build_object('pointStatus',p.status,'siteStatus',s.status,
    'companyId',p.company_id,'customerId',p.customer_id,'siteId',p.site_id,
    'customerSiteId',p.customer_site_id,'external',p.ediel_metering_point_id)
    FROM public.metering_points p JOIN public.customer_sites s ON s.id=p.site_id
    AND s.company_id=p.company_id AND s.customer_id=p.customer_id
    WHERE p.id=${literal(f.pointId)} AND p.company_id=${literal(f.companyId)}
    AND p.customer_id=${literal(f.customerId)} AND s.id=${literal(f.siteId)}`)).toEqual({
      pointStatus:'active',siteStatus:'active',companyId:f.companyId,customerId:f.customerId,
      siteId:f.siteId,customerSiteId:f.siteId,external:f.external})
  const installationWire=tokenizeEdifact(wire)
  const firstLineIndex=installationWire.segments.findIndex(s=>s.tag==='LIN')
  expect(firstLineIndex).toBeGreaterThanOrEqual(0)
  const firstLine=installationWire.segments[firstLineIndex]
  expect(segmentComposite(firstLine,3,installationWire.una)[0]).toBe(f.external)
  expect(segmentComposite(firstLine,3,installationWire.una)[3]).toBe('9')
  const boundary=installationWire.segments.slice(firstLineIndex+1).findIndex(s=>s.tag==='LIN'||s.tag==='UNT')
  expect(boundary).toBeGreaterThanOrEqual(0)
  const firstObject=installationWire.segments.slice(firstLineIndex,firstLineIndex+1+boundary)
  const installationCharacteristics=firstObject.filter(s=>s.tag==='CCI'&&segmentComposite(s,2,installationWire.una)[0]==='Z07')
  expect(installationCharacteristics).toHaveLength(1)
  const installationValue=firstObject[firstObject.indexOf(installationCharacteristics[0])+1]
  expect(installationValue?.tag).toBe('CAV')
  expect(segmentComposite(installationValue,1,installationWire.una)).toEqual(['Z12'])
  const settlementCharacteristics=firstObject.filter(s=>s.tag==='CCI'&&segmentComposite(s,2,installationWire.una)[0]==='Z15')
  expect(settlementCharacteristics).toHaveLength(1)
  const settlementValue=firstObject[firstObject.indexOf(settlementCharacteristics[0])+1]
  expect(settlementValue?.tag).toBe('CAV')
  expect(segmentComposite(settlementValue,1,installationWire.una)).toEqual(['Z32'])
  const counterCharacteristics=firstObject.filter(s=>s.tag==='CCI'&&segmentComposite(s,2,installationWire.una)[0]==='Z16')
  expect(counterCharacteristics).toHaveLength(1)
  const counterValue=firstObject[firstObject.indexOf(counterCharacteristics[0])+1]
  expect(counterValue?.tag).toBe('CAV')
  expect(segmentComposite(counterValue,1,installationWire.una)).toEqual(['','','','101'])
 const mail=await seedOriginalMailboxNative(sql,literal,{companyId:f.companyId,environment:'test',raw:wire,smtpFrom:smtp.from}),parsed=mail.parsed
 const [outboundMatch,meteringPointMatch]=await Promise.all([
  matchOutboundRequestForInbound({companyId:f.companyId,environment:mail.environment,parsed,inboundEmailMessageId:mail.inboundEmailMessageId,parseResultId:mail.parseResultId}),
  matchMeteringPointForInbound({companyId:f.companyId,parsed,inboundEmailMessageId:mail.inboundEmailMessageId,parseResultId:mail.parseResultId})])
 const tenant=await resolveInboundTenantFromIdentifiers({mailboxCompanyId:f.companyId,mailboxId:mail.mailboxId,environment:'test',
  senderEdielId:parsed.senderEdielId,senderSubaddress:parsed.senderSubAddress,receiverEdielId:parsed.receiverEdielId,receiverSubaddress:parsed.receiverSubAddress,
  marketActorEdielId:inboundLegalReceiverEdielId(wire,parsed.receiverEdielId),applicationReference:parsed.applicationReference,
  messageFamily:parsed.messageFamily,messageCode:parsed.messageCode,referenceCandidates:Object.values(parsed.references).flat()})
 expect(tenant).toMatchObject({status:'resolved',companyId:f.companyId})
 const sourceId=await createInboundEdielMessage({companyId:f.companyId,actorUserId:f.actorUserId,environment:'test',
  inboundEmailMessageId:mail.inboundEmailMessageId,parseResultId:mail.parseResultId,parsed,outboundMatch,meteringPointMatch,tenantResolution:tenant})
 expect(sourceId).not.toBeNull();if(!sourceId)throw Error('native_shared_h_public_birth_required')
 const source=(await getEdielMessageById(sourceId))!
 expect(source).toMatchObject({id:sourceId,company_id:f.companyId,environment:'test',direction:'inbound',message_family:'PRODAT',
  message_code:'Z04',rule_profile_key:'PRODAT:Z04:H:26.A:r3',raw_payload:wire,immutable_payload_hash:mail.sourcePayloadHash,
  inbound_email_message_id:mail.inboundEmailMessageId})
 expect(mail.sourcePayloadHash).toBe(createHash('sha256').update(wire).digest('hex'))
 const tokens=tokenizeEdifact(wire),groups=prodatRegisterGroups(tokens.segments,tokens.una).groups
 expect(groups).toHaveLength(1);expect(groups[0]).toMatchObject({itemId:f.external,identityAgency:'9',validRegisterChain:true})
 expect(['214','218','259'].map(field=>prodatRegisterReadingState(field,groups[0].segments,tokens.una)))
  .toEqual([{present:true,value:'1',malformed:false},{present:true,value:'6',malformed:false},{present:true,value:'101',malformed:false}])
 expect(await readSourceQualifiedProdatBilateralCapability(source)).toMatchObject({sourceMessageId:sourceId,companyId:f.companyId,
  environment:'test',sourcePayloadHash:mail.sourcePayloadHash,subtype:'H',owner:'immutable-bilateral-prodat-profile-v1',
  objects:[expect.objectContaining({profileVersionId:f.profileVersionId,process:'normal_start_h',objectId:f.external,lineItemReference:physical.li,sourceHash:f.sourceHash})]})
 const lineage=sql<{source:Record<string,unknown>;mail:Record<string,unknown>;parse:Record<string,unknown>;context:Record<string,unknown>}>(`SELECT jsonb_build_object(
  'source',to_jsonb(s),'mail',to_jsonb(m),'parse',to_jsonb(p),'context',c.context)
  FROM gridex_received_sources.sources s JOIN public.ediel_messages e ON e.id=s.source_message_id AND e.company_id=s.company_id
  JOIN public.inbound_email_messages m ON m.id=e.inbound_email_message_id AND m.company_id=e.company_id
  JOIN public.inbound_ediel_parse_results p ON p.id=${literal(mail.parseResultId)} AND p.inbound_email_message_id=m.id AND p.company_id=m.company_id
  JOIN gridex_ediel_inbound_context.receipts c ON c.source_message_id=e.id AND c.company_id=e.company_id AND c.status='ready'
  WHERE e.id=${literal(sourceId)} AND e.company_id=${literal(f.companyId)}`)
 expect(lineage.source).toMatchObject({source_message_id:sourceId,company_id:f.companyId,environment:'test',raw_payload:wire,payload_hash:mail.sourcePayloadHash})
 expect(lineage.mail).toMatchObject({id:mail.inboundEmailMessageId,mailbox_id:mail.mailboxId,company_id:f.companyId,environment:'test',raw_edifact_payload:wire})
 expect(lineage.parse).toMatchObject({id:mail.parseResultId,inbound_email_message_id:mail.inboundEmailMessageId,company_id:f.companyId,
  message_family:'PRODAT',message_code:'Z04',raw_payload:wire})
 expect(lineage.context).toMatchObject({basisKind:'observed_source_persistence',companyId:f.companyId,environment:'test',direction:'inbound',
  family:'PRODAT',code:'Z04',actorRole:'electricity_supplier',legalEdielId:f.sender,applicationReference:envelope.applicationReference})
 const decision=await resolveCanonicalRuntimeDecisionWithRegistry(source)
 expect([decision.syntaxDecision,decision.applicationDecision,decision.functionalDecision],JSON.stringify(decision.issues)).toEqual(['accepted','accepted','accepted'])
 expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.customer_supply_periods WHERE company_id=${literal(f.companyId)} AND source_message_id=${literal(sourceId)}`)).toBe(0)
 // Caller owns the first actual processor/effect, national basis and full replay.
 return {...f,sourceId,source,wire}
}
async function actualNationalSourceSession(actor:string){
 if(process.env.NEXT_PUBLIC_SUPABASE_URL!=='http://127.0.0.1:54321')throw Error('native_source_session_owned_local_only')
 const password='H-intake-'+randomUUID()+'-aA1!',updated=await supabaseService.auth.admin.updateUserById(actor,{password,email_confirm:true})
 expect(updated.error).toBeNull();const email=updated.data.user?.email;if(!email)throw Error('native_source_actor_email_required')
 const anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;if(!anon)throw Error('native_source_anon_key_required')
 const client=createClient('http://127.0.0.1:54321',anon,{auth:{persistSession:false,autoRefreshToken:false}}),signed=await client.auth.signInWithPassword({email,password})
 expect(signed.error).toBeNull();expect(signed.data.user?.id).toBe(actor);const current=await client.auth.getUser();expect(current.error).toBeNull();expect(current.data.user?.id).toBe(actor)
 return client
}
// Expose only common evidence. A subsequent Z05 may target a separate
// ordinary period and must never inherit a bilateral profile as authority.
async function supplyStart(customerType:'private'|'business',start:'L'|'H'):Promise<NormalSwitchStageNativeFixture & {
 reviewer:string;sourceId:string;source:import('@/lib/ediel/types').EdielMessageRow;wire:string
}>{
 if(start==='H'){
  const f=await receivedHStart(customerType)
  await processInboundEdielMessage({actorUserId:f.actorUserId,edielMessageId:f.sourceId})
  return f
 }
 // No bilateral start permission is implied by a later national Z08H.
 configureStartMail()
 const f=await seedNormalSwitchNativeFixture({
  initialSubtype:'L',requestedStartDate:'2026-10-15',customerType,customerName:deps.customerName,
  provider(email){
   provider.mockReset()
   provider.mockResolvedValue({accepted:[email],rejected:[],messageId:'synthetic-L-start-original',response:'250 synthetic accepted'})
  },
 })
 expect(provider).toHaveBeenCalledTimes(1)
 const assertSent=()=>expect(sql(`SELECT to_jsonb(gridex_received_sources.sent_source_is_current_v1(m))
  FROM public.ediel_messages m WHERE m.company_id=${literal(f.companyId)} AND m.id=${literal(f.originalZ03.id)}`)).toBe(true)
 // The ordinary source owner already commits the period. Do not replay Z04.
 const accepted=await acceptOrdinaryStart(f,assertSent)
 seedSupplyAckRoute(f,f.originalZ03)
 expect(accepted.source.rule_profile_key).toBe('PRODAT:Z04:L:26.A:r3')
 const reviewer=nationalNativeOperator(f.companyId,['communication.read','communication.write','contracts.read','metering.read','metering.write'])
 sql(nativeActorRoleSql(f.companyId,reviewer))
 return {...accepted,reviewer}
}
async function nationalRescissionArtifact(customerType:'private'|'business'='business',start:'L'|'H'='L',options:{disconnectionReview?:boolean}={}){
 const f=await supplyStart(customerType,start)
 expect(f.customerIdentity.qualifier).toBe(customerType==='business'?'SE1':'SE2')
 const archiverSession=await actualNationalSourceSession(f.actorUserId),reviewerSession=await actualNationalSourceSession(f.reviewer);sourceSession.client=archiverSession
 const nationalEndPlan=nationalRescissionFixturePlan(sql<string>('SELECT to_jsonb(clock_timestamp())'))
 const periodId=sql<string>(`SELECT to_jsonb(id) FROM public.customer_supply_periods WHERE company_id=${literal(f.companyId)} AND source_message_id=${literal(f.sourceId)}`),rulePackId=sql<string>(`SELECT to_jsonb(pack.id) FROM public.ediel_rule_packs pack WHERE pack.family='PRODAT' AND pack.guide_version='26.A' AND pack.guide_revision='3' AND pack.status='active' AND(SELECT count(*) FROM public.ediel_message_profiles profile WHERE profile.rule_pack_id=pack.id AND profile.is_enabled AND(profile.profile_key='PRODAT:Z08:H:26.A:r3' OR profile.profile_key='PRODAT:Z05:L:26.A:r3'))=2`),selector={environment:'test' as const,supplyPeriodId:periodId,effectiveAt:nationalEndPlan.effectiveAt,rulePackId},scope=await readSupplyRescissionScope({companyId:f.companyId,actorUserId:f.actorUserId,...selector})
 expect(scope.status,JSON.stringify(scope)).toBe('scoped')
 const bytes=Buffer.from('SYNTHETIC LEGAL ORIGINAL: actual prerequisites completed; requested own contract rescission. NOT REAL LEGAL CLAIM.'),source={bytesBase64:bytes.toString('base64'),mimeType:'text/plain' as const,reference:'SYNTHETIC NATIONAL RESCISSION ORIGINAL',version:'1'},keyId=randomUUID(),representationId=randomUUID(),key=Buffer.from('SYNTHETIC national rescission issuer configured native fixture only'),dso=sql<string>(`SELECT to_jsonb(actor_id) FROM public.platform_actor_identifiers WHERE identifier_type='EdielId' AND identifier_value=${literal(f.receiver)} AND is_verified`)
 sql(`INSERT INTO gridex_supply_rescission.issuer_keys VALUES(${literal(keyId)},${literal(f.companyId)},'test','SYNTHETIC','DECLARED MECHANISM BOUNDARY NOT REAL LEGAL CLAIM',${literal('a'.repeat(64))},decode(${literal(key.toString('hex'))},'hex'),'2000-01-01','2100-01-01');INSERT INTO gridex_supply_rescission.issuer_representations VALUES(${literal(representationId)},${literal(f.companyId)},'test',${literal(keyId)},${literal(f.actorUserId)},${literal(dso)},${literal(f.gridAreaCode)},'SYNTHETIC REPRESENTATION',${literal('b'.repeat(64))},'2000-01-01','2100-01-01');INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,effect,is_active,status) SELECT ${literal(f.reviewer)},${literal(f.companyId)},id,key,'allow',true,'active' FROM public.permissions WHERE key='ediel.supply_rescission.review';`)
 const issued=nationalEndPlan.issuedAt,payload=Buffer.from(JSON.stringify({format:'ediel_national_supply_rescission_receipt_v1',purpose:'national_prodat_z08h_legal_rescission',issuerCode:'SYNTHETIC',receiptId:randomUUID(),companyId:f.companyId,environment:'test',scope:scope.scope,sourceHash:createHash('sha256').update(bytes).digest('hex'),sourceReference:source.reference,sourceVersion:'1',legalCaseReference:'SYNTHETIC CASE',legalDecisionReference:'SYNTHETIC DECISION',legalPrerequisitesReference:'SYNTHETIC PREREQUISITES',legalPrerequisitesCompletedAt:nationalEndPlan.completedAt,issuedAt:issued,expiresAt:'2099-01-01T00:00:00Z'})),submission={...selector,source,issuerReceipt:{keyId,representationId,payloadBase64:payload.toString('base64'),signatureHex:createHmac('sha256',key).update(payload).digest('hex')}},artifact=await archiveSupplyRescission({companyId:f.companyId,actorUserId:f.actorUserId,...submission}),review={sourceHash:String(artifact.sourceHash),scopeHash:String(artifact.scopeHash),decision:'approve' as const,reason:'Independent review of actual synthetic original and completed legal prerequisites; no real legal approval',sourceClauseLocator:'Original sentence 1',sourceClauseQuote:'actual prerequisites completed; requested own contract rescission.'}
 expect(artifact.status,JSON.stringify(artifact)).toBe('archived')
 registerNationalRescissionTermination(f,nationalEndPlan)
 if(customerType==='private')declareNationalRescissionSocialServicesNotice(f)
 const reviewed=customerType==='business'&&options.disconnectionReview!==false
 const disconnectionReviewer=reviewed?nationalNativeOperator(f.companyId,['contracts.write','customers.read']):null
 const disconnectionReviewId=disconnectionReviewer?await recordNationalRescissionReview({...f,periodId},nationalEndPlan.effectiveAt,disconnectionReviewer):null
 sourceSession.client=reviewerSession;return{...f,periodId,nationalEndPlan,bytes,artifactId:String(artifact.artifactId),review,disconnectionReviewer,disconnectionReviewId}
}
function nationalNativeOperator(companyId:string,permissions:string[]){
 const actor=randomUUID(),email=`h-operator-${actor}@example.invalid`
 sql(`INSERT INTO auth.users(instance_id,confirmation_token,recovery_token,email_change_token_new,email_change,id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous) VALUES('00000000-0000-0000-0000-000000000000','','','','',${literal(actor)},'authenticated','authenticated',${literal(email)},now(),'{}','{}',now(),now(),false,false);INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(${literal(actor)},${literal(email)},'Synthetic native H phase operator','active');INSERT INTO public.company_memberships(company_id,user_id,membership_role,status,accepted_at,metadata,role,is_active,joined_at,role_key) VALUES(${literal(companyId)},${literal(actor)},'operations','active',now(),'{}','member',true,now(),'operations');INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,effect,is_active,status) SELECT ${literal(actor)},${literal(companyId)},id,key,'allow',true,'active' FROM public.permissions WHERE key IN(${permissions.map(literal).join(',')});`)
 return actor
}
async function nationalRescissionOperation(separatePrincipals=false){
 const f=await nationalRescissionArtifact(),approved=await reviewSupplyRescission({companyId:f.companyId,actorUserId:f.reviewer,artifactId:f.artifactId,...f.review})
 expect(approved.status,JSON.stringify(approved)).toBe('authorized')
 const creator=separatePrincipals?nationalNativeOperator(f.companyId,['communication.write','metering.write','contracts.read']):f.actorUserId,currentExecutor=separatePrincipals?nationalNativeOperator(f.companyId,['communication.send','communication.write','metering.write','contracts.read']):f.actorUserId,mandateId=String(approved.mandateId),result=await prepareAndQueueSupplyRescissionZ08({companyId:f.companyId,actorUserId:creator,mandateId,preferredRouteId:f.routeId})
 expect(result.status,JSON.stringify(result)).toBe('queued');if(!('message'in result))throw Error('native national H original held')
 const own=sql<{objects:{li:string;reason:string}[]}>(`SELECT gridex_bilateral_prodat.draft_wire_v1(${literal(result.message.raw_payload)})`).objects[0]
 expect(own).toMatchObject({li:'H'+mandateId.replaceAll('-',''),reason:'Z25'})
 expect(sql(`SELECT to_jsonb(source_end_message_id IS NULL) FROM public.customer_supply_periods WHERE id=${literal(f.periodId)}`)).toBe(true)
 if(separatePrincipals)sql(`UPDATE public.company_memberships SET is_active=false WHERE company_id=${literal(f.companyId)} AND user_id=${literal(creator)};UPDATE public.user_permissions SET effect='deny' WHERE company_id=${literal(f.companyId)} AND user_id=${literal(creator)};`)
 return{...f,creator,currentExecutor,mandateId,original:result.message,li:own.li}
}
 return {stage,authorized,originate,receivedHStart,supplyStart,actualNationalSourceSession,nationalRescissionArtifact,nationalNativeOperator,nationalRescissionOperation}
}

// Keep caller-selected data ahead of bilateral review in both H variants.
export function selectedHProfiles({
  prospective, record, updateSupplierSwitchValidationSnapshot, applyCustomerSiteAddressCandidate,
}: {
  prospective: ReturnType<typeof nationalRescissionNativeChain>['stage']
  record: (value: unknown) => Record<string, unknown>
  updateSupplierSwitchValidationSnapshot: typeof import('@/lib/operations/db').updateSupplierSwitchValidationSnapshot
  applyCustomerSiteAddressCandidate: typeof import('@/lib/customer-sites/addressIntake').applyCustomerSiteAddressCandidate
}) {
  type Row = Record<string, unknown>
  async function selectedInvoiceeProfile() {
    const staged=await prospective()
    const snapshot=sql<Row>(`SELECT validation_snapshot FROM public.supplier_switch_requests WHERE id=${literal(staged.switchId)}`)
    const portal=record(snapshot.portalData), facts=record(portal.dependentConditionFacts)
    const originalSelection=record((facts.invoiceeObjects as unknown[])[0]), invoicee=record(originalSelection.invoicee)
    const selection={...originalSelection,invoicee:{...invoicee,identity:{id:'5561234567',qualifier:'SE1',agency:'260'},
      nameLines:['Synthetic Different Invoicee'],address:{...record(invoicee.address),lines:['Invoice Street','',''],postalCode:'54321',city:'Invoice Town',country:'SE'}}}
    const renderInvoicee={id:'5561234567',idCodeListQualifier:'SE1',idAgency:'260',name:'Synthetic Different Invoicee',
      nameLines:['Synthetic Different Invoicee'],address:'Invoice Street',addressLines:['Invoice Street','',''],
      postalCode:'54321',city:'Invoice Town',country:'SE'}
    const desired={...snapshot,portalData:{...portal,invoicee:renderInvoicee,dependentConditionFacts:{...facts,invoiceeObjects:[selection]}}}
    const written=await updateSupplierSwitchValidationSnapshot(supabaseService,{requestId:staged.switchId,validationSnapshot:desired})
    expect(written.validation_snapshot).toEqual(desired)
    expect(sql<Row>(`SELECT validation_snapshot FROM public.supplier_switch_requests WHERE id=${literal(staged.switchId)}`)).toEqual(desired)
    // Both caller selection facts and actual render context precede the signed scope.
    const f=await createBilateralProdatGroundNativeFixture(staged)
    const artifact=await archiveBilateralProdatGround({companyId:f.companyId,actorUserId:f.actorUserId,...f.signed()})
    const review=await reviewBilateralProdatGround({companyId:f.companyId,actorUserId:f.reviewer,artifactId:String(artifact.artifactId),
      sourceHash:String(artifact.sourceHash),scopeHash:String(artifact.scopeHash),decision:'approve',reason:'Separate review; caller invoicee is prospective protocol input, not authority'})
    expect(review.status).toBe('authorized')
    return {...f,profileVersionId:String(review.profileVersionId)}
  }
  async function selectedInstallationProfile() {
    const staged=await prospective(), reference='SYNTHETIC H own-site caller address '+randomUUID()
    const address=await applyCustomerSiteAddressCandidate({companyId:staged.companyId,customerId:staged.customerId,siteId:staged.siteId,
      address:{street:'Installation Street 1',postalCode:'12345',city:'Installation Town',country:'SE',
        source:'manual_intake',sourceReference:reference,actorUserId:staged.actorUserId}})
    expect(address).toMatchObject({status:'updated',siteId:staged.siteId,addressHash:expect.stringMatching(/^[a-f0-9]{64}$/)})
    expect(sql<Row>(`SELECT to_jsonb(s) FROM public.customer_sites s WHERE id=${literal(staged.siteId)}
    AND company_id=${literal(staged.companyId)} AND customer_id=${literal(staged.customerId)}`))
      .toMatchObject({street:'Installation Street 1',postal_code:'12345',city:'Installation Town',country:'SE',
        address_hash:address.addressHash,address_source:'manual_intake',address_source_reference:reference})
    // Stage the public site address before deriving the actual legal/registry scope.
    const f=await createBilateralProdatGroundNativeFixture(staged)
    const artifact=await archiveBilateralProdatGround({companyId:f.companyId,actorUserId:f.actorUserId,...f.signed()})
    const review=await reviewBilateralProdatGround({companyId:f.companyId,actorUserId:f.reviewer,artifactId:String(artifact.artifactId),
      sourceHash:String(artifact.sourceHash),scopeHash:String(artifact.scopeHash),decision:'approve',reason:'Separate review of prospective own site address'})
    expect(review.status).toBe('authorized')
    return {...f,profileVersionId:String(review.profileVersionId)}
  }
  return { selectedInvoiceeProfile, selectedInstallationProfile }
}
