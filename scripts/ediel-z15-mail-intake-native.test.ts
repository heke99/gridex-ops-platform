// r4456: NY.42, NY.44, R5.15, R5.22, PRODAT-MOTT-258-EXTRA
// A correct Z15V (S17), Z15VH (S18) and Z15C (Z24) that arrives through the
// polled mailbox: IMAP -> storage -> job -> birth -> own CONTRL and APERAK ->
// permission effect. The test never names a rule profile, so the database
// trigger decides whether the original may be stored at all.
// Only the issuer input, the grid owner's wire and outgoing SMTP are synthetic.
import {randomUUID} from 'node:crypto'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
vi.mock('server-only',()=>({}))
import {seedNativeEscoFixture as seed,qualifyNativeEscoFixture as qualify,prepareNativeEscoPermissionFixture as prepare,resetNativeEscoFixture,nativeEscoSql as sql,nativeEscoLiteral as lit} from './fixtures/ediel-service-evidence-native'
import {seedPollMailbox} from './helpers/natMailFixture'
import {runInboundEdielMailEngine} from '@/lib/inbound-mail/edielMailboxPoller'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {renderProdat} from '@/lib/ediel/prodatEngine'
import {edielSmtpConfig} from '@/lib/ediel/mailReadiness'
import {inboundProdatKinds} from '../__tests__/fixtures/prodat-inbound-intake-wires'

type Fixture=Awaited<ReturnType<typeof seed>>
type Row=Record<string,unknown>
type Variant='V'|'VH'|'C'
type Active={f:Fixture;permissionId:string;inbox:ReturnType<typeof seedPollMailbox>}
const REASON={V:'S17',VH:'S18',C:'Z24'} as const
const companies:string[]=[]

beforeEach(resetNativeEscoFixture)
afterEach(()=>{
 vi.unstubAllEnvs();vi.restoreAllMocks()
 // A refused original keeps its job queued for five attempts. Never leave it to another suite.
 for(const company of companies.splice(0))sql(`WITH closed AS (UPDATE public.inbound_processing_jobs SET status='failed'
  WHERE company_id=${lit(company)} AND status NOT IN('completed','failed') RETURNING 1) SELECT to_jsonb(count(*)) FROM closed`)
})

/** One account receives and answers: a CONTRL may only leave from the mailbox that got the original. */
function sendAs(address:string){vi.stubEnv('EDIEL_SMTP_FROM',address);vi.stubEnv('EDIEL_SMTP_USER',address)}
function mailbox(f:Fixture){
 const inbox=seedPollMailbox(f.ids.company),smtp=edielSmtpConfig()
 expect(sql(`WITH changed AS (UPDATE public.ediel_route_profiles SET application_reference=${lit(f.app)},mailbox=${lit(inbox.address)},smtp_host=${lit(smtp.host)},smtp_port=${lit(smtp.port)}
  WHERE id=${lit(f.ids.ackProfile)} AND company_id=${lit(f.ids.company)} RETURNING 1) SELECT to_jsonb(count(*)) FROM changed`)).toBe(1)
 return inbox
}
async function activeV():Promise<Active>{
 const f=await seed('V');companies.push(f.ids.company)
 const {permissionId}=await qualify(f)
 return {f,permissionId,inbox:mailbox(f)}
}
/** History must lie before the request day and inside the fixture's grid contract (from 2026-05-01), so the request has its own past period. The Z14VH also arrives by mail. */
async function activeVH():Promise<Active>{
 const base=await seed('VH');companies.push(base.ids.company)
 const fields={...base.fields,data_start:'2026-04-30T23:00:00Z',data_end:'2026-05-31T23:00:00Z'}
 const assignment=String((await base.command({action:'create_assignment',commandId:randomUUID(),fields})).assignmentId)
 const current=()=>sql<ReturnType<Fixture['current']>>(`SELECT jsonb_build_object('version',version,'basis',scope_basis_version,'scope',gridex_service_administration.scope_v1(a),'hash',encode(sha256(convert_to(gridex_service_administration.scope_v1(a)::text,'UTF8')),'hex'))
  FROM public.ediel_service_assignments a WHERE company_id=${lit(base.ids.company)} AND id=${lit(assignment)}`)
 const f:Fixture={...base,fields,assignment,current},{permissionId}=await prepare(f)
 const a={f,permissionId,inbox:mailbox(f)}
 // IMAP keeps the arrival in whole seconds. An answer in the same second as the Z13 looks older than its own request and is
 // held. That is a known fault in lib/ediel/prodat/receivedZ14ReportingContext.ts:55, corrected in its own part.
 await new Promise(resolve=>setTimeout(resolve,2000-Date.now()%1000))
 await mail(a,wire(a,'Z14','VH',{permissionStatus:'A74',permissionPurpose:'B72',permissionId:'SYNTHETIC-'+permissionId.slice(0,8),permissionTimestamp:new Date().toISOString(),
  reportStartDate:fields.data_start,reportEndDate:fields.data_end,reportingFrequency:'D',energyProductId:f.product,observationLength:'60',observationLengthFormat:'806',meteringMethod:'Z04',installationDirection:'E19',
  siteAddress:'Synthetic Street 1',siteCity:'Teststad',sitePostalCode:'12345',siteCountry:'SE'}))
 return a
}
const permission=(f:Fixture,id:string)=>sql<Row>(`SELECT to_jsonb(p) FROM public.metering_permissions p WHERE company_id=${lit(f.ids.company)} AND id=${lit(id)}`)
function wire({f,permissionId}:Active,code:'Z14'|'Z15',variant:Variant,context:Row){
 const rendered=renderProdat({code,variant,mode:'test',actor:{senderEdielId:f.receiver,receiverEdielId:f.sender},route:{applicationReference:f.app},
  version:{selectedVersion:'E2SE6A',messageTypeToken:'PRODAT:D:97A:UN:E2SE6A'},
  context:{code,bgmReference:randomUUID().replaceAll('-','').slice(0,20),transactionReference:String(permission(f,permissionId).rff_li_reference),senderEdielId:f.receiver,receiverEdielId:f.sender,
   legalSenderId:f.receiver,legalReceiverId:f.sender,customerName:'Synthetic Customer',customerId:'199001011234',customerIdCodeListQualifier:'SE2',customerIdAgency:'260',customerCountry:'SE',
   meterPointId:f.point,siteIdAgency:'9',gridAreaId:'TES',reasonForTransaction:REASON[variant],...context}})
 expect(rendered.issues.filter(x=>x.severity==='error'&&!/_UNDETERMINED$/.test(x.code)),JSON.stringify(rendered.issues)).toEqual([])
 return EdifactEnvelopeCodec.encode({sender:f.receiver,receiver:f.sender,applicationReference:f.app,interchangeReference:randomUUID().replaceAll('-','').slice(0,14),
  environment:'test',acknowledgementRequest:true,messages:[{messageReference:'1',messageTypeToken:'PRODAT:D:97A:UN:E2SE6A',businessSegments:rendered.segments}]})
}
/** End reason per variant, NY.44. */
const z15=(a:Active,variant:Variant,reason=variant==='VH'?'B77':variant==='C'?'E37':'B79')=>wire(a,'Z15',variant,{permissionStatus:variant==='C'?'A74':'A75',permissionId:String(permission(a.f,a.permissionId).permission_id),
 permissionEndDate:variant==='VH'?a.f.fields.data_end:'2026-08-31T23:00:00Z',permissionEndReason:reason})
/** Append to the polled mailbox and run the ordinary engine once. */
async function mail({f,inbox}:Active,raw:string){
 const client=inbox.imapClient();await client.connect()
 try{await client.append('INBOX',inbox.edifactMail({messageId:`${randomUUID()}@example.invalid`,edifact:raw}),[],new Date())}finally{await client.logout()}
 return poll({f,inbox})
}
async function poll({f,inbox}:Pick<Active,'f'|'inbox'>){
 const before=edielSmtpConfig().from
 sendAs(inbox.address)
 // The deployed test mailbox only stores and acknowledges; the native proof runs the business effect.
 try{return await runInboundEdielMailEngine({companyId:f.ids.company,environment:'test',mailboxId:inbox.mailboxId,force:true,actorUserId:f.ids.actor,allowTestEnvironmentBusinessEffects:true})}
 finally{sendAs(before)}
}
type State={sources:{id:string;raw:string;profile:string;status:string}[];answers:{family:string;outcome:string;source:string}[];outbox:number;jobs:{status:string;error:string|null}[];blocked:string[]}
const state=(company:string)=>sql<State>(`SELECT jsonb_build_object(
 'sources',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'raw',raw_payload,'profile',rule_profile_key,'status',status) ORDER BY created_at),'[]') FROM public.ediel_messages WHERE company_id=${lit(company)} AND direction='inbound' AND message_code='Z15'),
 'answers',(SELECT coalesce(jsonb_agg(jsonb_build_object('family',a.message_family,'outcome',a.ack_outcome,'source',a.related_message_id) ORDER BY a.message_family,a.created_at),'[]') FROM public.ediel_messages a JOIN public.ediel_messages s ON s.id=a.related_message_id AND s.company_id=a.company_id
  WHERE a.company_id=${lit(company)} AND a.direction='outbound' AND a.message_family IN('CONTRL','APERAK') AND s.message_code='Z15'),
 'outbox',(SELECT count(*) FROM public.ediel_outbox o JOIN public.ediel_messages s ON s.id=o.source_message_id WHERE o.company_id=${lit(company)} AND s.message_code='Z15'),
 'jobs',(SELECT coalesce(jsonb_agg(jsonb_build_object('status',status,'error',error_message) ORDER BY created_at),'[]') FROM public.inbound_processing_jobs WHERE company_id=${lit(company)}),
 'blocked',(SELECT coalesce(jsonb_agg(message ORDER BY created_at),'[]') FROM public.ediel_message_events WHERE company_id=${lit(company)} AND payload->>'blockedBy'='canonical_inbound_ack_guard'))`)
/** Every outbound message of the company, also the receipt for a repeated file, which has no message of its own. */
const outbound=(company:string)=>sql<{id:string;family:string;outcome:string|null;raw:string}[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'family',message_family,'outcome',ack_outcome,'raw',raw_payload) ORDER BY created_at,id),'[]') FROM public.ediel_messages WHERE company_id=${lit(company)} AND direction='outbound'`)
/** T 24.A r7 p. 13 and 24: the repeated file gets exactly one negative CONTRL and no APERAK. */
function expectOneNegativeContrl(before:ReturnType<typeof outbound>,after:ReturnType<typeof outbound>){
 expect(after.filter(row=>before.some(old=>old.id===row.id))).toEqual(before)
 const added=after.filter(row=>!before.some(old=>old.id===row.id))
 expect(added.map(row=>[row.family,row.outcome])).toEqual([['CONTRL','negative']])
 expect(added[0].raw).toMatch(/'UCI\+[^']*\+4(\+[^']*)?'/)
}
/** Jobs, inbound messages and their events, for the failure text only. */
const trail=(company:string)=>JSON.stringify(sql(`SELECT jsonb_build_object(
 'jobs',(SELECT jsonb_agg(jsonb_build_object('status',status,'error',error_message)) FROM public.inbound_processing_jobs WHERE company_id=${lit(company)}),
 'inbound',(SELECT jsonb_agg(jsonb_build_object('code',message_code,'status',status,'received',message_received_at,
  'issues',validation_report#>'{canonicalRuntime,issues}','disposition',validation_report->'prodatProcessingDisposition')) FROM public.ediel_messages WHERE company_id=${lit(company)} AND direction='inbound'),
 'z13Sent',(SELECT jsonb_agg(message_sent_at) FROM public.ediel_messages WHERE company_id=${lit(company)} AND message_code='Z13'),
 'events',(SELECT jsonb_agg(jsonb_build_object('message',e.message,'reason',e.payload->'reason','error',e.payload->'error') ORDER BY e.created_at) FROM public.ediel_message_events e JOIN public.ediel_messages m ON m.id=e.ediel_message_id WHERE m.company_id=${lit(company)} AND m.direction='inbound'))`))
/** Everything a mail to another company must leave alone. */
const everything=(f:Fixture)=>sql<Row>(`SELECT jsonb_build_object(
 'messages',(SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]') FROM public.ediel_messages m WHERE company_id=${lit(f.ids.company)}),
 'outbox',(SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY id),'[]') FROM public.ediel_outbox o WHERE company_id=${lit(f.ids.company)}),
 'permissions',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY id),'[]') FROM public.metering_permissions p WHERE company_id=${lit(f.ids.company)}),
 'sites',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY id),'[]') FROM public.metering_permission_sites s WHERE company_id=${lit(f.ids.company)}),
 'grants',(SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY id),'[]') FROM public.ediel_data_access_grants g WHERE company_id=${lit(f.ids.company)}))`)
function expectAnswered(company:string,raws:string[],variants:Variant[]){
 const now=state(company),context=JSON.stringify([now.jobs,now.blocked])
 expect(now.sources.map(source=>source.raw),context).toEqual(raws)
 expect(now.sources.map(source=>source.profile)).toEqual(variants.map(variant=>`PRODAT:Z15:${variant}:26.A:r3`))
 expect(now.answers.map(answer=>[answer.family,answer.outcome,answer.source]),context).toEqual(['APERAK','CONTRL'].flatMap(family=>now.sources.map(source=>[family,'positive',source.id])))
 expect(now.outbox).toBe(2*raws.length)
 return now
}

it.each([['V',activeV],['VH',activeVH]] as const)('a correct Z15%s by mail is stored, answered once with CONTRL and APERAK and ends its permission; the same mail again gives one negative CONTRL only',async(variant,active)=>{
 const other=await activeV(),otherBefore=everything(other.f)
 const a=await active(),{f}=a
 expect(permission(f,a.permissionId).status,trail(f.ids.company)).toBe('active')
 const raw=z15(a,variant)
 const run=await mail(a,raw)
 expect(run.storedEmails).toBe(1)
 const answered=expectAnswered(f.ids.company,[raw],[variant])
 expect(run.failedJobs).toBe(0)
 // This does not prove NY.42 or R5.15 for VH: that the history stays readable after a Z15VH is built and proven in its own part.
 expect(permission(f,a.permissionId)).toMatchObject({status:'ended',inbound_z15_message_id:answered.sources[0].id})
 const ended=permission(f,a.permissionId)

 // The poller reads the mailbox again, then the same EDIFACT arrives in a second mail.
 const sent=outbound(f.ids.company)
 await poll(a)
 expect(outbound(f.ids.company)).toEqual(sent)
 await mail(a,raw)
 const again=state(f.ids.company)
 expect(again.sources).toEqual(answered.sources)
 expect(again.answers).toEqual(answered.answers)
 // The repeated file is not treated again. It gets one negative CONTRL and nothing else.
 expect(again.outbox).toBe(3)
 expectOneNegativeContrl(sent,outbound(f.ids.company))
 expect(permission(f,a.permissionId)).toEqual(ended)
 // Company B has its own active permission and mailbox. Nothing there moved.
 expect(everything(other.f)).toEqual(otherBefore)
})

it('a mailed Z15V and Z15C with an unused register index (C829) on the only register are answered and take effect',async()=>{
 const a=await activeV(),{f}=a,indexed=(raw:string)=>{const next=raw.replace(/(LIN\+1\+\+\d+:::9)'/,"$1+1:1'");expect(next).not.toBe(raw);return next}
 const ending=indexed(z15(a,'V','E37'))
 await mail(a,ending);expectAnswered(f.ids.company,[ending],['V'])
 expect(permission(f,a.permissionId).status,trail(f.ids.company)).toBe('ended')
 const cancellation=indexed(z15(a,'C'))
 await mail(a,cancellation);expectAnswered(f.ids.company,[ending,cancellation],['V','C'])
 expect(permission(f,a.permissionId).status,trail(f.ids.company)).toBe('active')
})

it('Z15C by mail keeps its own profile and reopens the permission that the mailed Z15V ended',async()=>{
 const a=await activeV(),{f}=a,ending=z15(a,'V','E37')
 await mail(a,ending);expectAnswered(f.ids.company,[ending],['V'])
 expect(permission(f,a.permissionId).status).toBe('ended')
 const cancellation=z15(a,'C')
 await mail(a,cancellation);expectAnswered(f.ids.company,[ending,cancellation],['V','C'])
 expect(permission(f,a.permissionId).status).toBe('active')
})

it.each([['starts at two',"LIN+2+",'42'],['is missing',"LIN++",'41']] as const)('a mailed Z15C whose LIN number (314) %s is rejected as a whole, once, and reopens nothing; the corrected one does',async(_name,lin,erc)=>{
 const other=await activeV(),otherBefore=everything(other.f)
 const a=await activeV(),{f}=a,ending=z15(a,'V','E37')
 await mail(a,ending);expectAnswered(f.ids.company,[ending],['V'])
 const ended=permission(f,a.permissionId);expect(ended.status).toBe('ended')
 const correct=z15(a,'C'),wrong=correct.replace('LIN+1+',lin);expect(wrong).not.toBe(correct)
 const run=await mail(a,wrong);expect(run.failedJobs,trail(f.ids.company)).toBe(0)
 const answers=()=>sql<{family:string;outcome:string;raw:string}[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('family',a.message_family,'outcome',a.ack_outcome,'raw',a.raw_payload) ORDER BY a.message_family),'[]')
  FROM public.ediel_messages a JOIN public.ediel_messages s ON s.id=a.related_message_id AND s.company_id=a.company_id WHERE a.company_id=${lit(f.ids.company)} AND a.direction='outbound' AND s.raw_payload=${lit(wrong)}`)
 const now=state(f.ids.company),answered=answers()
 expect(now.sources.map(source=>[source.raw,source.profile]),trail(f.ids.company)).toEqual([[ending,'PRODAT:Z15:V:26.A:r3'],[wrong,'PRODAT:Z15:C:26.A:r3']])
 expect(answered.map(answer=>[answer.family,answer.outcome]),trail(f.ids.company)).toEqual([['APERAK','negative'],['CONTRL','positive']])
 expect(answered[0].raw).toContain('BGM+++27')
 expect([...answered[0].raw.matchAll(/ERC\+(\d+)::260'FTX\+AAO\+\+(\d+)::260/g)].map(match=>`${match[1]}/${match[2]}`)).toEqual([`${erc}/314`])
 expect(permission(f,a.permissionId)).toEqual(ended)
 await poll(a);await mail(a,wrong)
 expect(answers()).toEqual(answered)
 expect(permission(f,a.permissionId)).toEqual(ended)
 expect(everything(other.f)).toEqual(otherBefore)
 // The same case with the right number is applied as before.
 await mail(a,z15(a,'C'))
 expect(permission(f,a.permissionId).status,trail(f.ids.company)).toBe('active')
})

it('the real catalogue has exactly the inbound PRODAT profiles that the intake table test stores',()=>{
 expect(sql(`SELECT jsonb_agg(p.profile_key ORDER BY p.profile_key COLLATE "C") FROM public.ediel_message_profiles p JOIN public.ediel_rule_packs r ON r.id=p.rule_pack_id
  WHERE r.family='PRODAT' AND r.status IN('active','transition','future') AND p.is_enabled AND p.direction IN('inbound','both')`))
  // Both PRODAT editions are registered: 26.A until 31 March 2027 and 27.A from 1 April 2027.
  .toEqual(inboundProdatKinds.flatMap(kind=>['26.A:r3','27.A:r1'].map(edition=>`PRODAT:${kind.code}:${kind.subtype}:${edition}`)).sort())
})
