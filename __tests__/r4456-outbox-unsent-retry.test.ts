// r4456: TR-05, TR-10
// Ett svar som säkert inte har lämnat oss försöks igen av sig självt. Riktig mottagning, utkorg, sändjournal, databas
// och anslutning. Bara e-postbiblioteket är lokalt, och alla uppgifter är påhittade.
import { createServer, Socket } from 'node:net'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ACTOR, ADDRESS, B, file, id, ID_A, ID_B, MEMBER_A, prepareSharedAddress, prodat, SENDER, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

type SmtpOptions = { getSocket: (options: object, done: (error: Error | null) => void) => void }
const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }> }))
const server = vi.hoisted(() => ({ mode: 'accept' as 'accept' | 'connect' | 'lost' | 'refuse', refusal: { command: 'AUTH PLAIN', code: 535 }, contacts: 0, gate: null as null | Promise<void>, calls: [] as string[], fault: null as null | ((name: string, args: Record<string, unknown>) => object | null), archive: new Map<string, Buffer>(), archiveDown: false }))
vi.mock('nodemailer', () => ({ default: { createTransport: (options: SmtpOptions) => ({ sendMail: async (mail: { envelope?: { to: unknown }; raw?: Buffer; to?: string }) => {
  // Samma ordning som biblioteket: först anslutningen, sedan SMTP.
  if (server.mode === 'connect') await new Promise((resolve, reject) => options.getSocket(options, error => error ? reject(error) : resolve(null)))
  server.contacts += 1
  if (server.gate && server.contacts === 1) await server.gate
  if (server.mode === 'refuse') throw Object.assign(new Error('nej'), { code: 'EPROV', command: server.refusal.command, responseCode: server.refusal.code, response: `${server.refusal.code} nej` })
  server.calls.push(String(mail.raw ?? ''))
  if (server.mode === 'lost') throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', syscall: 'read', command: 'DATA' })
  return { messageId: `<prov-${server.calls.length}@example.invalid>`, response: '250 2.0.0 Ok: queued as PROV', accepted: ['motpart@example.invalid'], rejected: [] }
} }) } }))
vi.mock('@/lib/supabase/service', async original => {
  const actual = await original<{ supabaseService: object }>()
  return { ...actual, supabaseService: new Proxy(actual.supabaseService, { get(target, key) {
    if (key === 'storage') return { from: () => ({
      upload: async (path: string, raw: Buffer) => { if (!server.archiveDown) server.archive.set(path, raw); return { error: null } },
      download: async (path: string) => server.archiveDown ? { data: null, error: { name: 'StorageApiError', message: 'Bad Gateway', status: 502, statusCode: '502' } }
        : { data: new Blob([new Uint8Array(server.archive.get(path) ?? [])]), error: null },
    }) }
    const value = Reflect.get(target, key)
    if (key !== 'rpc') return typeof value === 'function' ? value.bind(target) : value
    return (name: string, args: Record<string, unknown>) => {
      const error = server.fault?.(name, args)
      if (!error) return value.call(target, name, args)
      // Svaret kan gå förlorat fast databasen har sparat anropet.
      const stored = (error as { stored?: boolean }).stored ? value.call(target, name, args) : null
      return Promise.resolve(stored).then(() => ({ data: null, error, status: 500 }))
    }
  } }) }
})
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

import { evaluateProductionTransportSecurity, type EdielRouteRuntimeRow } from '@/lib/ediel/config'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { requeueEdielOutboundWithNewInterchange } from '@/lib/ediel/outbox/requeueOutbound'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { isMailboxRefusal } from '@/lib/ediel/transport/smtpOutcome'
import { processEdielOutbox } from '@/lib/ediel/outbox/processEdielOutbox'
import { drainEdielOutbox } from '@/lib/ediel/outbox/drainEdielOutbox'

// GitHubs prov har inget nät. Ett namn som inte finns svarar därför här, med samma fel som operativsystemet ger.
const connect = Socket.prototype.connect
Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
  const [first, second] = args.flat() as Array<string | number | { host?: string; port?: number; path?: string } | undefined>
  const host = typeof first === 'object' ? first?.host : typeof second === 'string' ? second : 'localhost'
  if (host && host.endsWith('.invalid')) {
    queueMicrotask(() => this.destroy(Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND', errno: -3008, syscall: 'getaddrinfo', hostname: host })))
    return this
  }
  return Reflect.apply(connect, this, args) as Socket
} as typeof connect

const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))
type Row = { id: string; company_id: string; message: string; status: string; last_error: string | null; attempts: number; wait: number | null; reference: string }
/** Raderna i filernas ordning. Svaren skapas samtidigt, så skapandet säger inget om vilken fil som kom först. */
const queue = () => s.rows<Row>(`select o.id,o.company_id,o.ediel_message_id message,o.status,o.last_error,o.attempts,m.interchange_reference reference,
  round(extract(epoch from w.not_before-clock_timestamp())/60)::int wait from ediel_outbox o join ediel_messages m on m.id=o.ediel_message_id
  left join ediel_messages i on i.id=m.related_message_id left join ediel_smtp_throttle_waits w on w.outbox_id=o.id order by i.interchange_reference,o.queued_at,o.id`)
const cases = () => s.rows(`select company_id,status,priority from customer_operation_tasks where task_type='ediel_outbox_unsent' order by company_id`)
const alarms = () => s.rows(`select company_id,status,severity from ediel_drift_alarms where alarm_kind='outbox_unsent' order by company_id`)
const mailbox = () => s.rows<{ status: string; severity: string; company_id: string | null; reason: string }>(`select status,severity,company_id,reason from ediel_unresolved_items where issue_type='ediel_smtp_mailbox_down' order by created_at`)
/** Minuter tills brevlådan prövas igen. Null när den fungerar. */
const pause = async () => (await s.rows<{ wait: number }>(`select round(extract(epoch from not_before-clock_timestamp())/60)::int wait from gridex_ediel_transport.mailbox_hold_v1`))[0]?.wait ?? null
const run = () => processEdielOutbox({ environment: 'production', actorUserId: ACTOR, allCompanies: true })
/** Väntetiden har gått. */
const later = () => s.seed(`update ediel_smtp_throttle_waits set not_before=now()-interval '1 second'; update gridex_ediel_transport.mailbox_hold_v1 set not_before=now()-interval '1 second'`)
/** Arbetaren dog. Raden är fortfarande tagen när tio minuter har gått. */
const abandoned = () => s.seed(`update ediel_outbox set locked_at=now()-interval '11 minutes' where status='sending'`)
async function answers(...companies: string[]) {
  companies.forEach((company, i) => s.deliver(file([prodat(String(i + 1), company)], `FIL${i + 1}`)))
  await s.runJob()
  // Ett svar per bolag räcker; affärssvaren har sin egen ordning efter CONTRL.
  await s.seed(`delete from ediel_outbox where message_family<>'CONTRL'`)
  const rows = await queue()
  expect(rows.map(row => row.status)).toEqual(companies.map(() => 'queued'))
  return rows
}
let closedPort = ''

beforeAll(async () => {
  for (const [key, value] of Object.entries({ ...SMTP_ENV, EDIEL_SMTP_USER: SMTP_ENV.EDIEL_SMTP_FROM })) vi.stubEnv(key, value)
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve))
  closedPort = String((probe.address() as { port: number }).port)
  await new Promise(resolve => probe.close(resolve))
  await stack.start(async db => {
    await prepareSharedAddress(db)
    await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog', 'gridex_ediel_common_header.source_editions', 'gridex_ediel_header_negative_birth.guide_extensions'])
    await applyForwardMigration(db, '20270120656001_ediel_unsent_outbox_retry')
    await applyForwardMigration(db, '20270120656101_ediel_smtp_mailbox_hold')
    await applyForwardMigration(db, '20270120656201_z09b_supply_start_notice_exemption')
    await applyForwardMigration(db, '20270120663001_ediel_outbox_turns')
    await applyForwardMigration(db, '20270120665001_ediel_requeue_keeps_origin')
    await applyForwardMigration(db, '20270120679001_answers_in_arrival_order')
    await applyForwardMigration(db, '20270120679280_ediel_unresolved_notice_columns')
    // PGlite saknar omvandlingen till LATIN1. Provets filer är ren ASCII, så bytena är desamma i UTF8.
    await db.exec(`do $$ declare f record; begin for f in select oid from pg_proc where prosrc ~ 'convert_(to|from)' and prosrc ~ '''LATIN1''' loop
      execute regexp_replace(pg_get_functiondef(f.oid), '''LATIN1''', '''UTF8''', 'g'); end loop; end $$`)
    // PGlite har för liten stack för journalens drygt tjugo lager av innehållskontroller. De har egna prov och rör inte
    // försöket. Här går anropet direkt från det yttersta lagret, med omkön och väntetiderna, till de två journalerna.
    for (const [schema, journal] of [['gridex_ediel_transport', 'mutate_before_source_retry_v1'], ['gridex_outbound_dispatch', 'mutate_before_observed_clock_v1']]) {
      await db.exec(`create or replace function ${schema}.mutate_before_duplicate_protocol_v1(p_input jsonb) returns jsonb
        language sql security definer set search_path to 'pg_catalog' as 'select ${schema}.${journal}($1)'`)
    }
  })
}, 600_000)
afterAll(async () => { vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => {
  server.mode = 'accept'; server.calls = []; server.contacts = 0; server.gate = null; server.refusal = { command: 'AUTH PLAIN', code: 535 }; server.fault = null; server.archiveDown = false
  vi.stubEnv('EDIEL_SMTP_HOST', SMTP_ENV.EDIEL_SMTP_HOST); vi.stubEnv('EDIEL_SMTP_PORT', SMTP_ENV.EDIEL_SMTP_PORT)
  await s.clear()
  await s.seed(`delete from ediel_outbound_requeues; delete from gridex_ediel_transport.mailbox_hold_v1; delete from ediel_unresolved_items; delete from customer_operation_tasks; delete from ediel_drift_alarms; delete from ediel_smtp_throttle_waits; delete from gridex_ediel_transport.reservations; delete from gridex_ediel_transport.attempts;
    delete from gridex_ediel_outbox_batches.items; delete from gridex_ediel_outbox_batches.runs`)
}, 60_000)

it.each(['nekad anslutning', 'DNS-fel'])('%s köar om samma fil, avslutar körningen och sänder en gång när servern svarar', async kind => {
  const [first, second] = await answers(ID_A, ID_B)
  server.mode = 'connect'
  if (kind === 'nekad anslutning') { vi.stubEnv('EDIEL_SMTP_HOST', '127.0.0.1'); vi.stubEnv('EDIEL_SMTP_PORT', closedPort) }
  const stopped = await run()
  expect(stopped, JSON.stringify([stopped, await queue()])).toMatchObject({ claimed: 1, sent: 0, failed: 0, deliveryUncertain: 0, stoppedBy: 'smtp_unavailable' })
  expect(server.calls).toEqual([])
  const [waiting] = (await queue()).filter(row => row.id === first.id)
  expect(waiting).toMatchObject({ status: 'queued', wait: null, reference: first.reference, message: first.message })
  expect(await pause()).toBe(1)
  expect(waiting.last_error).toMatch(/^ediel_smtp_connection_retry_wait: .*(ECONNREFUSED|ENOTFOUND|EAI_AGAIN)/)
  // Resten av kön har inte rörts.
  expect((await queue()).find(row => row.id === second.id)).toMatchObject({ status: 'queued', attempts: 0, last_error: null })

  server.mode = 'accept'
  // Hela kön väntar på brevlådan. Sedan går båda ut i sin ordning.
  expect(await run()).toMatchObject({ claimed: 0 })
  await later()
  expect(await run()).toMatchObject({ claimed: 2, sent: 2 })
  expect(await pause()).toBeNull()
  expect(await run()).toMatchObject({ claimed: 0 })
  expect(server.calls).toHaveLength(2)
  expect((await queue()).map(row => [row.status, row.reference])).toEqual([['sent', first.reference], ['sent', second.reference]])
}, 180_000)

it('en server som är borta länge ger ett brådskande plattformsärende, växande väntan och ingen förlorad fil', async () => {
  const [row] = await answers(ID_A)
  server.mode = 'connect'
  const waits: Array<number | null> = []
  for (let attempt = 1; attempt <= 7; attempt += 1) {
    await run()
    const [now] = await queue()
    expect(now).toMatchObject({ status: 'queued', message: row.message })
    waits.push(await pause())
    expect(await mailbox()).toMatchObject(attempt < 3 ? [] : [{ company_id: null, status: 'open', severity: 'critical' }])
    await later()
  }
  expect(waits).toEqual([1, 2, 4, 8, 8, 8, 8])
  expect([await cases(), await alarms()]).toEqual([[], []])
  expect(await s.rows(`select company_id,urgent from gridex_ops_alarm_mail_queue_v1() where kind='smtp_mailbox_down'`)).toEqual([{ company_id: null, urgent: true }])
  expect(await s.visibleTo(MEMBER_A, 'ediel_unresolved_items')).not.toContain('ediel_smtp_mailbox_down')
  server.mode = 'accept'
  expect(await run()).toMatchObject({ sent: 1 })
  expect(server.calls).toHaveLength(1)
  expect(await mailbox()).toMatchObject([{ status: 'resolved' }])
  expect(await s.rows(`select 1 from gridex_ops_alarm_mail_queue_v1() where kind='smtp_mailbox_down'`)).toEqual([])
}, 180_000)

const sentOrder = async () => (await s.rows<{ reference: string }>(`select i.interchange_reference reference from gridex_ediel_transport.attempts a join ediel_messages m on m.id=a.message_id
  join ediel_messages i on i.id=m.related_message_id where a.classification='accepted' order by a.entered_at`)).map(row => row.reference)

it.each([['AUTH PLAIN', 535], ['AUTH LOGIN', 454], ['CONN', 421], ['MAIL FROM', 550]])('tre rader och %s %i: ett ärende, ingen rad förbrukas, och alla går ut en gång i ordning när brevlådan är rättad', async (command, code) => {
  const rows = await answers(ID_A, ID_B, ID_A)
  server.mode = 'refuse'; server.refusal = { command, code }
  for (let attempt = 1; attempt <= 7; attempt += 1) {
    // Ett enda försök att logga in per körning, och inget före väntetidens slut.
    expect(await run()).toMatchObject({ claimed: 1, sent: 0, failed: 0, deliveryUncertain: 0, stoppedBy: 'smtp_unavailable' })
    expect(server.contacts).toBe(attempt)
    expect(await pause()).toBe([1, 2, 4, 8, 8, 8, 8][attempt - 1])
    expect(await run()).toMatchObject({ claimed: 0 })
    expect(await mailbox()).toMatchObject([{ company_id: null, status: 'open', severity: 'critical', reason: expect.stringContaining(`svarskod ${code}`) }])
    await later()
  }
  const waiting = await queue()
  expect(waiting.map(row => [row.id, row.status, row.wait])).toEqual(rows.map(row => [row.id, 'queued', null]))
  expect(waiting.filter(row => row.last_error)).toMatchObject([{ last_error: `ediel_smtp_mailbox_refused_wait: ediel_smtp_mailbox_refused: ${code}` }])
  expect([await cases(), await alarms()]).toEqual([[], []])

  server.mode = 'accept'
  expect(await run()).toMatchObject({ claimed: 3, sent: 3 })
  expect(server.calls).toHaveLength(3)
  expect(await sentOrder()).toEqual(['FIL1', 'FIL2', 'FIL3'])
  expect(await mailbox()).toMatchObject([{ status: 'resolved' }])
  await later()
  expect(await run()).toMatchObject({ claimed: 0 })
  expect(server.calls).toHaveLength(3)
}, 240_000)

it('saknat lösenord i inställningarna håller kön utan att röra raderna', async () => {
  await answers(ID_A, ID_B)
  vi.stubEnv('EDIEL_SMTP_PASS', ''); vi.stubEnv('EDIEL_SMTP_PASSWORD', '')
  expect(await run()).toMatchObject({ claimed: 1, failed: 0, stoppedBy: 'smtp_unavailable' })
  expect((await queue()).map(row => row.status)).toEqual(['queued', 'queued'])
  expect(await mailbox()).toMatchObject([{ status: 'open', reason: expect.stringContaining('Inställningarna') }])
  vi.stubEnv('EDIEL_SMTP_PASS', SMTP_ENV.EDIEL_SMTP_PASS)
  await later()
  expect(await run()).toMatchObject({ sent: 2 })
}, 180_000)

it.each([['RCPT TO', 550], ['DATA', 554], ['MAIL FROM', 552]])('%s %i gäller bara brevet: raden misslyckas och resten av kön sänds', async (command, code) => {
  await answers(ID_A, ID_B)
  server.mode = 'refuse'; server.refusal = { command, code }
  server.fault = name => { if (name === 'gridex_ediel_transport_attempt_v1' && server.contacts === 1) server.mode = 'accept'; return null }
  expect(await run()).toMatchObject({ claimed: 2, sent: 1, failed: 1 })
  expect((await queue()).map(row => row.status).sort()).toEqual(['failed', 'sent'])
  expect(await mailbox()).toEqual([])
  expect(await cases()).toMatchObject([{ status: 'open', priority: 'urgent' }])
}, 180_000)

it('e-postservern är nere över dygnsskiftet: Z03L går inte ut dagen efter sista sändningsdagen, men svaret går ut', async () => {
  const [reply, late] = await answers(ID_A, ID_B)
  const day = (offset: number) => stockholmDateForInstant(new Date(Date.now() + offset * 86_400_000)).replaceAll('-', '')
  const wire = (start: number) => `UNA:+.? 'UNB+UNOC:3+1:ZZ+2:ZZ+261222:0800+SEN'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOK+9+AB'LIN+1++735999100000000001:::9'DTM+92:${day(start)}0000:203'CCI++Z13'CAV+Z22'UNT+7+1'UNZ+1+SEN'`
  await s.seed(`update ediel_messages set message_family='PRODAT',message_code='Z03',ack_outcome=null,related_message_id=null,original_message_id=null,
    rule_profile_version_id=gen_random_uuid(),rule_pack_checksum=repeat('a',64),raw_payload=$w$${wire(14)}$w$ where id='${late.message}'`)
  // Bolaget är i drift och får sända affärsmeddelanden. Underlaget för driftsättning har egna prov.
  await s.seed(`create or replace function public.canonical_ediel_production_evidence_readiness(p_company_id uuid) returns jsonb language sql stable as $f$select '{"ready":true}'::jsonb$f$;
    insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values ('${late.company_id}','ediel_production',true,'ready')
      on conflict (company_id,capability_code) do update set enabled=true,readiness_status='ready';
    insert into ediel_production_state(company_id,state) values ('${late.company_id}','live') on conflict (company_id) do update set state='live'`)
  // Sista sändningsdagen: servern svarar inte.
  server.mode = 'connect'; vi.stubEnv('EDIEL_SMTP_HOST', '127.0.0.1'); vi.stubEnv('EDIEL_SMTP_PORT', closedPort)
  expect(await run()).toMatchObject({ sent: 0, failed: 0, stoppedBy: 'smtp_unavailable' })
  expect((await queue()).map(row => row.status)).toEqual(['queued', 'queued'])
  // Dagen efter: samma meddelande är skrivet i går, och starten ligger nu 13 dagar bort.
  server.mode = 'accept'; vi.stubEnv('EDIEL_SMTP_HOST', SMTP_ENV.EDIEL_SMTP_HOST); vi.stubEnv('EDIEL_SMTP_PORT', SMTP_ENV.EDIEL_SMTP_PORT)
  await s.seed(`update ediel_messages set created_at=now()-interval '1 day',raw_payload=$w$${wire(13)}$w$ where id='${late.message}'`)
  await later()
  const next = await run(), after = await queue()
  expect(next, JSON.stringify(after)).toMatchObject({ claimed: 2, sent: 1, failed: 1 })
  expect(after.find(row => row.id === reply.id)).toMatchObject({ status: 'sent' })
  expect(after.find(row => row.id === late.id)).toMatchObject({ status: 'failed', last_error: expect.stringMatching(/^ediel_own_send_deadline_passed: Sändfristen gick ut/) })
  expect(server.calls).toHaveLength(1)
  expect(await s.rows(`select company_id,priority,description,metadata->'requeue' requeue from customer_operation_tasks where task_type='ediel_outbox_unsent'`)).toMatchObject([
    { company_id: late.company_id, priority: 'urgent', description: expect.stringContaining('Köa inte om det'), requeue: false }])
  // En omsändning får en ny skapandetid men öppnar inte fönstret igen.
  await expect(requeueEdielOutboundWithNewInterchange({ companyId: late.company_id, outboxId: late.id, actorUserId: ACTOR, reason: 'Försöker igen' })).rejects.toThrow('ediel_requeue_deadline_passed')
}, 180_000)

it('Z09B efter månadens gräns: väntar när frågan inte kan besvaras, stoppas vid ett vanligt byte och släpps vidare vid en ny leverans', async ({ onTestFinished }) => {
  const [row] = await answers(ID_B)
  const [year, month] = stockholmDateForInstant(new Date()).split('-').map(Number), first = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10).replaceAll('-', '')
  const wire = `UNA:+.? 'UNB+UNOC:3+${ADDRESS}:ZZ+${SENDER}:ZZ+261222:0800+SEN++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z09+DOK+9+AB'LIN+1++735999100000000001:::9'DTM+157:${first}0000:203'CCI++Z13'CAV+Z27'UNT+7+1'UNZ+1+SEN'`
  await s.seed(`update ediel_messages set message_family='PRODAT',message_code='Z09',ack_outcome=null,related_message_id=null,original_message_id=null,rule_profile_version_id=gen_random_uuid(),rule_pack_checksum=repeat('a',64),
    raw_payload=$w$${wire}$w$,created_at='${new Date(Date.UTC(year, month - 1, 0, 11)).toISOString()}' where id='${row.message}'`)
  // answers() gav oss en CONTRL på en kvittensväg. Inte ens med TLS får den användas för Z09B.
  const [notice] = await s.rows<EdielMessageRow>('select * from ediel_messages where company_id=$1 and id=$2', [row.company_id, row.message])
  expect(notice).toMatchObject({ message_family: 'PRODAT', message_code: 'Z09', receiver_ediel_id: SENDER })
  expect(isPrescribedEdielResponse(notice)).toBe(false)
  expect(await evaluateEdielRouteContract(notice)).toMatchObject({ ok: false, blocker: 'grid_owner_receipt_tls_required' })

  // prepareAndQueueBrpChangeZ09 väljer customer_masterdata till samma juridiska mottagare.
  const owner = id(811), route = id(812), profile = id(813)
  onTestFinished(async () => {
    await s.seed(`delete from ediel_route_profiles where id='${profile}'; delete from communication_routes where id='${route}'; delete from grid_owners where id='${owner}'`)
  })
  await s.seed(`insert into grid_owners(id,name,owner_code,ediel_id) values ('${owner}','Provnät','PROV-Z09B','${SENDER}');
    insert into communication_routes(id,company_id,route_name,route_scope,environment_type,grid_owner_id,target_email,target_system)
      select '${route}',company_id,'Z09B','customer_masterdata','production','${owner}',receiver_email,'production_ediel'
      from ediel_messages where id='${row.message}' and company_id='${row.company_id}';
    insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_active,is_enabled,sender_ediel_id,receiver_ediel_id,
      application_reference,message_family,business_code,tls_required,encryption_mode,transport_security_mode,mailbox,smtp_host,smtp_port,default_test_flag)
      values ('${profile}','${row.company_id}','${route}','production',true,true,'${ADDRESS}','${SENDER}',
        '23-DDQ-PRODAT','PRODAT','Z09',true,'none','unencrypted','${SMTP_ENV.EDIEL_SMTP_FROM}','${SMTP_ENV.EDIEL_SMTP_HOST}',465,0);
    update ediel_messages set communication_route_id='${route}',route_profile_id='${profile}',grid_owner_id='${owner}',application_reference='23-DDQ-PRODAT'
      where id='${row.message}' and company_id='${row.company_id}';
    update ediel_outbox set message_family='PRODAT',message_code='Z09',route_profile_id='${profile}',ack_outcome=null
      where id='${row.id}' and company_id='${row.company_id}'`)
  const [runtime] = await s.rows<EdielRouteRuntimeRow>('select * from ediel_route_runtime_v where company_id=$1 and route_profile_id=$2', [row.company_id, profile])
  expect(runtime).toMatchObject({ route_scope: 'customer_masterdata', message_family: 'PRODAT', business_code: 'Z09', grid_owner_id: owner,
    receiver_ediel_id: notice.receiver_ediel_id, target_email: notice.receiver_email, tls_required: true, certificate_id: null })
  const blockers = (overrides: Partial<EdielRouteRuntimeRow>) => {
    const result = evaluateProductionTransportSecurity({ runtime: { ...runtime, ...overrides } })
    expect(result.ok).toBe(false)
    return result.issues.map(issue => issue.key)
  }
  expect(blockers({ tls_required: false })).toContain('grid_owner_prodat_tls_required')
  expect(blockers({ tls_required: false, encryption_mode: 'smime', transport_security_mode: 'required_encrypted', certificate_id: id(814) }))
    .toEqual(['grid_owner_prodat_tls_required'])
  expect(blockers({ tls_required: false, encryption_mode: 'smime', transport_security_mode: 'required_encrypted' }))
    .toEqual(['grid_owner_prodat_tls_required', 'certificate_missing'])
  await s.seed(`create or replace function public.canonical_ediel_production_evidence_readiness(p_company_id uuid) returns jsonb language sql stable as $f$select '{"ready":true}'::jsonb$f$;
    insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values ('${row.company_id}','ediel_production',true,'ready')
      on conflict (company_id,capability_code) do update set enabled=true,readiness_status='ready';
    insert into ediel_production_state(company_id,state) values ('${row.company_id}','live') on conflict (company_id) do update set state='live'`)
  server.fault = name => name === 'ediel_brp_change_message_exemption_v1' ? { message: 'timeout' } : null
  await run(); expect(await queue()).toMatchObject([{ status: 'queued', last_error: 'ediel_own_send_check_unavailable' }]); expect(server.calls).toEqual([])
  // Ändringen finns inte bland bolagets nya leveranser: ett vanligt byte.
  server.fault = null; await later(); await run(); expect(await queue()).toMatchObject([{ status: 'failed', last_error: expect.stringMatching(/^ediel_own_send_deadline_passed: /) }]); expect(server.calls).toEqual([])
  const again = () => requeueEdielOutboundWithNewInterchange({ companyId: row.company_id, outboxId: row.id, actorUserId: ACTOR, reason: 'Försöker igen' })
  await expect(again()).rejects.toThrow('ediel_requeue_deadline_passed')
  server.fault = name => name === 'ediel_brp_change_message_exemption_v1' ? { message: 'timeout' } : null; await expect(again()).rejects.toThrow('ediel_requeue_deadline_unknown'); server.fault = null
  // Följer en ny leverans. Vilka fall det gäller, och ändringens eget underlag, har egna prov.
  await s.seed(`create or replace function public.ediel_brp_change_message_exemption_v1(p_company_id uuid,p_message_id uuid) returns text language sql as $f$select 'z04_supply_start'$f$;
    update ediel_outbox set status='queued',last_error=null,locked_at=null,locked_by=null where id='${row.id}'`)
  await expect(again()).rejects.not.toThrow(/deadline/); await later(); await run()
  // Fristen är uppfylld och TLS krävs. PRODAT utan S/MIME är fortfarande spärrat.
  expect(await queue()).toMatchObject([{ status: 'blocked', last_error: 'production_prodat_smime_required' }])
  expect(server.contacts).toBe(0)
  expect(server.calls).toEqual([])
}, 180_000)

it('handläggaren köar om en misslyckad rad: ärendet stängs och filen sänds en gång med ny referens', async () => {
  const [row] = await answers(ID_A)
  server.mode = 'refuse'; server.refusal = { command: 'RCPT TO', code: 550 }
  expect(await run()).toMatchObject({ failed: 1 })
  expect(await s.rows(`select status,metadata->'requeue' requeue,metadata->>'outboxId' outbox from customer_operation_tasks where task_type='ediel_outbox_unsent'`)).toEqual([{ status: 'open', requeue: true, outbox: row.id }])
  const again = await requeueEdielOutboundWithNewInterchange({ companyId: A, outboxId: row.id, actorUserId: MEMBER_A, reason: 'Adressen är rättad' })
  expect(await cases()).toMatchObject([{ status: 'done' }])
  expect(await alarms()).toMatchObject([{ status: 'resolved' }])
  server.mode = 'accept'
  expect(await run()).toMatchObject({ sent: 1 })
  expect((await queue()).map(item => [item.id, item.status]).sort()).toEqual([[row.id, 'failed'], [again.outboxId, 'sent']].sort())
  expect(server.calls).toHaveLength(1)
}, 180_000)

it('ett bundet meddelande sänds om som samma fil: först när filen saknas, och aldrig två gånger', async () => {
  const real = (await s.rows<{ f: string }>(`select pg_get_functiondef('gridex_ediel_transport.bound_to_origin_v1(uuid,uuid)'::regprocedure) f`))[0].f
  // Vilka meddelanden som är bundna har egna prov. Här går provets svar genom samma väg.
  await s.seed(`create or replace function gridex_ediel_transport.bound_to_origin_v1(p_company_id uuid,p_message_id uuid) returns boolean language sql stable as 'select true'`)
  try {
    const [row] = await answers(ID_A)
    const again = () => requeueEdielOutboundWithNewInterchange({ companyId: A, outboxId: row.id, actorUserId: MEMBER_A, reason: 'Adressen är rättad' })
    server.mode = 'refuse'; server.refusal = { command: 'RCPT TO', code: 550 }
    expect(await run()).toMatchObject({ failed: 1 })
    const clicks = await Promise.allSettled([again(), again()])
    expect(clicks.filter(click => click.status === 'fulfilled')).toMatchObject([{ value: { messageId: row.message, outboxId: row.id, sameMessage: true } }])
    expect(await cases()).toMatchObject([{ status: 'done' }]); expect(await alarms()).toMatchObject([{ status: 'resolved' }])
    // Nästa försök bryts efter anslutningen. Då krävs motpartens besked.
    server.mode = 'lost'
    expect(await run()).toMatchObject({ deliveryUncertain: 1 })
    await expect(again()).rejects.toThrow('ediel_requeue_contact_required')
    await s.seed(`insert into ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,payload) select company_id,ediel_message_id,'ediel_resend_contact','Kontakt',jsonb_build_object(
      'attempts',jsonb_build_array(jsonb_build_object('outboxId',id,'attemptId',current_send_attempt_id)),'contact',jsonb_build_object('recordedBy',updated_by,'channel','phone','confirmation','Filen saknas','outcome','missing','contactedAt',clock_timestamp())) from ediel_outbox where id='${row.id}'`)
    expect(await again()).toMatchObject({ messageId: row.message, sameMessage: true })
    server.mode = 'accept'; server.calls = []
    expect(await run()).toMatchObject({ claimed: 1, sent: 1 })
    expect(server.calls).toHaveLength(1)
    expect(await queue()).toMatchObject([{ id: row.id, message: row.message, status: 'sent', reference: row.reference }])
    expect(await s.rows(`select classification from gridex_ediel_transport.attempts where message_id='${row.message}' order by entered_at`)).toEqual([{ classification: 'explicit_negative' }, { classification: 'unknown' }, { classification: 'accepted' }])
    await expect(again()).rejects.toThrow('ediel_requeue_contact_required')
    expect(await run()).toMatchObject({ claimed: 0 })
  } finally { await s.seed(real) }
}, 180_000)

/** En fil som vår e-postserver tog emot, som motparten saknar och som är köad igen. */
async function missingAfterAcceptance(work: (item: { row: Row; again: () => Promise<unknown>; missing: () => Promise<unknown>; attempts: () => Promise<Array<{ classification: string; id: string }>> }) => Promise<void>) {
  const real = (await s.rows<{ f: string }>(`select pg_get_functiondef('gridex_ediel_transport.bound_to_origin_v1(uuid,uuid)'::regprocedure) f`))[0].f
  await s.seed(`create or replace function gridex_ediel_transport.bound_to_origin_v1(p_company_id uuid,p_message_id uuid) returns boolean language sql stable as 'select true'`)
  try {
    const [row] = await answers(ID_A)
    const again = () => requeueEdielOutboundWithNewInterchange({ companyId: A, outboxId: row.id, actorUserId: MEMBER_A, reason: 'Motparten saknar filen' })
    const missing = () => s.seed(`delete from ediel_manual_review_items where ediel_message_id='${row.message}'; insert into ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,payload) select company_id,ediel_message_id,'ediel_resend_contact','Kontakt',jsonb_build_object(
      'attempts',jsonb_build_array(jsonb_build_object('outboxId',id,'attemptId',current_send_attempt_id)),'contact',jsonb_build_object('recordedBy',updated_by,'channel','phone','confirmation','Filen saknas','outcome','missing','contactedAt',clock_timestamp())) from ediel_outbox where id='${row.id}'`)
    const attempts = () => s.rows<{ classification: string; id: string }>(`select classification,id from gridex_ediel_transport.attempts where message_id='${row.message}' order by observed_at`)
    expect(await run()).toMatchObject({ sent: 1 })
    await expect(again()).rejects.toThrow('ediel_requeue_contact_required')
    await missing()
    expect(await again()).toMatchObject({ messageId: row.message, outboxId: row.id, sameMessage: true })
    await expect(again()).rejects.toThrow('ediel_requeue_status_not_requeueable')
    server.calls = []; server.contacts = 0
    await work({ row, again, missing, attempts })
  } finally { await s.seed(real) }
}
const receipt = (message: string) => s.rows<{ attempt: string; same: boolean }>(`select p->>'attemptId' attempt,(p->>'observedAt')::timestamptz=m.message_sent_at same from ediel_messages m cross join lateral gridex_ediel_transport.accepted_source_projection_current_v1(m) p where m.id='${message}'`)

it('en mottagen fil som motparten saknar sänds en gång till med eget försök och eget kvitto', async () => missingAfterAcceptance(async ({ row, again, missing, attempts }) => {
  const [first] = await attempts(), before = await s.rows(`select * from gridex_ediel_transport.attempts where id='${first.id}'`)
  expect(await receipt(row.message)).toEqual([{ attempt: first.id, same: true }])
  expect(await run()).toMatchObject({ claimed: 1, sent: 1 })
  expect(server.calls).toHaveLength(1)
  const all = await attempts()
  expect(all.map(item => item.classification)).toEqual(['accepted', 'accepted'])
  expect(await s.rows(`select * from gridex_ediel_transport.attempts where id='${first.id}'`)).toEqual(before)
  expect(await receipt(row.message)).toEqual([{ attempt: all[1].id, same: true }])
  expect(await queue()).toMatchObject([{ id: row.id, status: 'sent', reference: row.reference }])
  // Beskedet gällde den första sändningen. Den nya kräver ett nytt.
  await expect(again()).rejects.toThrow('ediel_requeue_contact_required')
  expect(await run()).toMatchObject({ claimed: 0 })
  await missing(); await again()
  expect(await run()).toMatchObject({ sent: 1 })
  expect(await attempts()).toHaveLength(3)
}), 180_000)

it('når vi inte e-postservern efter beskedet försöks filen igen och syns som osänd', async () => missingAfterAcceptance(async ({ row, attempts }) => {
  server.mode = 'connect'
  for (let i = 0; i < 3; i++) {
    expect(await run()).toMatchObject({ claimed: 1, sent: 0, failed: 0, deliveryUncertain: 0 })
    expect(await queue()).toMatchObject([{ id: row.id, status: 'queued' }])
    await later()
  }
  // En server som är borta larmar plattformen, precis som för andra filer.
  expect(await mailbox()).toMatchObject([{ status: 'open', severity: 'critical' }])
  server.mode = 'accept'
  expect(await run()).toMatchObject({ claimed: 1, sent: 1 })
  expect(server.calls).toHaveLength(1)
  expect((await attempts()).filter(item => item.classification === 'accepted')).toHaveLength(2)
}), 180_000)

it('nekar e-postservern filen efter beskedet syns den som osänd post i bolaget', async () => missingAfterAcceptance(async ({ row }) => {
  server.mode = 'refuse'; server.refusal = { command: 'RCPT TO', code: 550 }
  expect(await run()).toMatchObject({ claimed: 1, sent: 0, failed: 1, deliveryUncertain: 0 })
  expect(await queue()).toMatchObject([{ id: row.id, status: 'failed' }])
  expect(await cases()).toMatchObject([{ company_id: A, status: 'open' }]); expect(await alarms()).toMatchObject([{ company_id: A, status: 'open' }])
}), 180_000)

it('försvinner anslutningen efter beskedet är filen osäker igen och kräver ett nytt besked', async () => missingAfterAcceptance(async ({ again, missing }) => {
  server.mode = 'lost'
  expect(await run()).toMatchObject({ deliveryUncertain: 1 })
  await expect(again()).rejects.toThrow('ediel_requeue_contact_required')
  await missing()
  expect(await again()).toMatchObject({ sameMessage: true })
}), 180_000)

it.each(['före körningen', 'prepare', 'enter'])('motpartens svar %s stoppar den nya sändningen utan fel eller ärende', async when => missingAfterAcceptance(async ({ row, attempts }) => {
  const [first] = await attempts(), answer = () => s.rows(`update ediel_messages set contrl_status='accepted' where id='${row.message}'`)
  let answered: Promise<unknown> | null = null
  if (when === 'före körningen') await answer()
  else server.fault = (name, args) => { if (name === 'gridex_ediel_transport_attempt_v1' && (args.p_input as { action: string }).action === when) answered ??= answer(); return null }
  expect(await run()).toMatchObject({ claimed: 1, sent: 0, failed: 0, deliveryUncertain: 0 })
  await answered
  expect(server.contacts).toBe(0)
  expect(await queue()).toMatchObject([{ id: row.id, status: 'sent', last_error: 'Motparten har svarat. Filen sändes inte igen.' }])
  // Den första sändningen och dess kvitto gäller.
  expect(await receipt(row.message)).toEqual([{ attempt: first.id, same: true }])
  expect(await s.rows(`select o.sent_at is not null sent,r.state from ediel_outbox o join gridex_ediel_transport.reservations r on r.message_id=o.ediel_message_id where o.id='${row.id}'`)).toEqual([{ sent: true, state: 'released' }])
  expect(await cases()).toEqual([]); expect(await alarms()).toEqual([])
  expect(await s.rows(`select issue_type from ediel_manual_review_items where issue_type<>'ediel_resend_contact'`)).toEqual([])
  expect(await run()).toMatchObject({ claimed: 0 })
}), 180_000)

it('ett tillfälligt databasfel före sändningen försöks fem gånger inom svarstiden och blir sedan ett ärende', async () => {
  const [row] = await answers(ID_B)
  server.fault = (name, args) => name === 'gridex_ediel_transport_attempt_v1' && (args.p_input as { action: string }).action === 'prepare'
    ? { code: '57014', message: 'canceling statement due to statement timeout' } : null
  const waits: number[] = []
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const result = await run()
    const [now] = await queue()
    if (attempt < 5) {
      expect(now, JSON.stringify(result)).toMatchObject({ status: 'queued', message: row.message })
      expect(result.stoppedBy).not.toBe('smtp_unavailable')
      waits.push(now.wait!)
      expect(await cases()).toEqual([])
    } else expect(now).toMatchObject({ status: 'failed' })
    await later()
  }
  expect(waits).toEqual([1, 2, 4, 8])
  // Kön körs var femte minut, så varje väntan kan bli upp till fem minuter längre.
  expect(waits.reduce((sum, wait) => sum + Math.ceil(wait / 5) * 5, 0)).toBeLessThanOrEqual(30)
  expect(await cases()).toEqual([{ company_id: B, status: 'open', priority: 'urgent' }])
  expect(await alarms()).toMatchObject([{ company_id: B, status: 'open' }])
  expect(await run()).toMatchObject({ claimed: 0 })
  expect(server.calls).toEqual([])

  // En handläggare köar om. Räkningen börjar på nytt och ärendet stängs när filen har sänts.
  await s.seed(`update ediel_outbox set status='queued',last_error=null where id='${row.id}'`)
  await run()
  expect((await queue())[0]).toMatchObject({ status: 'queued', wait: 1 })
  server.fault = null
  await later()
  expect(await run()).toMatchObject({ sent: 1 })
  expect(await cases()).toEqual([{ company_id: B, status: 'done', priority: 'urgent' }])
}, 180_000)

it('filarkivet svarar inte: raden väntar och sänds när arkivet är tillbaka', async () => {
  await answers(ID_A)
  server.archiveDown = true
  await run()
  expect(await queue()).toMatchObject([{ status: 'queued', wait: 1, last_error: expect.stringMatching(/^ediel_unsent_retry_wait: /) }])
  server.archiveDown = false
  await later()
  expect(await run()).toMatchObject({ sent: 1 })
}, 180_000)

it.each(['före', 'efter'])('journalen svarar inte när försöket ska börja, felet kom %s att det sparades: raden köas om', async when => {
  const [row] = await answers(ID_A)
  let failed = false
  server.fault = (name, args) => {
    if (failed || name !== 'gridex_ediel_transport_attempt_v1' || (args.p_input as { action: string }).action !== 'enter') return null
    failed = true
    return { code: '57014', message: 'canceling statement due to statement timeout', stored: when === 'efter' }
  }
  await run()
  expect(server.calls).toEqual([])
  expect((await queue())[0]).toMatchObject({ status: 'queued', wait: 1, message: row.message })
  await later()
  expect(await run()).toMatchObject({ sent: 1 })
  expect(server.calls).toHaveLength(1)
}, 180_000)

it('ett varaktigt fel försöks inte igen men blir ett ärende', async () => {
  await answers(ID_A)
  server.fault = name => name === 'gridex_ediel_transport_attempt_v1' ? { code: '23514', message: 'ediel_transport_binding_invalid' } : null
  await run()
  expect(await queue()).toMatchObject([{ status: 'failed', wait: null }])
  expect(await cases()).toEqual([{ company_id: A, status: 'open', priority: 'urgent' }])
  server.fault = null
  expect(await run()).toMatchObject({ claimed: 0 })
  expect(server.calls).toEqual([])
}, 180_000)

it('ett avbrott efter anslutningen kräver kontakt med motparten och köas aldrig om', async () => {
  await answers(ID_A)
  server.mode = 'lost'
  expect(await run()).toMatchObject({ deliveryUncertain: 1 })
  server.mode = 'accept'
  for (let i = 0; i < 2; i += 1) { await later(); await abandoned(); expect(await run()).toMatchObject({ claimed: 0 }) }
  expect(await queue()).toMatchObject([{ status: 'delivery_uncertain' }])
  expect(server.calls).toHaveLength(1)
}, 180_000)

/** Arbetaren dör i ett visst steg: varje anrop därefter saknar svar, och tio minuter senare tas raden igen. */
const dies = async (when: (name: string, args: Record<string, unknown>) => boolean) => {
  let dead = false
  server.fault = (name, args) => (dead ||= when(name, args)) && /transport_attempt|outbox|dispatch/.test(name) ? { code: '08006', message: 'connection failure' } : null
  await run().catch(() => null)
  server.fault = null
  await abandoned()
}
const action = (wanted: string) => (name: string, args: Record<string, unknown>) => name === 'gridex_ediel_transport_attempt_v1' && (args.p_input as { action: string }).action === wanted

it.each(['prepare', 'enter'])('arbetaren dör vid %s: raden köas om och filen sänds en gång', async step => {
  const [row] = await answers(ID_A)
  await dies(action(step))
  expect(server.calls).toEqual([])
  await run()
  expect((await queue())[0], JSON.stringify(await queue())).toMatchObject({ status: 'queued', message: row.message })
  await later()
  expect(await run()).toMatchObject({ sent: 1 })
  expect(server.calls).toHaveLength(1)
}, 180_000)

it('arbetaren dör sedan servern tagit emot filen: raden köas aldrig om', async () => {
  await answers(ID_A)
  await dies(action('observe'))
  expect(server.calls).toHaveLength(1)
  for (let i = 0; i < 2; i += 1) { await later(); await run() }
  expect((await queue())[0].status).toBe('delivery_uncertain')
  expect(server.calls).toHaveLength(1)
}, 180_000)

it('en arbetare som har förlorat raden får inte köa om den, och två arbetare sänder en gång', async () => {
  const [row] = await answers(ID_A)
  const retry = (company: string, attempt: string, worker: string) => s.rows<{ state: string }>(`select gridex_retry_unsent_ediel_outbox_v1($1,$2,$3,$4,'prov')->>'state' state`, [company, row.id, attempt, worker])
  const attempt = '00000000-0000-4000-8000-0000000000a1'
  await s.seed(`update ediel_outbox set status='sending',locked_by='ny',locked_at=now(),current_send_attempt_id='${attempt}' where id='${row.id}'`)
  expect(await retry(A, attempt, 'gammal')).toEqual([{ state: 'not_owned' }])
  expect(await retry(A, '00000000-0000-4000-8000-0000000000a2', 'ny')).toEqual([{ state: 'not_owned' }])
  expect(await retry(B, attempt, 'ny')).toEqual([{ state: 'not_owned' }])
  expect((await queue())[0].status).toBe('sending')
  await s.seed(`update ediel_outbox set status='queued',locked_by=null,locked_at=null,current_send_attempt_id=null where id='${row.id}'`)
  const runs = await Promise.all([run(), run()])
  expect(runs.reduce((sum, item) => sum + item.sent, 0)).toBe(1)
  expect(server.calls).toHaveLength(1)
}, 180_000)

it.each([
  ['pre_connect_negative', { error: { phase: 'before_implicit_tls', code: 'ECONNREFUSED' } }, 'queued'],
  ['explicit_negative', { smtpCode: 535, queueId: null, error: { command: 'AUTH PLAIN', responseCode: 535, response: '535 nej' } }, 'queued'],
  ['explicit_negative', { smtpCode: 550, queueId: null, error: { command: 'RCPT TO', responseCode: 550, response: '550 nej' } }, 'may_have_left'],
  ['unknown', { error: { code: 'ECONNRESET' } }, 'may_have_left'],
  ['utan utfall', null, 'may_have_left'],
])('journalen för Z08H, %s: raden köas bara om när filen säkert är osänd', async (classification, provider, expected) => {
  const [row] = await answers(ID_A)
  const attempt = '00000000-0000-4000-8000-0000000000b1', lane = 'gridex_outbound_dispatch'
  const event = (kind: string, facts: object) => `insert into ${lane}.events(message_id,attempt_id,company_id,environment,kind,facts) values ('${row.message}','${attempt}','${A}','production','${kind}','${JSON.stringify(facts)}');`
  await s.seed(`delete from ${lane}.events; delete from ${lane}.reservations; delete from ${lane}.attempts;
    update ediel_outbox set status='sending',locked_by='h',locked_at=now(),current_send_attempt_id='${attempt}' where id='${row.id}';
    insert into ${lane}.originals(message_id,company_id,environment,raw_payload,payload_hash,facts) values ('${row.message}','${A}','production','prov','prov','{}');
    insert into ${lane}.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding) values ('${attempt}','${row.message}','${A}','production','${ACTOR}','{"kind":"worker","sendAttemptId":"${attempt}"}','{}');
    insert into ${lane}.reservations values ('${row.message}','${attempt}','provider_call_entered');
    ${event('provider_call_entered', {})}${provider ? event('provider_result', { classification, provider }) : ''}`)
  const [answer] = await s.rows<{ result: object }>(`select gridex_retry_unsent_ediel_outbox_v1($1,$2,$3,'h','prov') result`, [A, row.id, attempt])
  expect(answer.result).toMatchObject(expected === 'queued' ? { state: 'queued', connection: true } : { state: expected })
  expect((await queue())[0].status).toBe(expected === 'queued' ? 'queued' : 'sending')
  expect(await s.rows(`select state from ${lane}.reservations`)).toEqual([{ state: expected === 'queued' ? 'released' : 'provider_call_entered' }])
}, 180_000)

it('en rad utan körjournal blir osäker leverans som förut', async () => {
  const [row] = await answers(ID_A)
  await s.seed(`update ediel_outbox set status='sending',locked_by='okänd',locked_at=now()-interval '11 minutes',current_send_attempt_id=gen_random_uuid() where id='${row.id}'`)
  await run()
  expect((await queue())[0].status).toBe('delivery_uncertain')
  expect(server.calls).toEqual([])
}, 180_000)

it('bara tjänsten får köa om', async () => {
  for (const role of ['anon', 'authenticated']) expect(await s.rows(`select has_function_privilege($1,'public.gridex_retry_unsent_ediel_outbox_v1(uuid,uuid,uuid,text,text)','execute') allowed,
    has_table_privilege($1,'gridex_ediel_transport.unsent_retries_v1','select') readable`, [role])).toEqual([{ allowed: false, readable: false }])
})

it('kod och databas har samma regel för vad som gäller hela brevlådan', async () => {
  const error = (command: string | null, code: number | null, response = code === null ? null : `${code} nej`) => ({ command, responseCode: code, response })
  const results = [...['CONN', 'EHLO', 'HELO', 'LHLO', 'STARTTLS', 'AUTH PLAIN', 'AUTH CRAM-MD5', 'MAIL FROM', 'RCPT TO', 'DATA', 'API', null].flatMap(command => [421, 452, 454, 501, 530, 535, 550, 552, 553, 555].map(code => error(command, code))),
    error('AUTH PLAIN', null), error('AUTH PLAIN', 250), error('AUTH PLAIN', 535, '550 nej'), error('AUTH PLAIN', 535, null as unknown as string)]
    .map(item => ({ smtpCode: item.responseCode, queueId: null, error: item }))
  const [{ verdicts }] = await s.rows<{ verdicts: boolean[] }>(`select array_agg(gridex_ediel_transport.is_mailbox_refusal_v1(value) order by ordinality) verdicts from jsonb_array_elements($1::jsonb) with ordinality`, [JSON.stringify(results)])
  expect(verdicts).toEqual(results.map(isMailboxRefusal))
  expect(verdicts.filter(Boolean)).toHaveLength(76)
})

it('två schemalagda körningar samtidigt sänder varje meddelande en gång', async () => {
  const rows = await answers(ID_A, ID_B, ID_A, ID_B)
  const scheduled = () => drainEdielOutbox({ actorUserId: ACTOR, environment: 'production', lanes: 3 })
  const runs = await Promise.all([scheduled(), scheduled()])
  expect(runs.map(own => own.stoppedBy)).toEqual(['queue_empty', 'queue_empty'])
  expect(runs[0].sent + runs[1].sent).toBe(4)
  expect(server.calls).toHaveLength(4)
  expect(new Set(await sentOrder()).size).toBe(4)
  expect((await queue()).map(row => [row.id, row.status, row.attempts]).sort()).toEqual(rows.map(row => [row.id, 'sent', 1]).sort())
}, 240_000)

it('en körning som står still hos e-postservern hindrar inte nästa, och dess eget meddelande sänds en gång', async () => {
  const rows = await answers(ID_A, ID_B, ID_A)
  let release = () => {}
  server.gate = new Promise<void>(resolve => { release = resolve })
  const slow = drainEdielOutbox({ actorUserId: ACTOR, environment: 'production', lanes: 1 })
  await vi.waitFor(() => expect(server.contacts).toBe(1), { timeout: 60_000, interval: 50 })
  const next = await drainEdielOutbox({ actorUserId: ACTOR, environment: 'production', lanes: 3 })
  expect(next).toMatchObject({ claimed: 2, sent: 2, stoppedBy: 'queue_empty' })
  expect((await queue()).filter(row => row.status === 'sending')).toHaveLength(1)
  release()
  expect(await slow).toMatchObject({ claimed: 1, sent: 1, stoppedBy: 'queue_empty' })
  expect(server.calls).toHaveLength(3)
  expect((await queue()).map(row => [row.id, row.status, row.attempts]).sort()).toEqual(rows.map(row => [row.id, 'sent', 1]).sort())
}, 240_000)

// 110. Vercel startar Ediel-kön varannan minut. Flytta väntan med samma
// tidssteg, även när nästa försök ligger längre fram än nästa körning.
it.each([5, 120, 1440])('Ediel utan SMTP i %i minuter. Alla svar går ut en gång i rätt ordning', async outage => {
  const backlog = await answers(ID_A, ID_B, ID_A)
  const expected = backlog.map(row => [row.id, row.company_id, row.message, row.reference])
  const originals = async () => (await queue()).map(row => [row.id, row.company_id, row.message, row.reference])
  server.mode = 'refuse'
  server.refusal = { command: 'CONN', code: 421 }
  let elapsed = 0
  while (elapsed < outage) {
    expect(await run()).toMatchObject({ claimed: 1, sent: 0, failed: 0, deliveryUncertain: 0, stoppedBy: 'smtp_unavailable' })
    const delay = await pause()
    expect(delay).toBeGreaterThan(0)
    expect(delay).toBeLessThanOrEqual(8)
    const next = Math.ceil(delay! / 2) * 2
    // Avstängningen gäller hela brevlådan, också när det finns yngre brev i ett annat bolag.
    expect(await run()).toMatchObject({ claimed: 0 })
    await s.seed(`update gridex_ediel_transport.mailbox_hold_v1 set not_before=not_before-interval '${next} minutes';
      update ediel_outbox set queued_at=queued_at-interval '${next} minutes' where status='queued'`)
    elapsed += next
  }
  expect(server.calls).toEqual([])
  expect(await originals()).toEqual(expected)
  expect((await queue()).map(row => row.status)).toEqual(['queued','queued','queued'])
  const failures = server.contacts
  server.mode = 'accept'
  expect(await run()).toMatchObject({ claimed: 3, sent: 3, failed: 0, deliveryUncertain: 0 })
  expect(await originals()).toEqual(expected)
  expect(await run()).toMatchObject({ claimed: 0 })
  expect(server.calls).toHaveLength(3)
  expect(await sentOrder()).toEqual(['FIL1','FIL2','FIL3'])
  expect((await queue()).map(row => row.status)).toEqual(['sent','sent','sent'])
  expect(await mailbox()).toMatchObject([{ status: 'resolved' }])
  expect(await pause()).toBeNull()
  console.info('Ediel', outage, 'minuter, nekade försök', failures, 'kö tom efter', elapsed - outage, 'minuter från återkomst')
}, 600_000)
