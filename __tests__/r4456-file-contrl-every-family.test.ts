// r4456: NY.54, R5.20, PROV.A14
// En CONTRL per fil på en adress som flera bolag delar, även när filen har fel, kommer igen eller innehåller UTILTS,
// APERAK eller CONTRL. Riktig mottagning, motor, kvittensmotor och databas. Inget sänds och alla uppgifter är påhittade.
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { withLegacyActorCollision } from './helpers/legacyAmbiguousActorFixture'
import { applyE66Series } from './helpers/e66SeriesMigrations'
import { applyForwardMigration } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ACTOR, ADDRESS, AGENT, B, file, ID_A, ID_B, id, OPERATOR, prepareSharedAddress, prodat, SENDER, sharedAddress, SMTP_ENV, UNKNOWN } from './helpers/sharedAddressStack'

const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer; at?: Date; box?: string }> }))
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
    const mine = inbox.sources.filter(letter => (letter.box ?? null) === (box.mailbox_name === 'Reserv' ? box.id : null))
    inbox.sources = inbox.sources.filter(letter => !mine.includes(letter))
    for (const { uid, source, at } of mine) stored.push((await actual.storeMailboxFetchMessage({ mailbox: box, message: { uid, internalDate: at ?? new Date(Date.now() - 60_000 + uid * 1000), source },
      transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 } })).id)
    return { mailboxId: box.id, mailboxName: box.mailbox_name, companyId: box.company_id, environment: box.environment, outcome: 'complete', fetched: stored.length, stored: stored.length, deduped: 0, errors: [], inboundEmailMessageIds: stored, dedupedInboundEmailMessageIds: [] }
  } }
})

import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { listHeldPackagingContrls, queueHeldFileContrl, releaseHeldPackagingContrl } from '@/lib/ediel/ack/heldPackagingContrl'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'

const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))

const UTILTS_REFERENCE = '23-DDQ-E66-S'
const count = (segments: string[], n: string) => [...segments, `UNT+${segments.length + 1}+${n}`, ''].join("'")
const aperak = (n: string, receiver: string) => count([`UNH+${n}+APERAK:D:96A:UN:E2SE6A`, 'BGM+++34', 'DTM+137:202612220900:203', 'DTM+178:202612220800:203', `RFF+ACW:SAKNAS${n}`,
  `NAD+FR+${SENDER}:160:SVK+++++++SE`, `NAD+DO+${receiver}:160:SVK+++++++SE`, 'ERC+100::260', 'FTX+AAO+++OK', `RFF+LI:ARENDE-${n}`], n)
const contrl = (n: string) => count([`UNH+${n}+CONTRL:2:2:UN:EDIEL2`, `UCI+FINNS${n}+${ADDRESS}:ZZ+${SENDER}:ZZ+1`], n)
const e66 = (n: string, receiver: string) => count([`UNH+${n}+UTILTS:D:02B:UN:E5SE5A`, `BGM+E66::260+DOKU${n}+9+AB`, 'DTM+137:202612220800:203', 'DTM+735:?+0100:406', 'MKS+23+E02::260', `NAD+MS+${SENDER}::260`,
  `NAD+MR+${receiver}::260`, 'NAD+DDQ', `IDE+24+SERIE${n}`, 'LOC+172+735999100000000014::9', 'LOC+239+TES::SVK', 'PIA+5+8716867000030::9', 'DTM+324:202612010000202612020000:Z13', 'DTM+597:202612020000:203', 'STS+7++E88::260',
  'MEA+AAZ++KWH', 'SEQ++1', 'DTM+597:202612010000:203', 'QTY+220:10'], n)
const wrongCount = (message: string) => message.replace(/UNT\+\d+/, 'UNT+99')
const utiltsFile = (messages: string[], reference = 'FIL1') => file(messages, reference).replace('23-DDQ-PRODAT', UTILTS_REFERENCE)

/** Varje CONTRL i den ordning den skapades: avsändande bolag, det enda UCI-svaret och kön. */
const answers = async () => (await s.rows<{ company_id: string; raw_payload: string; status: string }>(`select m.company_id,m.raw_payload,o.status from ediel_messages m join ediel_outbox o on o.ediel_message_id=m.id
  where m.direction='outbound' and m.message_family='CONTRL' order by m.created_at,m.id`)).map(row => [row.company_id, row.raw_payload.split("'").filter(segment => segment.startsWith('UCI+')).join(), row.status])
const uci = (outcome: '1' | '4', reference = 'FIL1', owner = AGENT) => [owner, `UCI+${reference}+${SENDER}:ZZ+${ADDRESS}:ZZ+${outcome}`, 'queued']
const files = async () => (await s.mails()).filter(row => !row.split_parent_id)
const open = async () => (await s.cases()).filter(item => item.status === 'open')
const BUSINESS = ['customers', 'metering_values', 'supplier_switch_requests']
const business = async () => Object.fromEntries(await Promise.all(BUSINESS.map(async table => [table, (await s.rows<{ n: number }>(`select count(*)::int n from ${table}`))[0].n])))
/** Kör om varje mejl och varje original en gång till, som ett omtag i drift. */
async function again() {
  for (const mail of await files()) await processInboundEmailMessage({ inboundEmailMessageId: mail.id, actorUserId: ACTOR })
  const { processInboundEdielMessage } = await import('@/lib/ediel/flows/inboundProcessing')
  for (const row of (await s.inbound()).filter(row => row.company_id === null)) await processInboundEdielMessage({ actorUserId: ACTOR, edielMessageId: row.id })
  await s.runJob()
}
/** Två bolag äger adressen under provet. */
async function twoOwners(run: () => Promise<void>) {
  const change = `insert into companies(id,name,status,lifecycle_status,is_active) values ('${id(4)}','Bolag Gamma','active','active',true);
    insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${id(4)}','production','${id(43)}','EdielId','${ADDRESS}',now()-interval '1 day');
    insert into ediel_actor_settings(company_id,actor_name,actor_ediel_id,ediel_id,environment,is_active) values ('${id(4)}','Bolag Gamma','${ADDRESS}','${ADDRESS}','production',true)`
  const restore = `delete from ediel_actor_settings where company_id = '${id(4)}'; delete from tenant_actor_identifiers where company_id = '${id(4)}'; delete from companies where id = '${id(4)}'`
  await withLegacyActorCollision(stack.db(), s.seed, change, restore, run)
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(SMTP_ENV)) vi.stubEnv(key, value)
  await stack.start(async db => {
    await prepareSharedAddress(db)
    await applyForwardMigration(db, '20270120540500_ediel_contrl_original_lookup')
    await applyE66Series(db)
    await applyForwardMigration(db, '20270120654051_reused_reference_single_message')
    await applyForwardMigration(db, '20270120677001_cases_stay_unless_pointless')
  })
  await s.seed(`insert into ediel_message_profiles(rule_pack_id,message_code,direction,business_process,profile_key,profile,is_enabled)
      select id,'E66','inbound','metering_values','UTILTS:E66:'||guide_version||':r'||guide_revision,jsonb_build_object('family','UTILTS','messageCode','E66','guideVersion',guide_version,'guideRevision',guide_revision,'senderRole','grid_owner','receiverRole','supplier','canonicalDirection','inbound','source','canonical-db-rule-pack'),true from ediel_rule_packs where family='UTILTS' and guide_version='E5SE5A' and guide_revision='4';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select id,'E66','inbound',true,true,true,true from ediel_rule_packs where family='UTILTS' and guide_version='E5SE5A' and guide_revision='4'`)
  // Schemaexporten saknar registren för rättelser, gallring och svar vid fel mottagare.
  await insertMigrationReferenceRows(stack.db(), ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog', 'gridex_ediel_common_header.source_editions'])
  // Steget som köar svar på mätvärden gäller från det här datumet.
  await s.seed(`insert into gridex_e66_intake.reply_transport_start(started_at) values ('2026-01-01') on conflict (only_row) do update set started_at=excluded.started_at`)
  // Svarsrutter för filer med UTILTS: ombudets, och bolagets eget för ett meddelande som är dess.
  for (const [key, n] of [[AGENT, 110], [A, 111]] as const) await s.seed(`insert into communication_routes(id,company_id,route_name,route_scope,environment_type,target_email,is_active,target_system) values ('${id(n)}','${key}','Svar UTILTS','ediel_ack','production','motpart@example.invalid',true,'production_ediel');
    insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_active,is_enabled,sender_ediel_id,receiver_ediel_id,application_reference,mailbox,smtp_host,smtp_port)
      values ('${id(n + 50)}','${key}','${id(n)}','production',true,true,'${ADDRESS}','${SENDER}','${UTILTS_REFERENCE}','ediel@example.invalid','smtp.example.invalid',465)`)
}, 600_000)
afterAll(async () => { expect(delivery).not.toHaveBeenCalled(); vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => { await s.clear(); await s.seed('delete from ediel_packaging_contrl_releases; delete from gridex_unattributed_intake.repeated_files') }, 60_000)

it('ett PRODAT som avbröts av två låsfel besvaras en gång när inkorgen är tom', async () => {
  const lock = { code: '55P03', message: 'lås upptaget' }
  const attempt = vi.spyOn(await import('@/lib/ediel/flows/inboundProcessing'), 'processInboundEdielMessage')
    .mockRejectedValueOnce(lock).mockRejectedValueOnce(lock)
  try {
    s.deliver(file([prodat('1', ID_A)]))
    await s.runJob()
    expect(attempt).toHaveBeenCalledTimes(2)
    expect(await answers()).toEqual([])
  } finally { attempt.mockRestore() }
  expect(await s.runJob()).toMatchObject({ fetchedMessages: 0, dedupedEmails: 0 })
  expect((await answers()).map(row => row.slice(1))).toEqual([uci('1').slice(1)])
  await s.runJob()
  expect(await answers()).toHaveLength(1)
}, 240_000)

describe('en fil som hålls får ändå sitt svar', () => {
  it('med ett fel i ett av meddelandena: en negativ CONTRL från adressens ägare, och inget meddelande behandlas', async () => {
    s.deliver(file([prodat('1', ID_A), wrongCount(prodat('2', ID_B))]))
    await s.runJob()
    expect(await answers()).toEqual([uci('4')])
    expect((await s.inbound()).map(row => row.company_id)).toEqual([null])
    expect((await files())[0]).toMatchObject({ company_id: null, processing_status: 'manual_review', match_status: 'interchange_file_rejected' })
    const [item, ...others] = await open()
    expect(others).toEqual([])
    expect(item).toMatchObject({ company_id: null, cause: 'interchange_file_rejected' })
    expect(item.reason).toContain('Filens svar är köat och sänds automatiskt: negativ CONTRL.')
    expect(item.reason).not.toMatch(/ännu inte gått ut|Processa om|Ediel-id/)
    expect(await listHeldPackagingContrls()).toEqual([])
    await again()
    await Promise.all([1, 2].map(() => queueHeldFileContrl({ inboundEmailMessageId: item.everything.match(/"inbound_email_message_id": ?"([^"]+)"/)![1], actorUserId: ACTOR })))
    expect(await answers()).toEqual([uci('4')])
    expect(await open()).toHaveLength(1)
  }, 240_000)

  it('med UTILTS till A och B: en CONTRL, och innehållet väntar på en person', async () => {
    const before = await business()
    s.deliver(utiltsFile([e66('1', ID_A), e66('2', ID_B)]))
    await s.runJob()
    expect(await answers()).toEqual([uci('1')])
    expect((await s.inbound()).map(row => row.company_id)).toEqual([null])
    expect(await s.outbound()).toHaveLength(1)
    const [item, ...others] = await open()
    expect(others).toEqual([])
    expect(item).toMatchObject({ company_id: null, cause: 'interchange_file_content_held' })
    expect(item.reason).toContain('minst ett av dem är UTILTS')
    expect(item.reason).toContain('CONTRL med godkänd syntax')
    expect(item.everything).not.toMatch(/DOKU|33333|44444/)
    expect(await listHeldPackagingContrls()).toEqual([expect.objectContaining({ released: false, queued: expect.objectContaining({ outboxStatus: 'queued' }) })])
    await again()
    expect(await answers()).toEqual([uci('1')])
    expect(await business()).toEqual(before)
  }, 240_000)

  it('med UTILTS och ett fel: en negativ CONTRL', async () => {
    s.deliver(utiltsFile([e66('1', ID_A), wrongCount(e66('2', ID_B))]))
    await s.runJob()
    expect(await answers()).toEqual([uci('4')])
    expect((await open()).map(item => item.cause)).toEqual(['interchange_file_rejected'])
  }, 180_000)

  it('utan en entydig ägare: inget svar, ett ärende med rätt orsak, och handläggaren kan köa svaret när felet är rättat', async () => {
    await twoOwners(async () => {
      s.deliver(file([prodat('1', ID_A), wrongCount(prodat('2', ID_B))]))
      await s.runJob()
      expect(await answers()).toEqual([])
      expect(await s.inbound()).toEqual([])
      const [item] = await open()
      expect(item.reason).toContain('Mottagaradressen har inget eller flera bolag som själva har dess Ediel-id')
      expect(item.reason).toContain('Hållna utbyten med planerad CONTRL')
      const [held] = await listHeldPackagingContrls()
      await expect(releaseHeldPackagingContrl({ inboundEmailMessageId: held.inboundEmailMessageId, expectedPlanSha256: held.planSha256, decisionNote: 'Prov av svaret', actorUserId: OPERATOR })).rejects.toThrow('packaging_release_endpoint_not_unique')
      expect(await answers()).toEqual([])
    })
    const [held] = await listHeldPackagingContrls()
    expect(held).toMatchObject({ outcome: 'negative', queued: null })
    const release = () => releaseHeldPackagingContrl({ inboundEmailMessageId: held.inboundEmailMessageId, expectedPlanSha256: held.planSha256, decisionNote: 'Ägaren är rättad', actorUserId: OPERATOR })
    // Handläggaren och mottagningen samtidigt ger ändå ett svar.
    await Promise.all([release(), queueHeldFileContrl({ inboundEmailMessageId: held.inboundEmailMessageId, actorUserId: ACTOR })])
    expect((await release()).result).toBe('already_queued')
    expect(await answers()).toEqual([uci('4')])
    expect(await listHeldPackagingContrls()).toEqual([])
  }, 240_000)
})

describe('en fil som kommer igen', () => {
  const both = () => [prodat('1', ID_A), prodat('2', ID_B)]
  it('får ett eget negativt svar, och det första svaret och delarna står kvar', async () => {
    s.deliver(file(both()))
    await s.runJob()
    const first = await s.inbound()
    s.deliver(file(both()))
    await s.runJob()
    expect(await answers()).toEqual([uci('1'), uci('4')])
    expect((await s.inbound()).filter(row => row.company_id !== null)).toEqual(first.filter(row => row.company_id !== null))
    expect((await open()).find(item => item.cause === 'interchange_file_rejected')?.reason).toContain('negativ CONTRL')
    // Varje svar hör till sin egen mottagning. Båda är giltiga i databasens sista prövning före utskick.
    const sent = (await s.outbound()).filter(row => row.message_family === 'CONTRL')
    expect(new Set(sent.map(row => row.related_message_id)).size).toBe(2)
    for (const row of sent) await s.rows('select gridex_ediel_technical_ack.require_contrl_v1(m) from ediel_messages m where id=$1', [row.id])
    await again()
    expect(await answers()).toEqual([uci('1'), uci('4')])
  }, 240_000)

  it('två gånger till ger ett svar per mottagning, även när allt kommer samtidigt', async () => {
    s.deliver(file(both())); s.deliver(file(both())); s.deliver(file(both()))
    await s.runJob()
    expect((await answers()).map(row => row[1]).sort()).toEqual([uci('1')[1], uci('4')[1], uci('4')[1]])
    for (const row of (await s.outbound()).filter(row => row.message_family === 'CONTRL')) await s.rows('select gridex_ediel_technical_ack.require_contrl_v1(m) from ediel_messages m where id=$1', [row.id])
    expect((await s.inbound()).filter(row => row.company_id !== null)).toHaveLength(2)
    await again()
    expect(await answers()).toHaveLength(3)
  }, 240_000)

  it('efter en avvisad fil med samma referens nekas också, och ingen del skapas', async () => {
    s.deliver(file([prodat('1', ID_A), wrongCount(prodat('2', ID_B))]))
    await s.runJob()
    s.deliver(file(both()))
    await s.runJob()
    expect(await answers()).toEqual([uci('4'), uci('4')])
    for (const row of await s.outbound()) await s.rows('select gridex_ediel_technical_ack.require_contrl_v1(m) from ediel_messages m where id=$1', [row.id])
    expect((await s.inbound()).every(row => row.company_id === null)).toBe(true)
  }, 240_000)

  it('och besvaras före den första filen tar inte dess referens, och "Processa om" ger den första dess svar', async () => {
    await twoOwners(async () => {
      s.deliver(file(both()))
      await s.runJob()
      s.deliver(file(both()))
      await s.runJob()
      expect(await answers()).toEqual([])
      expect((await open()).find(item => item.cause === 'interchange_file_contrl_held')?.reason).toMatch(/inget eller flera bolag.*Välj sedan "Processa om" på mejlet/)
    })
    const [first, repeated] = await files()
    await queueHeldFileContrl({ inboundEmailMessageId: repeated.id, actorUserId: ACTOR })
    expect(await answers()).toEqual([uci('4')])
    await processInboundEmailMessage({ inboundEmailMessageId: first.id, actorUserId: ACTOR })
    await again()
    expect(await answers()).toEqual([uci('4'), uci('1')])
    expect((await open()).map(item => item.cause)).not.toContain('interchange_file_contrl_held')
    for (const row of (await s.outbound()).filter(row => row.message_family === 'CONTRL')) await s.rows('select gridex_ediel_technical_ack.require_contrl_v1(m) from ediel_messages m where id=$1', [row.id])
  }, 240_000)

  it('med samma referens som ett ensamt meddelande nekas, och det ensamma meddelandets svar står kvar', async () => {
    s.deliver(file([prodat('1', ID_A)]))
    await s.runJob()
    const before = await answers()
    expect(before).toHaveLength(1)
    s.deliver(file(both()))
    await s.runJob()
    expect(await answers()).toEqual([...before, uci('4')])
    for (const row of (await s.outbound()).filter(row => row.message_family === 'CONTRL')) await s.rows('select gridex_ediel_technical_ack.require_contrl_v1(m) from ediel_messages m where id=$1', [row.id])
  }, 240_000)
})

// Teknisk Ediel-anvisning s. 13 och 25: den senaste filen med samma referens avvisas, oavsett meddelandetyp och innehåll.
describe('ett ensamt meddelande med en redan använd referens', () => {
  const s04 = (n: string, receiver: string) => e66(n, receiver).replace('BGM+E66', 'BGM+S04')
  it.each([['PRODAT', () => file([prodat('1', ID_A)]), () => file([prodat('1', ID_A)])], ['PRODAT till ett annat bolag', () => file([prodat('1', ID_A)]), () => file([prodat('2', ID_B)])],
    ['UTILTS S04', () => utiltsFile([s04('1', ID_A)]), () => utiltsFile([s04('1', ID_A)])], ['APERAK', () => file([aperak('1', ID_A)]), () => file([aperak('2', ID_A)])]])
  ('%s: negativ CONTRL på den senaste, och den första är orörd', async (_name, one, two) => {
    s.deliver(one())
    await s.runJob()
    const before = await s.inbound(), sent = await answers(), effects = await business()
    s.deliver(two())
    await s.runJob()
    const after = async () => (await answers()).map(row => row[1])
    const expected = [...sent.map(row => row[1]), uci('4')[1]]
    expect(await after()).toEqual(expected)
    expect((await s.inbound()).filter(row => row.company_id !== null)).toEqual(before.filter(row => row.company_id !== null))
    expect(await business()).toEqual(effects)
    expect((await files()).at(-1)).toMatchObject({ company_id: null, match_status: 'interchange_file_rejected' })
    await again()
    expect(await after()).toEqual(expected)
  }, 240_000)

  it('ett CONTRL besvaras aldrig, inte heller med en använd referens', async () => {
    s.deliver(file([contrl('1')]))
    s.deliver(file([contrl('1')]))
    await s.runJob()
    expect(await s.outbound()).toEqual([])
  }, 180_000)
})

// Teknisk Ediel-anvisning s. 43: samma mejl är ingen ny överföring, även när det ligger i två brevlådor.
describe('samma mejl i två brevlådor', () => {
  const OTHER_BOX = id(951), start = Date.now() - 120_000, at = (seconds: number) => new Date(start + seconds * 1000)
  const mail = (payload: string, headers: string[] = ['Message-ID: <samma-mejl@example.invalid>']) => Buffer.from(['From: avsandare@example.invalid', 'To: ediel@example.invalid', 'Subject: Prov', ...headers,
    'Content-Type: text/plain; charset=utf-8', '', payload].join('\r\n'))
  let uid = 900
  const twice = (source: Buffer, first: Date, second: Date, box?: string) => inbox.sources.push({ uid: ++uid, source, at: first }, { uid: ++uid, source, at: second, box })
  const again2 = async () => { const before = await answers(); await again(); expect(await answers()).toEqual(before) }
  beforeEach(() => s.seed(`insert into ediel_mailboxes select (jsonb_populate_record(b,'{"id":"${OTHER_BOX}","mailbox_name":"Reserv","email_address":"reserv@example.invalid","username":"reserv@example.invalid"}')).* from ediel_mailboxes b where b.is_active and b.id<>'${OTHER_BOX}' on conflict do nothing`))
  afterAll(() => s.seed(`delete from ediel_mailboxes where id='${OTHER_BOX}'`))
  const families = [['PRODAT', () => file([prodat('1', ID_A)])], ['UTILTS S04', () => utiltsFile([e66('1', ID_A).replace('BGM+E66', 'BGM+S04')])],
    ['APERAK', () => file([aperak('1', ID_A)])], ['flera meddelanden', () => file([prodat('1', ID_A), prodat('2', ID_B)])]] as const
  const times = [['samma mottagningstid', 0], ['den andra senare', 7], ['den andra tidigare', -7]] as const
  it.each(families.flatMap(([name, build]) => times.map(([time, seconds]) => [name, time, build, seconds] as const)))('%s, %s: ett svar, en gång', async (name, _time, build, seconds) => {
    // Ett ensamt APERAK utan känt original får ett ärende i stället för en CONTRL, här som för ett enda mejl.
    const expected = name === 'APERAK' ? [] : [uci('1')[1]]
    twice(mail(build()), at(10), at(10 + seconds), OTHER_BOX)
    await s.runJob()
    expect((await answers()).map(row => row[1])).toEqual(expected)
    if (name === 'APERAK') expect(await open()).toHaveLength(1)
    expect((await files()).filter(row => row.match_status === 'same_mail_again')).toHaveLength(1)
    expect((await files()).filter(row => ['interchange_file_rejected', 'interchange_reuse_review'].includes(row.match_status))).toEqual([])
    await again2()
  }, 240_000)

  it('den elfte kopian kommer till svarsbrevlådan efter tio olika UID i reservbrevlådan', async () => {
    const source = mail(file([prodat('1', ID_A)]))
    for (let n = 0; n < 10; n++) inbox.sources.push({ uid: ++uid, source, at: at(10 + n), box: OTHER_BOX })
    await s.runJob()
    const original = await s.inbound()
    expect(original).toHaveLength(1)
    expect(await answers()).toEqual([])
    inbox.sources.push({ uid: ++uid, source, at: at(25) })
    await s.runJob()
    expect((await files()).filter(row => row.match_status === 'same_mail_again')).toHaveLength(10)
    expect((await answers()).map(row => row.slice(1))).toEqual([uci('1').slice(1)])
    expect(await s.inbound()).toEqual(original)
    await s.runJob()
    expect(await answers()).toHaveLength(1)
  }, 240_000)

  it.each([
    ['PRODAT', file([prodat('1', ID_A)]), '1', 'interchange_reception_unproven'],
    ['hållen fil', file([prodat('1', ID_A), wrongCount(prodat('2', ID_B))]), '4', 'packaging_release_reuse_unproven'],
  ] as const)('%s när tiden tar slut under läsning av kopior väntar svaret till nästa tomma hämtning', async (_name, payload, outcome, readFailure) => {
    const source = mail(payload)
    for (let n = 0; n < 10; n++) inbox.sources.push({ uid: ++uid, source, at: at(10 + n), box: OTHER_BOX })
    await s.runJob()
    const originals = await s.inbound()
    inbox.sources.push({ uid: ++uid, source, at: at(25) })
    const responder = await import('@/lib/inbound-mail/answerSameMail')
    const skip = vi.spyOn(responder, 'answerSameMail').mockResolvedValueOnce([])
    let scope: Parameters<typeof responder.answerSameMail>[3]
    try {
      await s.runJob()
      scope = skip.mock.calls[0][3]
    } finally { skip.mockRestore() }
    expect(scope?.mailboxId).toBeTruthy()
    expect(await answers()).toEqual([])

    const attempt = async (expired: () => boolean) => {
      // En sekund återstår. Den sista läsningen tar 1,1 s.
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => expired() ? now + 1_100 : now)
      try { return await responder.answerSameMail([], ACTOR, now + 1_000, scope) }
      finally { clock.mockRestore() }
    }
    const state = async () => ({
      cases: await s.cases(), blocked: await s.blocked(), drafts: await s.outbound(),
      tasks: await s.rows('select id,status from customer_operation_tasks order by id'),
      pending: await s.rows("select id,updated_at,match_payload from inbound_email_messages where match_status='same_mail_again' order by id"),
    })
    const before = await state()

    // Stoppa före listan, efter listan, efter kopian, mellan sidorna och efter sista sidan.
    for (const reads of [0, 1, 2, 3, 4]) {
      const start = stack.calls.length
      expect(await attempt(() => stack.calls.length >= start + reads)).toEqual([])
      expect(stack.calls.slice(start).map(call => call.path)).toEqual(Array(reads).fill('inbound_email_messages'))
    }

    // Uppslaget kan också bli klart i samma ögonblick som tiden går ut.
    const identity = await import('@/lib/inbound-mail/interchangeReferenceReuse')
    const read = identity.originalOfSameMail
    let expired = false
    const late = vi.spyOn(identity, 'originalOfSameMail').mockImplementationOnce(async (...args) => {
      const result = await read(...args)
      expired = true
      return result
    })
    try { expect(await attempt(() => expired)).toEqual([]) }
    finally { late.mockRestore() }
    expect(expired).toBe(true)

    // Svarsmotorn kontrollerar UNB igen. Första sidan i det inre uppslaget blir det sista anropet.
    const start = stack.calls.length
    const pages = () => stack.calls.slice(start).filter(call => call.path === 'inbound_email_messages' && call.query.includes('internet_message_id=eq.'))
    expect(await attempt(() => pages().length >= 3)).toEqual([])
    expect(pages()).toHaveLength(3)
    expect(stack.calls.at(-1)).toBe(pages()[2])
    expect(await state()).toEqual(before)

    // Ett verkligt läsfel är fortfarande ett fel om tiden råkar gå ut vid samma anrop.
    expired = false
    const failed = vi.spyOn(identity, 'findInterchangeReferenceReuse').mockImplementationOnce(async () => {
      expired = true
      throw new Error('test_read_failed')
    })
    try { expect(await attempt(() => expired)).toEqual([expect.stringContaining(readFailure)]) }
    finally { failed.mockRestore() }
    expect(await state()).toEqual(before)

    // Ett redan fattat syntaxbeslut återanvänds. Varken ärendet eller svaret är klart ännu.
    const decision = 'rpc/ediel_record_technical_syntax_facet_v2'
    const next = stack.calls.length
    expect(await attempt(() => stack.calls.slice(next).some(call => call.path === decision))).toEqual([])
    expect(stack.calls.at(-1)?.path).toBe(decision)
    expect(await state()).toEqual(before)

    if (outcome === '1') {
      // Även när tiden inte räcker till en händelse måste låsfelet nå anroparen.
      expired = false
      let stopped = 0
      const endpoint = vi.spyOn(await import('@/lib/ediel/ack/technicalSyntaxAuthority'), 'readEdielTechnicalSourceEndpoint').mockImplementationOnce(async () => {
        stopped = stack.calls.length
        expired = true
        throw new Error('test_lock', { cause: { code: '55P03' } })
      })
      try { expect(await attempt(() => expired)).toEqual([expect.stringContaining('inbound_answer_interrupted')]) }
      finally { endpoint.mockRestore() }
      expect(stack.calls).toHaveLength(stopped)
      expect((await state()).tasks).toEqual(before.tasks)
    }
    expect(await answers()).toEqual([])
    expect(await s.runJob()).toMatchObject({ fetchedMessages: 0, dedupedEmails: 0 })
    expect((await answers()).map(row => row.slice(1))).toEqual([uci(outcome).slice(1)])
    await s.runJob()
    expect(await answers()).toHaveLength(1)
    expect(await s.inbound()).toEqual(originals)
  }, 240_000)

  it.each(['decided', 'held', 'not_applicable'] as const)('ett fel efter att CONTRL lagts i utkorgen lämnar kopian kvar för APERAK, beslut %s', async status => {
    const source = mail(file([prodat('1', UNKNOWN)]))
    inbox.sources.push({ uid: ++uid, source, at: at(10), box: OTHER_BOX })
    await s.runJob()
    inbox.sources.push({ uid: ++uid, source, at: at(25) })
    const outbox = await import('@/lib/ediel/outbox/createOutboxItem')
    const enqueue = outbox.createOutboxItem
    const lostResponse = vi.spyOn(outbox, 'createOutboxItem').mockImplementation(async input => {
      const saved = await enqueue(input)
      if (input.message.message_family === 'CONTRL' && input.status === 'queued') throw new Error('test_contrl_response_lost')
      return saved
    })
    const pending = () => s.rows("select id from inbound_email_messages where match_payload->>'sameMailAnswerPending'='true'")
    try { expect((await s.runJob()).debug.autoProcessErrors).toContainEqual(expect.stringContaining('test_contrl_response_lost')) }
    finally { lostResponse.mockRestore() }
    expect(await pending()).toHaveLength(1)
    expect(await answers()).toEqual([uci('1')])
    const [contrl, ...others] = await s.outbound()
    expect(others).toEqual([])
    const originals = await s.inbound(), effects = await business()
    // Ett äldre original kan ha en teknisk svarsadress utan något mottagningskvitto.
    if (status === 'not_applicable') await s.seed(`delete from gridex_unattributed_intake.physical_claims where protected_source_id='${contrl.related_message_id}';
      delete from gridex_unattributed_intake.technical_births where source_message_id='${contrl.related_message_id}'`)
    // Mottagaren har hunnit bli vår innan beslutet fattades.
    if (status === 'held') await s.seed(`insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      values ('${B}','production','${id(955)}','EdielId','${UNKNOWN}',now())`)
    const local = globalThis.fetch, decisions: string[] = []
    let missing = false
    const intake = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname
      if (status === 'decided' && !missing && path.endsWith('/rpc/ediel_read_unattributed_technical_intake_v1')) {
        missing = true
        return Response.json(null)
      }
      const result = await local(input, init)
      if (path.endsWith('/rpc/ediel_decide_prodat_wrong_recipient_v1')) decisions.push((await result.clone().json()).status)
      return result
    })
    try {
      for (let run = 0; run < 2; run++) {
        expect(await s.runJob()).toMatchObject({ fetchedMessages: 0, dedupedEmails: 0, debug: { autoProcessErrors: [] } })
        expect(missing).toBe(status === 'decided')
        expect(decisions).toEqual([status])
        expect(await pending()).toEqual([])
        expect(await s.outbound()).toMatchObject(status === 'decided' ? [contrl, { message_family: 'APERAK', ack_outcome: 'negative' }] : [contrl])
        expect(await s.rows('select message_family,status from ediel_outbox order by message_family')).toEqual([
          ...(status === 'decided' ? [{ message_family: 'APERAK', status: 'queued' }] : []), { message_family: 'CONTRL', status: 'queued' },
        ])
        expect((await s.blocked()).map(row => row.reason)).toEqual(status === 'held' ? ['own_party'] : [])
        expect(await s.inbound()).toEqual(originals)
        expect(await business()).toEqual(effects)
      }
    } finally {
      intake.mockRestore()
      if (status === 'held') await s.seed(`delete from tenant_actor_identifiers where actor_id='${id(955)}'`)
    }
  }, 240_000)

  it('fel juridisk mottagare efter 200 s får behålla köad CONTRL och sitt väntande APERAK', async () => {
    const source = mail(file([prodat('1', UNKNOWN)]))
    inbox.sources.push({ uid: ++uid, source, at: at(10), box: OTHER_BOX })
    await s.runJob()
    const originals = await s.inbound()
    expect(originals).toMatchObject([{ company_id: null, message_family: 'PRODAT' }])
    const responder = await import('@/lib/inbound-mail/answerSameMail')
    const skip = vi.spyOn(responder, 'answerSameMail').mockResolvedValueOnce([])
    let scope: Parameters<typeof responder.answerSameMail>[3]
    try {
      inbox.sources.push({ uid: ++uid, source, at: at(25) })
      await s.runJob()
      scope = skip.mock.calls[0][3]
    } finally { skip.mockRestore() }
    expect(scope?.mailboxId).toBeTruthy()
    const pending = () => s.rows("select id,updated_at,match_payload from inbound_email_messages where match_payload->>'sameMailAnswerPending'='true'")
    const queue = () => s.rows<{ id: string; family: string; status: string }>('select ediel_message_id id,message_family family,status from ediel_outbox order by message_family')
    expect(await pending()).toHaveLength(1)
    expect(await queue()).toEqual([])

    // Start vid 199 s. Den påbörjade åtgärden blir klar vid 201 s.
    const attempt = async (expired: () => boolean, failure?: string) => {
      const copy = await pending(), blocked = await s.blocked()
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => expired() ? now + 2_000 : now)
      try { expect(await responder.answerSameMail([], ACTOR, now + 1_000, scope)).toEqual(failure ? [expect.stringContaining(failure)] : []) }
      finally { clock.mockRestore() }
      expect(await pending()).toEqual(copy)
      expect(await s.blocked()).toEqual(blocked)
    }

    const outbox = await import('@/lib/ediel/outbox/createOutboxItem')
    const enqueue = outbox.createOutboxItem
    let stop = 0
    const lateContrl = vi.spyOn(outbox, 'createOutboxItem').mockImplementation(async input => {
      const result = await enqueue(input)
      if (input.message.message_family === 'CONTRL') stop = stack.calls.length
      return result
    })
    try { await attempt(() => stop > 0) } finally { lateContrl.mockRestore() }
    expect(stack.calls.slice(stop).map(call => call.path)).toEqual([])
    const [contrl] = await queue()
    expect(await queue()).toEqual([{ id: contrl.id, family: 'CONTRL', status: 'queued' }])
    const notices = async () => (await s.cases()).filter(row => row.issue_type === 'ediel_wrong_recipient_notice')
    expect(await notices()).toEqual([])

    // En tidigare CONTRL räcker inte för att kvittera kopian om syntaxsteget stannar före APERAK.
    const local = globalThis.fetch
    for (const [rpc, status, reason, response] of [
      ['ediel_record_technical_syntax_facet_v2', 503, 'ediel_technical_syntax_owner_required'],
      ['ediel_capture_technical_syntax_ack_basis_v2', 503, 'ediel_technical_ack_basis_required'],
      ['ediel_read_technical_source_endpoint_v2', 503, 'ediel_technical_endpoint_unqualified'],
      ['ediel_read_technical_source_endpoint_v2', 200, 'same_mail_technical_ack_unavailable'],
      ['ediel_decide_prodat_wrong_recipient_v1', 200, 'wrong_recipient_decision_unavailable'],
      ['ediel_decide_prodat_wrong_recipient_v1', 200, 'wrong_recipient_decision_unavailable', { status: 'unknown' }],
      ['ediel_decide_prodat_wrong_recipient_v1', 200, 'wrong_recipient_decision_unavailable', { status: 'held' }],
      ['ediel_decide_prodat_wrong_recipient_v1', 200, 'wrong_recipient_scope_mismatch', { status: 'decided', companyId: B }],
    ] as const) {
      let interrupted = false
      const outage = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : String(input)).pathname
        if (interrupted || !path.endsWith('/rpc/' + rpc)) return local(input, init)
        interrupted = true
        return Response.json(status === 200 ? response ?? null : { message: 'Service Unavailable' }, { status })
      })
      try {
        const job = await s.runJob()
        expect(job).toMatchObject({ fetchedMessages: 0, dedupedEmails: 0 })
        expect(interrupted).toBe(true)
        expect(await pending(), rpc).toHaveLength(1)
        expect(job.debug.autoProcessErrors).toContainEqual(expect.stringContaining(reason))
      } finally { outage.mockRestore() }
      expect(await queue()).toEqual([contrl])
      expect(await notices()).toEqual([])
    }

    const decision = 'rpc/ediel_decide_prodat_wrong_recipient_v1', permission = 'rpc/gridex_actor_has_company_permission'
    const steps = [decision, permission, 'rpc/ediel_read_prodat_common_header_rejection_v1', permission,
      'rpc/ediel_read_outbound_ack_scope_replay_v2', 'rpc/ediel_require_technical_syntax_ack_basis_v2', permission,
      'rpc/ediel_read_common_header_negative_ack_route_v1']
    for (const [step, path] of steps.entries()) {
      const start = stack.calls.length
      const occurrence = steps.slice(0, step + 1).filter(name => name === path).length
      await attempt(() => {
        const calls = stack.calls.slice(start)
        const index = calls.findIndex(call => call.path === decision)
        return index >= 0 && calls.slice(index).filter(call => call.path === path).length >= occurrence
      })
      expect(stack.calls.at(-1)?.path).toBe(path)
      expect(await queue()).toEqual([contrl])
      expect(await notices()).toHaveLength(1)
    }

    const atomic = await import('@/lib/ediel/core/atomicAckPersistence')
    const persist = atomic.persistAtomicOutboundAck
    stop = 0
    // Om lagringen misslyckades just när tiden tog slut får en ny läsning inte dölja felet.
    const failedDraft = vi.spyOn(atomic, 'persistAtomicOutboundAck').mockImplementation(async (...args) => {
      if (args[1].ackFamily !== 'APERAK') return persist(...args)
      stop = stack.calls.length
      throw new Error('test_aperak_persistence_failed')
    })
    try { await attempt(() => stop > 0, 'test_aperak_persistence_failed') } finally { failedDraft.mockRestore() }
    expect(stack.calls).toHaveLength(stop)
    stop = 0
    const lateDraft = vi.spyOn(atomic, 'persistAtomicOutboundAck').mockImplementation(async (...args) => {
      const result = await persist(...args)
      if (args[1].ackFamily === 'APERAK') stop = stack.calls.length
      return result
    })
    try { await attempt(() => stop > 0) } finally { lateDraft.mockRestore() }
    expect(stop).toBeGreaterThan(0)
    expect(stack.calls).toHaveLength(stop)
    const drafts = await s.outbound()
    expect(drafts).toMatchObject([{ id: contrl.id }, { message_family: 'APERAK', ack_outcome: 'negative' }])
    expect(await queue()).toEqual([contrl])
    // Ett verkligt köfel ska också lämna kopian kvar och synas för den som hämtar.
    const failed = vi.spyOn(outbox, 'createOutboxItem').mockImplementation(async input => {
      if (input.message.message_family === 'APERAK') throw new Error('test_aperak_queue_failed')
      return enqueue(input)
    })
    try { expect((await s.runJob()).debug.autoProcessErrors).toContainEqual(expect.stringContaining('test_aperak_queue_failed')) }
    finally { failed.mockRestore() }
    expect(await pending()).toHaveLength(1)
    expect(await queue()).toEqual([contrl])
    for (let run = 0; run < 2; run++) {
      expect(await s.runJob()).toMatchObject({ fetchedMessages: 0, dedupedEmails: 0 })
      expect(await pending()).toEqual([])
      expect(await queue()).toEqual([{ id: drafts[1].id, family: 'APERAK', status: 'queued' }, contrl])
      expect(await notices()).toHaveLength(1)
      expect(await s.outbound()).toEqual(drafts)
      expect(await s.inbound()).toEqual(originals)
    }
  }, 240_000)

  // Körningarna är åtskilda: den ena brevlådan är läst och mejlet behandlat innan samma mejl kommer till den andra.
  const summary = async () => ({ contrl: (await answers()).map(row => [row[1], row[2]]), sent: (await s.outbound()).map(row => `${row.message_family}:${row.ack_outcome}`).sort(),
    originals: (await s.inbound()).map(row => [row.message_family, row.company_id]), cases: (await open()).map(item => item.cause ?? item.issue_type), business: await business(),
    mails: (await s.mails()).map(row => [row.processing_status, row.split_parent_id ? 'del' : 'fil', row.match_status === 'same_mail_again']) })
  const apart: Array<[name: string, contrl: '1' | '4' | null, build: () => string]> = [
    ['PRODAT', '1', () => file([prodat('1', ID_A)])], ['UTILTS S04', '1', () => utiltsFile([e66('1', ID_A).replace('BGM+E66', 'BGM+S04')])],
    ['UTILTS E66', '1', () => utiltsFile([e66('1', ID_A)])], ['APERAK', null, () => file([aperak('1', ID_A)])],
    ['flera meddelanden', '1', () => file([prodat('1', ID_A), prodat('2', ID_B)])], ['fil med UTILTS', '1', () => file([prodat('1', ID_A), e66('2', ID_B)])],
    ['felaktig fil', '4', () => file([prodat('1', ID_A), wrongCount(prodat('2', ID_B))])]]
  it.each(apart)('%s läst i två skilda körningar: filens svar kommer från brevlådan som kan svara, oavsett ordning', async (_name, outcome, build) => {
    const run = async (box?: string) => { inbox.sources.push({ uid: ++uid, source: mail(build()), at: at(10), box }); await s.runJob() }
    await run(); await run(OTHER_BOX); await again()
    const expected = await summary()
    expect(expected.contrl).toEqual(outcome ? [uci(outcome).slice(1)] : [])
    await s.clear(); await s.seed('delete from ediel_packaging_contrl_releases; delete from gridex_unattributed_intake.repeated_files')
    await run(OTHER_BOX)
    const first = await summary()
    // Bara brevlådan som svaren sänds från kan svara.
    expect(first.contrl).toEqual([])
    await run()
    const both = await summary()
    expect(both.contrl).toEqual(expected.contrl)
    // Inget nytt original och inget nytt ärende: innehållet är redan behandlat.
    expect({ originals: both.originals, cases: both.cases, business: both.business }).toEqual({ originals: first.originals, cases: first.cases, business: first.business })
    // Mätvärdesfilen prövas om när spärren efter det första försöket har gått ut.
    await s.seed(`update gridex_e66_intake.work set lease_until=now()-interval '1 hour',ready_at=now()-interval '1 hour' where lease_until is not null`)
    await s.runJob(); await again()
    expect(await summary()).toEqual(expected)
  }, 480_000)

  it('ett svar som inte kunde köas görs när mejlet körs om, och bara en gång', async () => {
    const { answerSameMail } = await import('@/lib/inbound-mail/answerSameMail')
    for (const build of [() => file([prodat('1', ID_A)]), () => file([prodat('1', ID_A), wrongCount(prodat('2', ID_B))])]) {
      await s.clear(); await s.seed(`delete from ediel_packaging_contrl_releases; delete from gridex_unattributed_intake.repeated_files; update communication_routes set is_active=false`)
      inbox.sources.push({ uid: ++uid, source: mail(build()), at: at(10), box: OTHER_BOX }); await s.runJob()
      inbox.sources.push({ uid: ++uid, source: mail(build()), at: at(10) }); await s.runJob()
      expect(await answers()).toEqual([])
      const cases = (await open()).length
      await s.seed('update communication_routes set is_active=true')
      const ids = (await s.mails()).filter(row => row.match_status === 'same_mail_again').map(row => row.id)
      expect(ids).toHaveLength(1)
      expect(await answerSameMail(ids, ACTOR)).toEqual([]); expect(await answerSameMail(ids, ACTOR)).toEqual([])
      expect((await answers()).map(row => row[2])).toEqual(['queued'])
      expect(await open()).toHaveLength(cases)
    }
  }, 240_000)

  it.each([
    ['PRODAT', file([prodat('1', ID_A)]), '1'],
    ['avvisad fil', file([prodat('1', ID_A), wrongCount(prodat('2', ID_B))]), '4'],
  ] as const)('%s får sitt svar efter två misslyckade körningar även när brevlådan är tom', async (_name, payload, outcome) => {
    const source = mail(payload)
    await s.seed('update communication_routes set is_active=false')
    try {
      inbox.sources.push({ uid: ++uid, source, at: at(10), box: OTHER_BOX })
      await s.runJob()
      inbox.sources.push({ uid: ++uid, source, at: at(11) })
      await s.runJob()
      expect((await files()).filter(row => row.match_status === 'same_mail_again')).toMatchObject([{ processing_status: 'processed' }])
      // Den lästa kopian har arkiverats och hämtas aldrig igen.
      expect(await s.runJob()).toMatchObject({ fetchedMessages: 0, dedupedEmails: 0 })
      expect(await answers()).toEqual([])
    } finally {
      await s.seed('update communication_routes set is_active=true')
    }
    const originals = await s.inbound(), effects = await business(), cases = (await open()).length
    expect(await s.runJob()).toMatchObject({ fetchedMessages: 0, dedupedEmails: 0 })
    expect((await answers()).map(row => row.slice(1))).toEqual([uci(outcome).slice(1)])
    const replies = await s.outbound()
    expect(await s.runJob()).toMatchObject({ fetchedMessages: 0, dedupedEmails: 0 })
    expect(await s.outbound()).toEqual(replies)
    expect((await answers()).map(row => row.slice(1))).toEqual([uci(outcome).slice(1)])
    expect(await s.inbound()).toEqual(originals)
    expect(await business()).toEqual(effects)
    expect(await open()).toHaveLength(cases)
  }, 240_000)

  it('efter avbrott hämtar bara rätt schemakörning sitt väntande svar och lämnar äldre kopior orörda', async () => {
    const { runInboundEdielMailEngine } = await import('@/lib/inbound-mail/edielMailboxPoller')
    const letters = ['NY', 'GAMMAL'].map(ref => mail(file([prodat('1', ID_A), wrongCount(prodat('2', ID_B))], ref), [`Message-ID: <${ref}@example.invalid>`]))
    for (const source of letters) inbox.sources.push({ uid: ++uid, source, at: at(10), box: OTHER_BOX })
    await s.runJob()
    for (const source of letters) inbox.sources.push({ uid: ++uid, source, at: at(11) })
    // Avbrott efter lagringen men före första svarsförsöket. IMAP lämnar sedan inga fler id.
    const stopped = vi.spyOn(await import('@/lib/inbound-mail/answerSameMail'), 'answerSameMail').mockRejectedValueOnce(new Error('avbrott'))
    try { expect((await s.runJob()).debug.autoProcessErrors).toContain('same-mail: avbrott') } finally { stopped.mockRestore() }
    expect((await files()).filter(row => row.match_status === 'same_mail_again')).toHaveLength(2)
    // En äldre kopia har ingen markering för väntande svar.
    await s.seed(`update inbound_email_messages set match_payload=match_payload-'sameMailAnswerPending' where match_status='same_mail_again' and interchange_reference='GAMMAL'`)
    const options = { actorUserId: ACTOR, environment: 'production', allowMissingMailboxConfig: true }
    await runInboundEdielMailEngine({ ...options, environment: 'test' })
    await runInboundEdielMailEngine({ ...options, mailboxId: OTHER_BOX })
    await runInboundEdielMailEngine({ ...options, includeSeenRecent: true })
    expect(await answers()).toEqual([])
    expect(await s.runJob()).toMatchObject({ fetchedMessages: 0, dedupedEmails: 0 })
    expect(await answers()).toEqual([uci('4', 'NY')])
    await s.runJob()
    expect(await answers()).toEqual([uci('4', 'NY')])
  }, 240_000)

  it('ett svar går inte ut genom en brevlåda som inte har samma mejl, eller som är stängd', async () => {
    const payload = file([prodat('1', ID_A)])
    inbox.sources.push({ uid: ++uid, source: mail(payload), at: at(10), box: OTHER_BOX }, { uid: ++uid, source: mail(file([prodat('2', ID_A)], 'FIL2'), ['Message-ID: <annat-mejl@example.invalid>']), at: at(12) })
    await s.runJob()
    expect((await answers()).map(row => row[1])).toEqual([uci('1', 'FIL2')[1]])
    const [original] = await s.rows<{ id: string }>(`select id from inbound_email_messages where mailbox_id='${OTHER_BOX}'`)
    const from = async (company = A, environment = 'production') => (await s.rows<{ address: string }>(`select gridex_ediel_technical_ack.answering_mailbox_v1($1,$2,$3,'reserv@example.invalid','ediel@example.invalid') address`, [original.id, company, environment]))[0].address
    expect(await from()).toBe('reserv@example.invalid')
    inbox.sources.push({ uid: ++uid, source: mail(payload), at: at(14) })
    await s.runJob()
    expect(await from()).toBe('ediel@example.invalid')
    expect(await from(A, 'test')).toBe('reserv@example.invalid')
    const box = `(select mailbox_id from inbound_email_messages where match_status='same_mail_again')`
    for (const [change, restore] of [['is_active=false', 'is_active=true'], [`company_id='${B}',is_shared_platform_mailbox=false`, 'company_id=null,is_shared_platform_mailbox=true']]) {
      await s.seed(`update ediel_mailboxes set ${change} where id=${box}`)
      expect(await from()).toBe('reserv@example.invalid')
      await s.seed(`update ediel_mailboxes set ${restore} where id=${box}`)
    }
    // Är innehållet ett annat är det inte samma mejl.
    await s.seed(`update inbound_email_messages set raw_edifact_payload=raw_edifact_payload||' ' where match_status='same_mail_again'`)
    expect(await from()).toBe('reserv@example.invalid')
  }, 240_000)

  it('en annan fil med samma referens får negativ CONTRL, också när den första filen ligger i två brevlådor', async () => {
    twice(mail(file([prodat('1', ID_A)])), at(10), at(10), OTHER_BOX)
    await s.runJob()
    inbox.sources.push({ uid: ++uid, source: mail(file([prodat('2', ID_A)]), ['Message-ID: <annat-mejl@example.invalid>']), at: at(20) })
    await s.runJob()
    expect((await answers()).map(row => row[1])).toEqual([uci('1')[1], uci('4')[1]])
    await again2()
  }, 240_000)

  it('utan Message-ID känns mejlet igen när varje byte är lika och mejlservern har stämplat det', async () => {
    twice(mail(file([prodat('1', ID_A)]), ['Received: from a.example.invalid by b.example.invalid; Tue, 22 Dec 2026 09:00:00 +0100']), at(10), at(17), OTHER_BOX)
    await s.runJob()
    expect((await answers()).map(row => row[1])).toEqual([uci('1')[1]])
    await again2()
  }, 240_000)

  it.each([['utan stämpel', [[], []]], ['med olika stämplar', [['Received: from a by b; Tue, 22 Dec 2026 09:00:00 +0100'], ['Received: from a by b; Tue, 22 Dec 2026 09:00:07 +0100']]]] as const)
  ('utan Message-ID och %s går det inte att visa att mejlet är detsamma', async (_name, [one, two]) => {
    const payload = file([prodat('1', ID_A)])
    inbox.sources.push({ uid: ++uid, source: mail(payload, [...one]), at: at(10) }, { uid: ++uid, source: mail(payload, [...two]), at: at(17) })
    await s.runJob()
    expect((await answers()).map(row => row[1]).sort()).toEqual([uci('1')[1], uci('4')[1]])
  }, 240_000)
})

describe('filer med kvittenser', () => {
  it('två APERAK till A och B ger en CONTRL för filen', async () => {
    s.deliver(file([aperak('1', ID_A), aperak('2', ID_B)]))
    await s.runJob()
    expect(await answers(), JSON.stringify([await s.cases(), await s.blocked()])).toEqual([uci('1')])
    expect((await s.cases()).map(item => item.cause)).not.toContain('interchange_file_contrl_held')
    await again()
    expect(await answers()).toEqual([uci('1')])
  }, 240_000)

  it.each([['CONTRL först', () => [contrl('1'), prodat('2', ID_A), aperak('3', ID_B)]], ['PRODAT först', () => [prodat('1', ID_A), contrl('2'), aperak('3', ID_B)]], ['APERAK först', () => [aperak('1', ID_B), prodat('2', ID_A)]]])
  ('en blandad fil med %s får en CONTRL, och A:s PRODAT behandlas en gång', async (_name, messages) => {
    s.deliver(file(messages()))
    await s.runJob()
    expect(await answers(), JSON.stringify([await s.cases(), await s.blocked()])).toEqual([uci('1')])
    expect((await s.inbound()).filter(row => row.company_id === A && row.message_family === 'PRODAT')).toHaveLength(1)
    expect((await s.inbound()).filter(row => row.company_id === B && row.message_family === 'PRODAT')).toEqual([])
    await again()
    expect(await answers()).toEqual([uci('1')])
  }, 240_000)

  it('en fil med PRODAT och UTILTS delas inte men besvaras en gång', async () => {
    s.deliver(file([prodat('1', ID_A), e66('2', ID_B)]))
    await s.runJob()
    expect(await answers()).toEqual([uci('1')])
    expect((await s.inbound()).map(row => row.company_id)).toEqual([null])
    expect((await open()).map(item => item.cause)).toEqual(['interchange_file_content_held'])
  }, 180_000)

  it('en fil med bara CONTRL besvaras aldrig', async () => {
    s.deliver(file([contrl('1'), contrl('2')]))
    await s.runJob()
    await again()
    expect(await s.outbound()).toEqual([])
  }, 180_000)

  it('de nya databasfunktionerna är stängda för inloggade användare', async () => {
    expect(await s.rows(`select r, has_function_privilege(r,'ediel_admit_held_file_v1(uuid,text,jsonb,uuid)','execute') ok from unnest(array['anon','authenticated','service_role']) r`))
      .toEqual([{ r: 'anon', ok: false }, { r: 'authenticated', ok: false }, { r: 'service_role', ok: true }])
    expect(await s.rows(`select r, has_function_privilege(r,'gridex_ediel_technical_ack.answering_mailbox_v1(uuid,uuid,text,text,text)','execute') ok from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,'gridex_ediel_technical_ack.answering_mailbox_v1(uuid,uuid,text,text,text)','execute')`)).toEqual([])
    expect(await s.rows(`select relrowsecurity, relforcerowsecurity, has_table_privilege('service_role',oid,'select') readable from pg_class where oid='gridex_unattributed_intake.repeated_files'::regclass`))
      .toEqual([{ relrowsecurity: true, relforcerowsecurity: true, readable: false }])
  })
})

// SIM-08: samma fil ska få samma svar i bolagets egen brevlåda som i den gemensamma.
describe('bolagets egen brevlåda', () => {
  const outcome = async () => ({ contrl: (await answers()).map(row => row.slice(1)), originals: (await s.inbound()).map(row => row.company_id).sort(),
    parts: (await s.mails()).filter(row => row.split_parent_id).length,
    mails: (await files()).map(row => [row.company_id, row.processing_status, row.match_status]), cases: (await open()).map(row => [row.company_id, row.cause]) })
  const runMail = async (mailboxId: string | null) => {
    await s.seed('update ediel_mailboxes set last_polled_at = null, locked_at = null, locked_by = null')
    const { runInboundEdielMailEngine } = await import('@/lib/inbound-mail/edielMailboxPoller')
    await runInboundEdielMailEngine({ environment: 'production', actorUserId: ACTOR, ...(mailboxId ? { mailboxId } : { sharedOnly: true }) })
  }
  it.each([
    ['två rätta meddelanden', [() => file([prodat('1', ADDRESS), prodat('2', ADDRESS)])], ['1']],
    ['ett fel i filen', [() => file([prodat('1', ADDRESS), wrongCount(prodat('2', ADDRESS))])], ['4']],
    ['samma fil två gånger', [() => file([prodat('1', ADDRESS), prodat('2', ADDRESS)]), () => file([prodat('1', ADDRESS), prodat('2', ADDRESS)])], ['1', '4']],
    ['ett ensamt meddelande två gånger', [() => file([prodat('1', ADDRESS)]), () => file([prodat('1', ADDRESS)])], ['1', '4']],
  ] as const)('%s ger samma svar som i den gemensamma', async (_name, builds, codes) => {
    const run = async (mailboxId: string | null) => {
      for (const build of builds) {
        s.deliver(build())
        await runMail(mailboxId)
      }
      return outcome()
    }
    const shared = await run(null)
    expect(shared.contrl.map(row => String(row[0]).slice(-1))).toEqual(codes)
    await s.clear()
    await s.seed('delete from ediel_packaging_contrl_releases; delete from gridex_unattributed_intake.repeated_files')
    const boxes = await s.rows<{ id: string; company_id: string | null }>('select id,company_id from ediel_mailboxes')
    await s.seed(`update ediel_mailboxes set company_id='${AGENT}',is_shared_platform_mailbox=false,metadata='{}'`)
    try {
      const own = await run(boxes[0].id)
      expect(own.contrl).toEqual(shared.contrl)
      expect([own.parts, own.originals]).toEqual([shared.parts, shared.originals])
      expect(own.cases).toEqual(shared.cases)
      await again()
      expect((await outcome()).contrl).toEqual(shared.contrl)
      // Motprov: en brevlåda hos ett bolag som inte äger adressen får aldrig svara i ägarens namn.
      await s.clear()
      await s.seed(`delete from ediel_packaging_contrl_releases; delete from gridex_unattributed_intake.repeated_files; update ediel_mailboxes set company_id='${B}'`)
      s.deliver(file([prodat('1', ADDRESS), wrongCount(prodat('2', ADDRESS))]))
      await runMail(boxes[0].id)
      expect(await answers()).toEqual([])
      expect((await open()).map(row => row.cause)).toEqual(['interchange_file_rejected'])
    } finally { for (const box of boxes) await s.seed(`update ediel_mailboxes set company_id=${box.company_id ? `'${box.company_id}'` : 'null'},is_shared_platform_mailbox=true,metadata='{"scope":"platform_shared"}' where id='${box.id}'`) }
  }, 240_000)

  it('kan spårningsraden inte sparas behåller mejlet sitt bolag, och omkörningen ger raden och svaret', async () => {
    const boxes = await s.rows<{ id: string; company_id: string | null }>('select id,company_id from ediel_mailboxes')
    const trail = () => s.rows<{ old: string }>(`select old_values->>'company_id' as old from audit_logs where metadata->>'reason'='interchange_file_answered_by_address_owner' and entity_id in (select id::text from inbound_email_messages)`)
    await s.seed(`update ediel_mailboxes set company_id='${AGENT}',is_shared_platform_mailbox=false,metadata='{}';
      create function prov_stoppa_rad() returns trigger language plpgsql as $$begin if new.metadata->>'reason'='interchange_file_answered_by_address_owner' then raise exception 'prov_stopp'; end if; return new; end$$;
      create trigger prov_stoppa_rad before insert on audit_logs for each row execute function prov_stoppa_rad()`)
    try {
      s.deliver(file([prodat('1', ADDRESS), wrongCount(prodat('2', ADDRESS))]))
      await runMail(boxes[0].id)
      expect((await files()).map(row => row.company_id)).toEqual([AGENT])
      expect([await answers(), await trail()]).toEqual([[], []])
      await s.seed('drop trigger prov_stoppa_rad on audit_logs')
      for (const mail of await files()) await processInboundEmailMessage({ inboundEmailMessageId: mail.id, actorUserId: ACTOR })
      expect(await trail()).toEqual([{ old: AGENT }])
      expect(await answers()).toEqual([uci('4')])
    } finally {
      await s.seed('drop trigger if exists prov_stoppa_rad on audit_logs; drop function prov_stoppa_rad()')
      for (const box of boxes) await s.seed(`update ediel_mailboxes set company_id=${box.company_id ? `'${box.company_id}'` : 'null'},is_shared_platform_mailbox=true,metadata='{"scope":"platform_shared"}' where id='${box.id}'`)
    }
  }, 240_000)
})
