// PROV.A09. Real PGlite reception RPC, durable snapshot/reload, application processor.
// Finite adapters for storage, permissions, membership, outbound match, 103 qualification
// and 103 commit. Observes the emitted business status update only. No transport.
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { originalRuleWitnessFixture } from './helpers/originalRuleWitnessFixture'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ from:vi.fn(), rpc:vi.fn(), task:vi.fn(), smtp:vi.fn(), commits: [] as Row[] }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from:io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/mailReadiness', () => ({ assertEdielSmtpReadiness: io.smtp }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor:vi.fn() }))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({createInboundMailTask:io.task}))
vi.mock('@/lib/inbound-mail/inboundTenantResolver', () => ({
  resolveTenantForInboundEdiel: async () => ({status:'resolved',companyId:input.companyId,candidates:[],evidence:[],reasons:[]}),
}))
vi.mock('@/lib/inbound-mail/inboundMatcher', () => ({
  matchOutboundRequestForInbound:async()=>({status:'matched',entityType:'outbound_request',entityId:id(15),candidates:[{id:id(15)}],reasons:[]}),
  matchMeteringPointForInbound:async()=>({status:'unmatched',candidates:[],reasons:[]}),
}))
let db:PGlite
let saved:Row|null=null
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const input = { companyId: id(1), sourceMessageId: id(3), actorUserId: id(2), inboundEmailMessageId: id(4) }
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const witness = originalRuleWitnessFixture({ profileKey: 'DECLARED:P26', messageProfileId: id(20), rulePackId: id(21), sourceHash: 'a'.repeat(64) })
const pack = { ...witness, snapshot: { ...witness.snapshot, rulePack: { ...witness.snapshot.rulePack, family: 'PRODAT' }, profileKey: witness.profileKey, profileVersionId: witness.messageProfileId, version: witness.version, checksum: witness.sourceHash } }
function raw(li = false) {
  return EdifactEnvelopeCodec.encode({ createdAt:new Date('2026-10-01T08:00:00Z'), sender: '90001', senderQualifier: 'ZZ', senderSubAddress: 'S', receiver: '90002', receiverQualifier: 'ZZ', receiverSubAddress: 'R', applicationReference: '23-DDQ-PRODAT', acknowledgementRequest: true, interchangeReference: 'ORIGINAL', environment: 'test', messages: [{ messageReference: 'M', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A', businessSegments: ['BGM+Z03+DOC+9+AB', 'DTM+137:202610010900:203', 'DTM+ZZZ:1:805', 'NAD+FR+54321:160:SVK+++++++SE', 'NAD+DO+12345:160:SVK+++++++SE', 'LIN+1++735123456789012345:::9', 'CCI++Z13', 'CAV+Z22', ...(li ? ['RFF+LI:ORIGINAL-LI'] : [])] }] })
}
let original: EdielMessageRow
let qualified: Record<string, unknown>
const smtp = { from: 'local@example.invalid', host: 'smtp.example.invalid', port: 587 }
function install(li = false) {
  original = { id: input.sourceMessageId, company_id: input.companyId, direction: 'inbound', message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z03', environment: 'test', raw_payload: raw(li), message_received_at: '2026-10-01T08:00:00Z', parsed_payload: {} } as unknown as EdielMessageRow
  qualified = { status: 'qualified', sourceMessage: original, sourceHash: digest(original.raw_payload!), receptionId: id(5), responseRequestId: id(6), serverDate203: '202610010930', sourceReceivedDate203: '202610010915', businessEffectAuthorized: false, route: {
    companyId: input.companyId, environment: 'test', sourceMessageId: input.sourceMessageId, sourceHash: digest(original.raw_payload!), senderEdielId: '90002', senderQualifier: 'ZZ', senderSubAddress: 'R', receiverEdielId: '90001', receiverQualifier: 'ZZ', receiverSubAddress: 'S', applicationReference: '23-DDQ-PRODAT', senderEmail: smtp.from, receiverEmail: 'remote@example.invalid', mailbox: smtp.from, smtpHost: smtp.host, smtpPort: smtp.port, authorizesBusinessEffect: false,
    route: { id: id(7), company_id: input.companyId, is_active: true }, routeRuntime: { route_profile_id: id(8), company_id: input.companyId, communication_route_id: id(7), environment: 'test', is_enabled: true },
  } }
  io.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'ediel_read_unattributed_technical_intake_v1') return {data:null,error:null}
    if (args.p_company_id !== input.companyId || (args.p_source_message_id ?? args.p_message_id) !== input.sourceMessageId) throw Error('declared_exact_source_required')
    if (name === 'ediel_record_inbound_reception_v1') {
      const mail=mails.find(m=>m.id===args.p_inbound_email_message_id)!
      const parse=parses.at(-1)!
      const message=messages[0]
      if (!await exists('inbound_email_messages',mail.id)) await db.query(
        'insert into public.inbound_email_messages (id,company_id,mailbox_id,environment,received_at,raw_edifact_payload) values ($1,$2,$3,$4,$5,$6)',
        [mail.id,mail.company_id,mail.mailbox_id,mail.environment,mail.received_at,mail.raw_edifact_payload])
      if (!await exists('ediel_messages',message.id)) await db.query(
        'insert into public.ediel_messages values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
        ['id','company_id','direction','message_standard','environment','raw_payload','sender_ediel_id','receiver_ediel_id','application_reference','interchange_reference','message_family','message_code','mailbox_message_id'].map(k=>message[k]))
      await db.query('insert into public.inbound_ediel_parse_results values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [args.p_parse_result_id,...['inbound_email_message_id','company_id','raw_payload','sender_ediel_id','receiver_ediel_id','application_reference','interchange_reference','message_family','message_code'].map(k=>parse[k])])
      const {r}= (await db.query<{r:Row}>('select public.ediel_record_inbound_reception_v1($1,$2,$3,$4,$5) r',
        [args.p_company_id,args.p_message_id,args.p_actor_user_id,args.p_inbound_email_message_id,args.p_parse_result_id])).rows[0]
      if(r.classification==='protocol_duplicate') Object.assign(qualified,{receptionId:r.receptionId,responseRequestId:r.responseRequestId})
      observations.push(r)
      return {data:r,error:null}
    }
    if (name === 'ediel_read_source_rule_pack_basis_v1') return { data: { version: 1, sourceMessage: original, sourceRulePackEvidence: pack }, error: null }
    if (args.p_actor_user_id !== input.actorUserId || args.p_inbound_email_message_id !== input.inboundEmailMessageId) throw Error('declared_exact_new_mail_actor_required')
    if (name === 'ediel_prepare_duplicate_103_response_v1' && saved) return { data: {...saved,replayed:true},error:null }
    if (name === 'ediel_prepare_duplicate_103_response_v1') return { data: { ...qualified, route: args.p_smtp ? qualified.route : null }, error: null }
    if (name === 'ediel_commit_duplicate_103_response_v1') {
      io.commits.push(args)
      saved = { status: 'protocol_response_prepared', ackMessage: { ...original, id: id(9), direction: 'outbound', message_family: 'APERAK', related_message_id: original.id, ack_outcome: 'negative', raw_payload: (args.p_draft as { rawPayload: string }).rawPayload }, outboxId: id(10), receptionId: qualified.receptionId, responseRequestId: qualified.responseRequestId, businessEffectAuthorized: false, replayed: false }
      return {data:saved,error:null}
    }
    throw Error('undeclared_native_port:' + name)
  })
}
const firstMail = id(41)
const mails:Row[] = []
const messages:Row[] = []
const parses:Row[] = []
const events:Row[] = []
const effects:Row[] = []
const cases:Row[] = []
function store(name:string) {
  const filters:Row = {}
  let insert:Row|undefined, update:Row|undefined
  const matching=(row:Row)=>Object.entries(filters).every(([k,v])=>row[k]===v)
  function select():Row[] {
    if(name==='inbound_email_messages') {
      const rows=mails.filter(matching)
      if(update) for(const row of rows) Object.assign(row,update)
      return rows
    }
    if(name==='inbound_email_attachments') return []
    if(name==='ediel_messages') {
      if(insert) {
        const created={...insert,id:input.sourceMessageId}
        messages.push(created)
        return [created]
      }
      return messages.filter(matching)
    }
    if(name==='inbound_ediel_parse_results' && !insert) {
      expect(filters.company_id).toBe(input.companyId)
      expect([input.inboundEmailMessageId, firstMail]).toContain(filters.inbound_email_message_id)
      return parses.filter(matching).slice(0,1)
    }
    if(name==='inbound_ediel_parse_results' && insert) {
      parses.push(insert)
      return [{id:id(30+parses.length)}]
    }
    if(name==='ediel_message_events' && insert){events.push(insert);return []}
    if(name==='outbound_requests' && update){effects.push({filters,update});return []}
    // Granskningen och ärendet för en avvisad fil.
    if(name==='inbound_processing_jobs'||name==='ediel_unresolved_items') {
      if(insert&&name==='ediel_unresolved_items')cases.push(insert)
      return insert?[{id:insert.id}]:[]
    }
    throw Error('Unexpected storage call '+name)
  }
  return {
    select(){return this},limit(){return this},order(){return this},
    eq(key:string,value:unknown){filters[key]=value;return this},
    is(key:string,value:unknown){filters[key]=value;return this},
    in(){return this},
    insert(row:Row){insert=row;return this},update(row:Row){update=row;return this},
    async maybeSingle(){return {data:select()[0]??null,error:null}},
    async single(){return {data:select()[0],error:null}},
    then(resolve:(value:unknown)=>void){resolve({data:select(),error:null})},
  }
}
const observations:Row[]=[]
async function exists(table:'inbound_email_messages'|'ediel_messages',key:unknown){
  return (await db.query('select 1 from public.'+table+' where id=$1',[key])).rows.length>0
}
it.each(['ordered', 'reversed', 'unqualified'])('PROV.A09 and SC014 preserve the original, response and business effects (%s)',async scenario=>{
  const reversed = scenario === 'reversed'
  vi.clearAllMocks()
  saved=null
  for(const rows of [mails,messages,parses,events,effects,cases,observations,io.commits]) rows.length=0
  db=new PGlite()
  const actor=input.actorUserId,company=input.companyId,other=id(99)
  try {
    const schema = readFileSync('supabase/schema.sql', 'utf8')
    function ddl(start: string, end: string) {
      const i = schema.indexOf(start), j = schema.indexOf(end, i)
      if (i < 0 || j < 0) throw Error(start)
      return schema.slice(i, j + end.length)
    }
    await db.exec(`
      create schema gridex_ediel_inbound_receptions;
      create schema gridex_received_sources;
      create table gridex_received_sources.validation_assessments(id uuid,source_message_id uuid,company_id uuid,environment text,source_payload_hash text,previous_assessment_id uuid);
      create function gridex_ediel_inbound_receptions.authorize_v1(c uuid, actor uuid, permission text)
      returns void language plpgsql as $$begin
        if actor is distinct from '${actor}'::uuid or c not in ('${company}', '${other}') or permission not in ('communication.write','communication.read')
        then raise exception 'test_actor_denied';end if;
      end$$;
      create table public.ediel_messages(id uuid,company_id uuid,direction text,message_standard text,environment text,
        raw_payload text,sender_ediel_id text,receiver_ediel_id text,application_reference text,interchange_reference text,message_family text,message_code text,mailbox_message_id text);
      create table public.ediel_mailboxes(id uuid,company_id uuid,environment text,is_shared_platform_mailbox boolean,email_address text);
      create table public.inbound_ediel_parse_results(id uuid,inbound_email_message_id uuid,company_id uuid,raw_payload text,
        sender_ediel_id text,receiver_ediel_id text,application_reference text,interchange_reference text,message_family text,message_code text);
    `)
    // Exercise the real transport uniqueness rules. Legacy recovery, foreign
    // keys, RLS, triggers and authorization are outside this finite fixture.
    for (const table of ['inbound_email_messages', 'inbound_email_attachments', 'inbound_processing_jobs']) {
      await db.exec(ddl('CREATE TABLE public.' + table + ' (', '\n);'))
    }
    for (const index of ['company_sender_interchange','company_sender_tx_external','imap_transport','mailbox_message']) {
      await db.exec(ddl('CREATE UNIQUE INDEX ux_inbound_email_messages_' + index + ' ', ';'))
    }
    await db.exec(`
      create role service_role;
      create schema gridex_ediel_transport;
      create function gridex_ediel_transport.recover_legacy_imap_job_v1(public.inbound_email_messages,jsonb)
        returns uuid language sql as $$select null::uuid$$;
      grant usage on schema gridex_ediel_transport to service_role;
      grant select,update on public.ediel_mailboxes to service_role;
      grant select,insert on public.inbound_email_messages,public.inbound_email_attachments,
        public.inbound_processing_jobs to service_role;
    `)
    await db.exec(ddl('CREATE FUNCTION public.gridex_store_verified_imap_intake_v1(', 'END\n$$;'))
    for (const table of ['receptions', 'response_requests']) {
      await db.exec(ddl('CREATE TABLE gridex_ediel_inbound_receptions.' + table + ' (', '\n);'))
    }
    await db.exec(ddl('CREATE UNIQUE INDEX one_first_reception_per_original ', ';'))
    await db.exec(ddl('CREATE FUNCTION gridex_ediel_inbound_receptions.result_v1(', '$$;'))
    await db.exec(ddl('CREATE FUNCTION public.ediel_record_inbound_reception_v1(', 'END $_$;'))
    await db.exec(ddl('CREATE FUNCTION public.ediel_inbound_reception_request_v1(', 'END $$;'))

  await db.query("insert into public.ediel_mailboxes values ($1,null,'test',true,'local@example.invalid')",[id(19)])
  await db.exec('create table proof_snapshot(data jsonb)')
  vi.setSystemTime(new Date('2026-10-01T08:15:00Z'))
  install(true)
  io.smtp.mockReturnValue(smtp)
  io.from.mockImplementation(store)
  const run=(inboundEmailMessageId:string)=>processInboundEmailMessage({
    inboundEmailMessageId,actorUserId:input.actorUserId,allowTestEnvironmentBusinessEffects:true,
  })
  const storeManual=(mailId:string,at:string)=>{
    mails.push({id:mailId,company_id:null,environment:'test',mailbox_id:id(19),received_at:at,updated_at:at,
      raw_email:null,body_text:'Ediel',raw_edifact_payload:original.raw_payload,has_attachments:false,
      sender_ediel_id:'90001',interchange_reference:'ORIGINAL',match_payload:{},
      ediel_mailboxes:{id:id(19),company_id:null,environment:'test',metadata:{scope:'platform_shared'}}})
  }
  const arrive=(mailId:string,at:string)=>{
    storeManual(mailId,at)
    return run(mailId)
  }
  if (scenario === 'unqualified') {
    // SC014: the first technical original has no legal tenant. A later
    // matched mail with the same UNB and no verified IMAP clock must not
    // create a legal original or wait for a supposed earlier business one.
    storeManual(firstMail,'2026-10-01T08:15:00Z')
    const held = { ...original, company_id:null, inbound_email_message_id:firstMail, mailbox_message_id:firstMail }
    messages.push(held)
    const snapshot = structuredClone(held)
    await expect(arrive(input.inboundEmailMessageId,'2026-10-01T08:15:00Z'))
      .rejects.toThrow('ediel_inbound_original_persistence_required')
    expect(messages).toEqual([snapshot])
    expect(parses).toHaveLength(1)
    expect(parses[0]).toMatchObject({inbound_email_message_id:input.inboundEmailMessageId, validation_report:{
      interchangeService:{ombudContrl:{outcome:'negative',rejectingDefectIds:['A-UNB-DUBBLETT']}}}})
    expect([events,effects,observations,io.commits]).toEqual([[],[],[],[]])
    expect(io.task).not.toHaveBeenCalled()
    expect(io.smtp).not.toHaveBeenCalled()
    return
  }
  // The second physical delivery is picked up before the first. Its parse
  // is retained for retry, but it cannot take ownership of the original.
  const sourceMail = (mailId:string,at:string,uid:number) => {
    const mime=['MIME-Version: 1.0','Content-Type: text/plain','',original.raw_payload].join('\r\n')
    return {id:mailId,company_id:null,environment:'test',mailbox_id:id(19),received_at:at,updated_at:at,
      raw_email:mime,body_text:original.raw_payload,raw_edifact_payload:original.raw_payload,has_attachments:false,
      imap_uid_validity:17,imap_uid:uid,imap_account_scope:'a'.repeat(64),imap_folder:'INBOX',
      received_at_source:'imap_internal_date',raw_mailbox_bytes_sha256:digest(mime),raw_message_sha256:digest(mime),
      sender_ediel_id:'90001',interchange_reference:'ORIGINAL',match_payload:{},
      ediel_mailboxes:{id:id(19),company_id:null,environment:'test',metadata:{scope:'platform_shared'}}}
  }
  if(reversed){
    mails.push(sourceMail(firstMail,'2026-10-01T08:00:00Z',51),sourceMail(input.inboundEmailMessageId,'2026-10-01T08:15:00Z',52))
    // Teknisk Ediel-anvisning s. 13 och 25: brevlådans tid visar att den här filen är den senaste. Den avvisas
    // med negativ CONTRL, inget läses ur den och den första filen behandlas som vanligt.
    expect(await run(input.inboundEmailMessageId)).toMatchObject({status:'manual_review',companyId:null,parseResultId:null})
    const later=mails.find(mail=>mail.id===input.inboundEmailMessageId)!, kept=structuredClone(later)
    expect(later).toMatchObject({company_id:null,match_status:'interchange_file_rejected',match_payload:{authorizesBusinessEffect:false,interchangeService:{ombudContrl:{
      status:'planned',dispatch:'technical_endpoint_contrl',sent:false,outcome:'negative',rejectingDefectIds:['A-UNB-DUBBLETT']}}}})
    const plan=(later.match_payload as {interchangeService:{ombudContrl:{rawPayload:string;rawPayloadSha256:string}}}).interchangeService.ombudContrl
    expect(plan.rawPayloadSha256).toBe(digest(plan.rawPayload))
    expect(tokenizeEdifact(plan.rawPayload).segments.filter(s=>s.tag==='UCI').map(s=>s.raw)).toEqual(['UCI+ORIGINAL+90001:ZZ:S+90002:ZZ:R+4'])
    expect([parses,messages,events,effects,observations,io.commits]).toEqual([[],[],[],[],[],[]])
    // Samma rad sparas igen när svaret har prövats.
    expect(new Set(cases.map(row=>row.id)).size).toBe(1)
    for(const row of cases)expect(row).toMatchObject({company_id:null,inbound_email_message_id:input.inboundEmailMessageId,status:'open'})
    expect(await run(firstMail)).toMatchObject({status:'processed',companyId:input.companyId})
    expect(later).toEqual(kept)
    expect(observations.map(r=>r.classification)).toEqual(['first_reception'])
    expect(effects).toMatchObject([{filters:{id:id(15),company_id:input.companyId},update:{status:'business_response_received'}}])
    expect([messages.length,parses.length,io.commits.length]).toEqual([1,1,0])
    expect(parses[0]).toMatchObject({validation_report:{interchangeService:{ombudContrl:{outcome:'positive',rejectingDefectIds:[]}}}})
    expect(io.smtp).not.toHaveBeenCalled()
    return
  }
  expect(await arrive(firstMail,'2026-10-01T08:00:00Z')).toMatchObject({status:'processed',companyId:input.companyId})
  expect(effects).toMatchObject([{filters:{id:id(15),company_id:input.companyId},update:{status:'business_response_received'}}])
  const prior=JSON.parse(JSON.stringify(messages))
  expect(await arrive(input.inboundEmailMessageId,'2026-10-01T08:15:00Z')).toMatchObject({status:'protocol_response_prepared',companyId:input.companyId})
  expect(observations.map(r=>[r.classification,r.isReplay])).toEqual([['first_reception',false],['protocol_duplicate',false]])
  const state={mails,messages,parses,events,effects,saved,commits:io.commits}
  await db.query('insert into proof_snapshot values ($1::jsonb)',[JSON.stringify(state)])
  const persisted=JSON.parse(JSON.stringify(state))
  const archive=await db.dumpDataDir()
  await db.close()
  for(const rows of [mails,messages,parses,events,effects,io.commits]) rows.splice(0)
  saved=null
  db=new PGlite({loadDataDir:archive})
  const restored=(await db.query<{data:typeof state}>('select data from proof_snapshot')).rows[0].data
  expect(restored).toEqual(persisted)
  for(const [k,rows] of Object.entries(state)) if(Array.isArray(rows))rows.push(...restored[k as 'mails'])
  saved=restored.saved
  vi.setSystemTime(new Date('2026-10-01T08:32:00Z'))
  io.smtp.mockImplementation(()=>{throw Error('replay must not requalify SMTP')})
  expect(await run(input.inboundEmailMessageId)).toMatchObject({status:'protocol_response_prepared',companyId:input.companyId})
  expect(messages).toEqual(prior)
  expect(messages).toHaveLength(1)
  expect(observations[2]).toEqual({...observations[1],isReplay:true})
  expect((await db.query('select inbound_email_message_id,classification from gridex_ediel_inbound_receptions.receptions order by classification')).rows)
    .toEqual([{inbound_email_message_id:firstMail,classification:'first_reception'},{inbound_email_message_id:input.inboundEmailMessageId,classification:'protocol_duplicate'}])
  expect((await db.query('select id from gridex_ediel_inbound_receptions.response_requests')).rows).toEqual([{id:observations[1].responseRequestId}])
  expect(saved).toEqual(persisted.saved)
  expect(effects).toEqual(persisted.effects)
  expect(parses.slice(0,2)).toEqual(persisted.parses)
  expect(events).toHaveLength(1)
  expect(effects).toHaveLength(1)
  expect(io.task).not.toHaveBeenCalled()
  expect(io.smtp).toHaveBeenCalledTimes(1)
  expect(io.commits).toHaveLength(1)
  expect(io.commits[0]).toMatchObject({p_company_id:input.companyId,p_source_message_id:input.sourceMessageId,
    p_inbound_email_message_id:input.inboundEmailMessageId,p_actor_user_id:input.actorUserId})
  const draft=(io.commits[0].p_draft as {rawPayload:string}).rawPayload
  for(const segment of ['DTM+178:202610010915:203','RFF+ACW:DOC','ERC+40::260','FTX+AAO++103::260+Dubblett av meddelandet',
    'RFF+Z07:735123456789012345','RFF+LI:ORIGINAL-LI']) expect(draft).toContain(segment)
  const order=[firstMail,input.inboundEmailMessageId,input.inboundEmailMessageId]
  expect(parses.map(row=>row.inbound_email_message_id)).toEqual(order)
  const firstIndex=0
  for(const [index,row] of parses.entries()){
    const report=row.validation_report as {interchangeService:{ombudContrl:{rawPayload:string;rawPayloadSha256:string}}}
    const plan=report.interchangeService.ombudContrl
    expect(plan).toMatchObject({status:'planned',dispatch:'technical_endpoint_contrl',sent:false,
      outcome:index!==firstIndex?'negative':'positive',rejectingDefectIds:index!==firstIndex?['A-UNB-DUBBLETT']:[]})
    expect(plan.rawPayloadSha256).toBe(digest(plan.rawPayload))
    expect(tokenizeEdifact(plan.rawPayload).segments.filter(s=>s.tag==='UCI').map(s=>s.raw))
      .toEqual(['UCI+ORIGINAL+90001:ZZ:S+90002:ZZ:R+'+(index!==firstIndex?'4':'1')])
  }
  const bytes=(row:Row)=>(row.validation_report as {interchangeService:{ombudContrl:{rawPayload:string}}}).interchangeService.ombudContrl.rawPayload
  const duplicates=parses.filter(row=>row.inbound_email_message_id===input.inboundEmailMessageId)
  expect(duplicates).toHaveLength(2)
  expect(new Set(duplicates.map(bytes)).size,'CONTRL draft for same duplicate after +17 min').toBe(1)
  // The protected retry may use just the time of the prior qualified plan.
  // Never reuse raw bytes or proceed to the business or 103 ports on drift.
  const stored = (duplicates[0].validation_report as {interchangeService:{ombudContrl:Row}}).interchangeService
  const retained = stored.ombudContrl
  for (const mismatch of [{mailboxId:id(18)}, {environment:'production'}, {sourceSha256:'0'.repeat(64)},
      {sent:true}, {rawPayload:bytes(parses[firstIndex])}, {rawPayloadSha256:digest(bytes(parses[firstIndex]))},
      {plannedAt:'2026-10-01T08:18:00.000Z'}, {plannedAt:null}]) {
    stored.ombudContrl = {...retained,...mismatch}
    await expect(run(input.inboundEmailMessageId)).rejects.toThrow('inbound_reuse_source_changed')
    expect(parses).toHaveLength(order.length)
    expect(effects).toHaveLength(1)
    expect(io.commits).toHaveLength(1)
  }
  stored.ombudContrl = retained
  // Replaying the first mail after the duplicate arrived now finds a second
  // UNB. Conversely the earlier mail may disappear from the live lookup.
  await expect(run(firstMail)).rejects.toThrow('inbound_reuse_source_changed')
  mails.splice(mails.findIndex(mail => mail.id === firstMail), 1)
  await expect(run(input.inboundEmailMessageId)).rejects.toThrow('inbound_reuse_source_changed')
  expect(parses).toHaveLength(order.length)
  expect(effects).toHaveLength(1)
  expect(io.commits).toHaveLength(1)
  }finally{vi.useRealTimers();await db.close()}
},60000)
