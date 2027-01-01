// r4456: F-037, KQ1, KRAV-7E88640-LUCKA
// En mottagen fil utan fält 311 (UNB 0026) får sin CONTRL med samma tomma 0026. Riktig mottagning, motor, kvittensmotor,
// kö och databas. Bara själva överlämningen till servern är lokal, och alla uppgifter är påhittade.
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ACTOR, ADDRESS, B, file, ID_A, ID_B, id, MEMBER_A, MEMBER_B, OPERATOR, prepareSharedAddress, prodat, SENDER, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }> }))
const external = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
const handed = vi.hoisted(() => [] as Array<{ company: string | null; to: string | null; environment: string | null; payload: string | null }>)
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: external }) } }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: async (message: { id: string; company_id: string | null; receiver_email: string | null; environment: string | null; raw_payload: string | null }) => {
  handed.push({ company: message.company_id, to: message.receiver_email, environment: message.environment, payload: message.raw_payload })
  const at = new Date().toISOString()
  // Överlämningen är lokal och har inget externt kvitto. Provet sätter bara sändtiden, som i driftsveckan.
  await s.seed(`update ediel_messages set status='sent',message_sent_at='${at}' where id='${message.id}'`)
  return { messageId: `<prov-${handed.length}@example.invalid>`, dispatchObservedAt: at, delivery: 'new_acceptance' }
} }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: async () => undefined }))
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
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { processEdielOutbox } from '@/lib/ediel/outbox/processEdielOutbox'
import { openTestSystemReplyRoutes } from '@/lib/ediel/replyRoutes'

const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))
const DDQ = '23-DDQ-PRODAT'
/** Fält 311 som det kom: borta, tomt med ett följande fält, eller ifyllt. */
const reference311 = { saknas: "'", tomt: "++++1'", finns: `++${DDQ}'` } as const
const wire = (value: keyof typeof reference311, reference = 'FIL1', receiver = ID_A) => file([prodat('1', receiver)], reference).replace(`++${DDQ}'`, reference311[value])
const unb = (raw: string) => raw.split("'").find(part => part.startsWith('UNB+'))!.split('+')
const uci = (raw: string) => raw.split("'").filter(part => part.startsWith('UCI+'))
const seen: string[] = []
const answerTasks = async () => (await s.rows<{ id: string; company_id: string; missing: boolean }>(`select id,company_id,coalesce(metadata->'contrlMissing'='true',false) missing from customer_operation_tasks where task_type='ediel_answer_review' and status='open'`)).filter(task => !seen.includes(task.id))
const routeTasks = async () => (await s.rows<{ id: string; company_id: string }>(`select id,company_id from customer_operation_tasks where metadata->>'source'='ediel_reply_route' and status='open'`)).filter(task => !seen.includes(task.id))
const state = async () => JSON.stringify([await s.rows(`select message from ediel_message_events where event_status='warning'`), await s.blocked(), await s.cases(), await s.mails()])

beforeAll(async () => {
  for (const [key, value] of Object.entries(SMTP_ENV)) vi.stubEnv(key, value)
  await stack.start(async db => {
    await prepareSharedAddress(db)
    await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog', 'gridex_ediel_common_header.source_editions', 'gridex_ediel_header_negative_birth.guide_extensions'])
    await db.exec(`set session_replication_role=replica; insert into ediel_message_profiles(rule_pack_id,message_code,direction,business_process,profile_key,profile,is_enabled)
      select id,'E66','inbound','metering_values','UTILTS:E66:'||guide_version||':r'||guide_revision,jsonb_build_object('family','UTILTS','messageCode','E66','guideVersion',guide_version,'guideRevision',guide_revision,'senderRole','grid_owner','receiverRole','supplier','canonicalDirection','inbound','source','canonical-db-rule-pack'),true from ediel_rule_packs where family='UTILTS' and guide_version='E5SE5A' and guide_revision='4';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select id,'E66','inbound',true,true,true,true from ediel_rule_packs where family='UTILTS' and guide_version='E5SE5A' and guide_revision='4'; set session_replication_role=origin`)
    // Bolagen är i drift. Bara då bevakas en rutt som saknas.
    await db.exec(`set session_replication_role=replica; insert into ediel_production_state(company_id,state) values ('${A}','live'),('${B}','live') on conflict (company_id) do update set state='live'; set session_replication_role=origin`)
    await applyForwardMigration(db, '20270120647001_contrl_without_application_reference')
    await applyForwardMigration(db, '20270120680625_mirror_prodat_reply_subaddress')
  })
}, 600_000)
afterAll(async () => { expect(external).not.toHaveBeenCalled(); vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => {
  await s.clear(); handed.length = 0
  await s.seed('delete from gridex_ediel_header_negative_birth.receipts; delete from gridex_ediel_common_header.sources')
  seen.splice(0, seen.length, ...(await s.rows<{ id: string }>('select id from customer_operation_tasks')).map(task => task.id))
}, 60_000)

describe('CONTRL på en fil utan fält 311', () => {
  it.each(['saknas', 'tomt', 'finns'] as const)('%s: samma värde som originalet, köad, sänd och ingen uppgift', async value => {
    const raw = wire(value)
    s.deliver(raw)
    expect((await s.runJob()).debug.autoProcessErrors).toEqual([])
    const [source] = (await s.inbound()).filter(row => row.company_id === A)
    expect(source.raw_payload).toBe(raw)
    const answers = await s.contrl()
    expect(answers, await state()).toMatchObject([{ company_id: A, ack_outcome: 'positive', related_message_id: source.id }])
    expect(uci(answers[0].raw_payload)).toEqual([`UCI+FIL1+${SENDER}:ZZ+${ADDRESS}:ZZ+1`])
    expect(unb(answers[0].raw_payload)[7] ?? '').toBe(value === 'finns' ? DDQ : '')
    expect(await s.rows(`select company_id,status from ediel_outbox where message_family='CONTRL'`)).toEqual([{ company_id: A, status: 'queued' }])
    expect((await answerTasks()).filter(task => task.missing)).toEqual([])
    expect(await routeTasks()).toEqual([])
    expect(JSON.parse(await s.visibleTo(MEMBER_B, 'ediel_messages'))).toEqual([])
    expect(await s.visibleTo(MEMBER_A, 'ediel_messages')).toContain(answers[0].id)

    const run = await processEdielOutbox({ environment: 'production', actorUserId: ACTOR, allCompanies: true })
    expect(run, JSON.stringify(run)).toMatchObject({ failed: 0, blocked: 0, deliveryUncertain: 0, stoppedBy: 'queue_empty' })
    expect(handed.filter(item => item.payload === answers[0].raw_payload)).toEqual([{ company: A, to: 'motpart@example.invalid', environment: 'production', payload: answers[0].raw_payload }])
  }, 180_000)

  it('samma fil igen, och samma meddelande en gång till, ger ingen andra CONTRL på originalet', async () => {
    s.deliver(wire('saknas'))
    await s.runJob()
    const [first] = await s.contrl()
    await processInboundEdielMessage({ actorUserId: ACTOR, edielMessageId: first.related_message_id! })
    await s.seed(`update inbound_processing_jobs set status='queued',locked_at=null,locked_by=null`)
    await Promise.all([s.runJob(), s.runJob()])
    expect((await s.contrl()).map(row => row.id)).toEqual([first.id])
    // NY.54: en ny mottagning har sitt eget, negativa svar. Originalets positiva är fortfarande ett.
    s.deliver(wire('saknas'))
    await s.runJob()
    expect((await s.contrl()).filter(row => row.related_message_id === first.related_message_id).map(row => row.id)).toEqual([first.id])
    expect((await s.contrl()).filter(row => row.ack_outcome === 'positive')).toHaveLength(1)
  }, 180_000)

  it('ett syntaxfel får negativ CONTRL med samma tomma 0026', async () => {
    s.deliver(wire('saknas').replace(/UNT\+\d+/, 'UNT+99'))
    await s.runJob()
    const answers = await s.contrl()
    expect(answers, await state()).toMatchObject([{ ack_outcome: 'negative' }])
    expect(unb(answers[0].raw_payload)[7] ?? '').toBe('')
  }, 180_000)
})

describe('returvägen prövas som förut', () => {
  const profile = (company: string) => `where company_id='${company}' and receiver_ediel_id='${SENDER}'`
  const restore: string[] = []
  const change = async (apply: string, undo: string) => { restore.unshift(undo); await s.seed(apply) }
  afterEach(async () => { for (const undo of restore.splice(0)) await s.seed(undo) })
  async function held() {
    s.deliver(wire('saknas'))
    await s.runJob()
    expect(await s.contrl()).toEqual([])
    expect(await s.rows(`select id from ediel_outbox where message_family='CONTRL'`)).toEqual([])
    expect((await answerTasks()).map(({ company_id, missing }) => ({ company_id, missing })), await state()).toEqual([{ company_id: A, missing: true }])
  }

  it('okänd avsändare får ingen CONTRL och uppgiften ligger kvar', async () => {
    await change(`update ediel_route_profiles set receiver_ediel_id='77777' ${profile(A)}`, `update ediel_route_profiles set receiver_ediel_id='${SENDER}' where company_id='${A}' and receiver_ediel_id='77777'`)
    await held()
    expect((await routeTasks()).map(task => task.company_id)).toEqual([A])
  }, 180_000)

  it.each([
    ['avstängd rutt', `update communication_routes set is_active=false where id='${id(101)}'`, `update communication_routes set is_active=true where id='${id(101)}'`],
    ['annan brevlåda', `update ediel_route_profiles set mailbox='annan@example.invalid' ${profile(A)}`, `update ediel_route_profiles set mailbox='ediel@example.invalid' ${profile(A)}`],
    ['rutt för en annan familj', `update ediel_route_profiles set application_reference='23-DDQ-E66-S' ${profile(A)}`, `update ediel_route_profiles set application_reference='${DDQ}' ${profile(A)}`],
  ])('%s ger ingen CONTRL', async (_name, apply, undo) => { await change(apply, undo); await held() }, 180_000)

  const second = (address: string) => `
    insert into communication_routes(id,company_id,route_name,route_scope,environment_type,target_email,is_active,target_system) values ('${id(801)}','${A}','Svar 2','ediel_ack','production','${address}',true,'production_ediel');
    insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_active,is_enabled,sender_ediel_id,receiver_ediel_id,application_reference,mailbox,smtp_host,smtp_port)
      select '${id(802)}',company_id,'${id(801)}',environment,true,true,sender_ediel_id,receiver_ediel_id,'23-DGI-PRODAT',mailbox,smtp_host,smtp_port from ediel_route_profiles where id='${id(151)}'`
  const drop = `delete from ediel_route_profiles where id='${id(802)}'; delete from communication_routes where id='${id(801)}'`

  describe('SIM-17 – underadress i avsändarens UNB', () => {
    const sub = (raw = wire('finns')) => raw.replace(`+${SENDER}:ZZ+`, `+${SENDER}:ZZ:PRODAT+`)

    it.each([false, true])('svarar på filens underadress via den kända motpartens väg, registrerad = %s', async registered => {
      if (registered) await change(`update ediel_route_profiles set receiver_sub_address='PRODAT', receiver_subaddress='PRODAT', counterparty_subaddress='PRODAT' ${profile(A)}`,
        `update ediel_route_profiles set receiver_sub_address=null, receiver_subaddress=null, counterparty_subaddress=null ${profile(A)}`)
      s.deliver(sub())
      expect((await s.runJob()).debug.autoProcessErrors).toEqual([])
      const answers = await s.outbound()
      expect(answers.map(row => row.message_family).sort(), await state()).toEqual(['APERAK', 'CONTRL'])
      for (const answer of answers) {
        expect(unb(answer.raw_payload).slice(2, 4)).toEqual([`${ADDRESS}:ZZ`, `${SENDER}:ZZ:PRODAT`])
        if (answer.message_family === 'CONTRL') expect(uci(answer.raw_payload)[0]).toContain(`+${SENDER}:ZZ:PRODAT+${ADDRESS}:ZZ+`)
      }
      expect(await routeTasks()).toEqual([])
      const run = await processEdielOutbox({ environment: 'production', actorUserId: ACTOR, allCompanies: true })
      expect(run, JSON.stringify(run)).toMatchObject({ failed: 0, blocked: 0, deliveryUncertain: 0, stoppedBy: 'queue_empty' })
      expect(handed.map(item => item.to)).toEqual(['motpart@example.invalid', 'motpart@example.invalid'])
    }, 180_000)

    it.each([
      ['okänd avsändare', `update ediel_route_profiles set receiver_ediel_id='77777' ${profile(A)}`, `update ediel_route_profiles set receiver_ediel_id='${SENDER}' where id='${id(151)}'`],
      ['motstridig aktör', `update ediel_route_profiles set counterparty_ediel_id='77777' ${profile(A)}`, `update ediel_route_profiles set counterparty_ediel_id=null ${profile(A)}`],
      ['annan registrerad underadress', `update ediel_route_profiles set receiver_subaddress='ANNAN' ${profile(A)}`, `update ediel_route_profiles set receiver_subaddress=null ${profile(A)}`],
      ['flera möjliga returvägar', second('annan@example.invalid').replace('23-DGI-PRODAT', DDQ), drop],
    ])('%s ger ett ärende och inget svar', async (_title, apply, undo) => {
      await change(apply, undo)
      s.deliver(sub())
      await s.runJob()
      expect(await s.outbound()).toEqual([])
      expect((await answerTasks()).map(task => task.company_id), await state()).toContain(A)
    }, 180_000)

    it('begränsar kontrollerna till servern', async () => {
      for (const role of ['anon', 'authenticated', 'service_role']) {
        const [access] = await s.rows(`select
          has_function_privilege($1,'gridex_ediel_technical_ack.mirror_prodat_subaddress_v1(ediel_route_profiles,ediel_messages,jsonb,text)','execute') as helper,
          has_function_privilege($1,'public.ediel_ack_mirrors_prodat_subaddress_v1(uuid,text,uuid,uuid,uuid,text,text,text)','execute') as queued`, [role])
        expect(access).toEqual({ helper: false, queued: role === 'service_role' })
      }
    })

    it('kontrollerar vägen igen när ett annat mål tillkommit efter köläggning', async () => {
      s.deliver(sub())
      await s.runJob()
      expect(await s.outbound()).toHaveLength(2)
      await change(second('annan@example.invalid').replace('23-DGI-PRODAT', DDQ), drop)
      const run = await processEdielOutbox({ environment: 'production', actorUserId: ACTOR, allCompanies: true })
      expect(run, JSON.stringify(run)).toMatchObject({ sent: 0, blocked: 2 })
      expect(handed).toEqual([])
    }, 180_000)
  })

  it('två rutter till olika adresser är tvetydiga och hålls', async () => { await change(second('annan@example.invalid'), drop); await held() }, 180_000)

  it.each([
    ['olika certifikat', `receiver_certificate_id='${id(803)}'`],
    ['olika äldre certifikatfält', `certificate_id='${id(803)}'`],
    ['olika smtp_to', `smtp_to='annan@example.invalid'`],
    ['olika smtp_from', `smtp_from='annan@example.invalid'`],
  ])('två rutter till samma adress med %s hålls redan när svaret ska skapas', async (_name, difference) => {
    // Den avvikande rutten har lägst id och hade valts om skillnaden inte jämfördes.
    const lowest = second('motpart@example.invalid').replace(id(802), id(140))
    await change(`${lowest}; update ediel_route_profiles set ${difference} where id='${id(140)}'`, drop.replace(id(802), id(140)))
    await held()
    expect(await state()).toContain('ediel_technical_ack_route_unavailable')
  }, 180_000)

  it('två lika rutter till samma adress är samma returväg', async () => {
    await change(second('motpart@example.invalid').replace(id(802), id(140)), drop.replace(id(802), id(140)))
    s.deliver(wire('saknas'))
    await s.runJob()
    expect(await s.contrl(), await state()).toMatchObject([{ company_id: A, ack_outcome: 'positive' }])
  }, 180_000)

  it('ett bolags stängda rutt hindrar inte det andra bolagets CONTRL', async () => {
    await change(`update communication_routes set is_active=false where id='${id(101)}'`, `update communication_routes set is_active=true where id='${id(101)}'`)
    s.deliver(wire('saknas', 'FILA', ID_A)); s.deliver(wire('saknas', 'FILB', ID_B))
    await s.runJob()
    expect((await s.contrl()).map(row => [row.company_id, uci(row.raw_payload)[0].split('+')[1]]), await state()).toEqual([[B, 'FILB']])
    expect((await answerTasks()).filter(task => task.missing).map(task => task.company_id)).toEqual([A])
  }, 180_000)
})

/** Ett E66 utan fält 311. */
const utilts = () => {
  const body = ['UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+E66::260+DOKU1+9+AB', 'DTM+137:202612220800:203', 'DTM+735:?+0100:406', 'MKS+23+E02::260', `NAD+MS+${SENDER}::260`, `NAD+MR+${ID_A}::260`, 'NAD+DDQ', 'IDE+24+SERIE1',
    'LOC+172+735999100000000014::9', 'LOC+239+TES::SVK', 'PIA+5+8716867000030::9', 'DTM+324:202612010000202612020000:Z13', 'DTM+597:202612020000:203', 'STS+7++E88::260', 'MEA+AAZ++KWH', 'SEQ++1', 'DTM+597:202612010000:203', 'QTY+220:10']
  return `UNA:+.? 'UNB+UNOC:3+${SENDER}:ZZ+${ADDRESS}:ZZ+261222:0800+UTILTS1'${body.join("'")}'UNT+${body.length + 1}+1'UNZ+1+UTILTS1'`
}
it('UTILTS utan fält 311 får CONTRL på en rutt för UTILTS, aldrig på en rutt för PRODAT', async () => {
  const change = (reference: string) => s.seed(`update ediel_route_profiles set application_reference='${reference}' where id='${id(151)}'`)
  s.deliver(utilts())
  const first = await s.runJob()
  expect((await s.inbound()).map(row => row.message_family), JSON.stringify(first.debug.autoProcessErrors)).toEqual(['UTILTS'])
  expect(await s.contrl()).toEqual([])
  await s.clear()
  await change('23-DDQ-E66-S')
  try {
    s.deliver(utilts())
    await s.runJob()
    const answers = await s.contrl()
    expect(answers, await state()).toMatchObject([{ company_id: A, ack_outcome: 'positive' }])
    expect(unb(answers[0].raw_payload)[7] ?? '').toBe('')
  } finally { await change(DDQ) }
}, 180_000)

it('testmiljön (TGT) följer samma väg och sänder bara på testrutten', async () => {
  const tables = ['tenant_ediel_profiles', 'tenant_actor_identifiers', 'tenant_actor_roles', 'ediel_actor_settings', 'tenant_counterparty_relations', 'ediel_route_profiles', 'ediel_mailboxes']
  const move = (environment: string) => s.seed([...tables.map(table => `update ${table} set environment='${environment}'`), `update communication_routes set environment_type='${environment === 'test' ? 'tgt_test' : environment}'`].join(';'))
  await move('test')
  try {
    s.deliver(wire('saknas').replace("+FIL1'", "+FIL1++++++1'"))
    await s.seed('update ediel_mailboxes set last_polled_at=null,locked_at=null,locked_by=null')
    const response = await POST(new NextRequest('https://ops.example.invalid/api/internal/inbound-mail/cron?environment=test', { method: 'POST', headers: { authorization: 'Bearer prov' } }))
    expect(response.status).toBe(200)
    const answers = await s.contrl()
    expect(answers, await state()).toMatchObject([{ company_id: A, ack_outcome: 'positive' }])
    expect(unb(answers[0].raw_payload)[7]).toBe('')
    expect(unb(answers[0].raw_payload)[11]).toBe('1')
    const run = await processEdielOutbox({ environment: 'test', actorUserId: ACTOR, allCompanies: true })
    expect(run, JSON.stringify(run)).toMatchObject({ failed: 0, blocked: 0 })
    expect(handed).toContainEqual({ company: A, to: 'motpart@example.invalid', environment: 'test', payload: answers[0].raw_payload })
  } finally { await move('production') }
}, 180_000)

it('testsystemet får sin CONTRL på testadressen när dess svarsrutt är öppnad', async () => {
  // Rutten öppnas före drift, som i ordningen för ett nytt bolag.
  await s.seed(`update ediel_production_state set state='disabled' where company_id='${A}'`)
  expect((await openTestSystemReplyRoutes({ companyId: A, actorUserId: OPERATOR })).problems).toEqual([])
  s.deliver(wire('saknas').replaceAll(SENDER, '91100').replace('91100:ZZ', '91100:ZZ:PRODAT'))
  await s.runJob()
  expect(await s.contrl(), await state()).toMatchObject([{ company_id: A, ack_outcome: 'positive' }])
  expect(await s.rows(`select receiver_email,coalesce(application_reference,'') reference from ediel_messages where direction='outbound' and message_family='CONTRL'`)).toEqual([{ receiver_email: '91100@ediel.se', reference: '' }])
  const run = await processEdielOutbox({ environment: 'production', actorUserId: ACTOR, allCompanies: true })
  expect(run, JSON.stringify(run)).toMatchObject({ failed: 0, blocked: 0 })
  expect(handed.map(item => item.to)).toContain('91100@ediel.se')
  await s.seed(`update ediel_production_state set state='live' where company_id='${A}'`)
}, 180_000)

describe('spärren för utgående filer', () => {
  it('släpper bara en CONTRL vars original saknar värdet', async () => {
    s.deliver(wire('saknas'))
    await s.runJob()
    const [answer] = await s.contrl()
    const again = (changes: string) => stack.db().query(`insert into ediel_messages select (jsonb_populate_record(m,'{"id":"${id(990)}"}'::jsonb||${changes})).* from ediel_messages m where id=$1`, [answer.id])
    for (const family of ['APERAK', 'UTILTS_ERR', 'PRODAT', 'UTILTS']) await expect(again(`'{"message_family":"${family}"}'::jsonb`), family).rejects.toThrow()
    await expect(again(`jsonb_build_object('raw_payload',replace(m.raw_payload,'UCI+FIL1','UCI+FIL2'))`)).rejects.toThrow()

    await s.clear()
    s.deliver(wire('finns', 'FIL3'))
    await s.runJob()
    const [filled] = await s.contrl()
    await expect(stack.db().query(`insert into ediel_messages select (jsonb_populate_record(m,jsonb_build_object('id','${id(991)}','application_reference',null,'raw_payload',replace(m.raw_payload,'++${DDQ}'||chr(39),chr(39))))).* from ediel_messages m where id=$1`, [filled.id])).rejects.toThrow()
  }, 180_000)

  it('hjälpfunktionen kan inte anropas utifrån', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) expect(await s.rows(`select has_function_privilege($1,'gridex_ediel_technical_ack.contrl_route_without_reference_v1(ediel_route_profiles,text,text)','execute') allowed`, [role])).toEqual([{ allowed: false }])
  })
})
