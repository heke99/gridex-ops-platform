// r4456: 12.4, NY.54, NY.20, R5.22, TR.28
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, B, ACTOR, AGENT, MEMBER_A, MEMBER_B, ADDRESS, file, ID_A, ID_B, prepareSharedAddress, prodat, SENDER, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }> }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: async () => 'a2210000-0000-4000-8000-000000000013' }))
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile', () => ({ resolveNormalSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return { ...actual, pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
    const stored: string[] = []
    for (const { uid, source } of inbox.sources.splice(0)) stored.push((await actual.storeMailboxFetchMessage({ mailbox: box, message: { uid, internalDate: new Date(Date.now() - 60_000 + uid * 1000), source },
      transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 } })).id)
    return { mailboxId: box.id, mailboxName: box.mailbox_name, companyId: box.company_id, environment: box.environment, outcome: 'complete', fetched: stored.length, stored: stored.length, deduped: 0, errors: [], inboundEmailMessageIds: stored, dedupedInboundEmailMessageIds: [] }
  } }
})

import { POST } from '@/app/api/internal/inbound-mail/cron/route'
const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))
beforeAll(async () => {
  for (const [key, value] of Object.entries(SMTP_ENV)) vi.stubEnv(key, value)
  await stack.start(async db => {
    await prepareSharedAddress(db,'20270120573002')
    await insertMigrationReferenceRows(db,['gridex_correction_process.epochs','gridex_ediel_retention.process_class_catalog'])
    await db.exec(`set session_replication_role=replica;
      insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
        select company_id,environment,actor_id,'energy_service_company',valid_from from tenant_actor_roles where company_id='${AGENT}' and role_code='electricity_supplier';

      insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select id,'Z14','N','inbound','metering_permission_rejected','PRODAT:Z14:N:26.A:r3',
      '{"family":"PRODAT","messageCode":"Z14","transactionSubtype":"N","guideVersion":"26.A","guideRevision":"3","senderRole":"grid_owner","receiverRole":"esco","reasonForTransaction":"Z96","source":"canonical-db-rule-pack","businessEvent":"metering_reporting_permission_rejected","businessProcess":"metering_permission_rejected","semanticSource":"Swedish PRODAT 26.A","canonicalDirection":"inbound","semanticHardeningVersion":"2026-08-22.prodat-26a.v1"}',true
      from ediel_rule_packs where family='PRODAT' and guide_version='26.A';
      insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select id,'Z14','N','inbound',true,true,true,true from ediel_rule_packs where family='PRODAT' and guide_version='26.A';
      set session_replication_role=origin`)
  })
}, 600_000)
afterAll(async () => { expect(delivery).not.toHaveBeenCalled(); vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => { await s.clear() }, 60_000)

it.each(['reference','LIN+1','LIN+1++ ','LIN+1 ','UD','IT','UNZ'])('%s',async part=>{
  const z14 = part.startsWith('LIN')
  const denial = ["UNH+1+PRODAT:D:97A:UN:E2SE6A","BGM+Z14+DOK1+9+AB","DTM+137:202612220800:203","DTM+ZZZ:1:805", "NAD+FR+"+SENDER+":160:SVK+++++++SE","NAD+DO+"+ADDRESS+":160:SVK+++++++SE", part,"CCI++Z13","CAV+Z96","CCI++Z23","CAV+A76","RFF+LI:ARENDE-1","UNT+13+1",""].join("'")
  const party = part === 'UNZ' ? 'UD' : part
  const children = [prodat('1', ID_A), prodat('2', ID_B)].map(text =>
    text.split("'").map(seg => seg.startsWith('NAD+' + party + '+') ? seg.replace(/\+SE$/, '+  ') : seg).join("'"))
  const wire = z14 ? file([denial]).replace('23-DDQ','23-DGI') : file(children)
  await s.seed("update ediel_route_profiles set application_reference='"+(z14?'23-DGI-PRODAT':'23-DDQ-PRODAT')+"' where company_id='"+AGENT+"'")
  s.deliver(part==='UNZ' ? wire.replace('UNZ+2+','UNZ+02+') : wire)
  const run = await s.runJob()
  expect(run.debug.autoProcessErrors).toEqual([])
  if (part==='UNZ') {
    // Sedan 20270103150000 sparas filen som ett original utan bolag och får en negativ CONTRL.
    expect(await s.inbound()).toMatchObject([{ company_id: null, raw_payload: wire.replace('UNZ+2+', 'UNZ+02+') }])
    expect((await s.outbound()).map(m => [m.message_family, m.ack_outcome])).toEqual([['CONTRL', 'negative']])
    expect(await s.mails()).toMatchObject([{match_status:'interchange_file_rejected',processing_status:'manual_review'}])
    return
  }
  const received = await s.inbound()
  expect(received).toHaveLength(z14 ? 1 : 3)
  expect(received.find(m => m.company_id === (z14 ? AGENT : null))?.raw_payload).toBe(wire)
  if (!z14) for (const [i, company] of [A, B].entries()) {
    expect(received.find(m => m.company_id === company)?.raw_payload).toBe(file([children[i]]))
  }
  expect((await s.outbound()).filter(m => m.message_family === 'APERAK').map(m => m.ack_outcome))
    .toEqual(z14 ? [] : ['negative','negative'])
  expect((await s.contrl()).map(m=>m.ack_outcome)).toEqual(['positive'])
},120000)

// r4456: 12.4b, NY.20, ACK-FRIST-30MIN, NY.54
it.each(['Z04 FR', 'Z04 DO', 'Z14 FR', 'Z14 DO', 'Z04 FR omitted', 'Z14 DO omitted'])('holds APERAK for %s without country', async scenario => {
  const [code, role, omitted] = scenario.split(' ')
  const z14 = code === 'Z14'
  const denial = ['UNH+1+PRODAT:D:97A:UN:E2SE6A','BGM+Z14+DOK1+9+AB','DTM+137:202612220800:203','DTM+ZZZ:1:805',
    'NAD+FR+'+SENDER+':160:SVK+++++++SE','NAD+DO+'+ADDRESS+':160:SVK+++++++SE','LIN+1','CCI++Z13','CAV+Z96','CCI++Z23','CAV+A76','RFF+LI:ARENDE-1','UNT+13+1',''].join("'")
  const children = (z14 ? [denial] : [prodat('1', ID_A), prodat('2', ID_B)]).map(text =>
    text.split("'").map(seg => seg.startsWith('NAD+' + role + '+') ? seg.replace(/\+SE$/, omitted ? '' : '+  ') : seg).join("'"))
  const wire = z14 ? file(children).replace('23-DDQ','23-DGI') : file(children)
  await s.seed("update ediel_route_profiles set application_reference='"+(z14?'23-DGI-PRODAT':'23-DDQ-PRODAT')+"' where company_id='"+AGENT+"'")
  s.deliver(wire)
  const run = await s.runJob()
  const received = await s.inbound()
  expect(run.debug.autoProcessErrors).toEqual([])
  expect((await s.contrl()).map(m=>m.ack_outcome)).toEqual(['positive'])
  expect((await s.outbound()).filter(m=>m.message_family==='APERAK')).toEqual([])
  expect(received.find(m=>m.company_id===(z14?AGENT:null))?.raw_payload).toBe(wire)
  for(const [i, company] of (z14?[AGENT]:[A,B]).entries()){
    const source=received.find(m=>m.company_id===company)!
    expect(source.raw_payload).toBe(z14?wire:file([children[i]]))
    await processInboundEdielMessage({ actorUserId: ACTOR, edielMessageId: source.id })
    const tasks=await s.rows(`select t.company_id,t.task_type,t.description,t.status,t.due_at=m.message_received_at+interval '30 min' timely
      from customer_operation_tasks t join ediel_messages m on t.metadata->>'edielMessageId'=m.id::text where m.id=$1`,[source.id])
    expect(tasks).toEqual([{company_id:company,task_type:'ediel_response_risk',status:'open',timely:true,description:expect.stringMatching(role==='FR'?/avsändarens land/i:/mottagarens land/i)}])
    if (z14 && omitted) {
      // En för sen uppgift får inte ersätta bevakningen av den obesvarade raden.
      await s.rows(`update customer_operation_tasks set due_at=due_at+interval '1 second'
        where company_id=$1 and task_type='ediel_response_risk' and metadata->>'edielMessageId'=$2`, [company,source.id])
      await s.rows('select public.ediel_record_prodat_answer_review_v1($1,$2)', [company,source.id])
      expect(await s.rows(`select t.status,t.metadata->'openLines' as lines,t.due_at=m.message_received_at+interval '30 min' timely
        from customer_operation_tasks t join ediel_messages m on m.id::text=t.metadata->>'edielMessageId'
        where t.company_id=$1 and t.task_type='ediel_answer_review' and m.id=$2`,[company,source.id]))
        .toEqual([{status:'open',lines:[1],timely:true}])
    }
  }
},120000)

it('holds only the Z04 whose parties lack a country and leaves the other company its own answer', async () => {
  const first = prodat('1', ID_A).split("'").map(seg =>
    /^NAD\+(FR|DO)\+/.test(seg) ? seg.replace(/\+SE$/, '+  ') : seg).join("'")
  await s.seed("update ediel_route_profiles set application_reference='23-DDQ-PRODAT' where company_id='"+AGENT+"'")
  s.deliver(file([first, prodat('2', ID_B)]))
  expect((await s.runJob()).debug.autoProcessErrors).toEqual([])
  expect((await s.contrl()).map(m => m.ack_outcome)).toEqual(['positive'])
  expect((await s.outbound()).filter(m => m.message_family === 'APERAK')).toMatchObject([{ company_id: B, ack_outcome: 'negative' }])
  const source = (await s.inbound()).find(m => m.company_id === A)!
  expect(source.raw_payload).toBe(file([first]))
  // Filens gemensamma syntaxkvittens gäller båda delarna.
  const parts = (await s.inbound()).filter(m => m.company_id === A || m.company_id === B)
  expect(parts.map(m => m.company_id).sort()).toEqual([A, B].sort())
  for (const part of parts) {
    expect(await s.rows('select public.ediel_read_file_acknowledgement_v1($1,$2) as ack', [part.company_id, part.id]))
      .toMatchObject([{ ack: { outcome: 'positive' } }])
  }
  expect(await s.rows(`select t.company_id,t.status,t.metadata->'openLines' as lines
    from customer_operation_tasks t join ediel_messages m
      on m.company_id=t.company_id and t.metadata->>'edielMessageId'=m.id::text
    where t.task_type='ediel_answer_review' and t.status='open'
      and t.metadata->'contrlMissing'='true'::jsonb
      and public.ediel_read_file_acknowledgement_v1(m.company_id,m.id)->>'outcome'='positive'`)).toEqual([])
  const own = await s.visibleTo(MEMBER_A, 'customer_operation_tasks')
  expect(own).toContain(source.id)
  expect(own).toContain('avsändarens land (FR) och mottagarens land (DO)')
  expect(await s.visibleTo(MEMBER_B, 'customer_operation_tasks')).not.toContain(source.id)
}, 120000)
